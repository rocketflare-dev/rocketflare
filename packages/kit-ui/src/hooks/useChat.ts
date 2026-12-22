/**
 * Chat: MY conversations (`GET/POST /api/chat/conversations`, paginated), one thread with
 * its messages (`GET /:id`), delete, and the streaming turn, which speaks **AG-UI**.
 * `useSendMessage` is the only hook in the app that writes to the cache mid-flight: the user bubble
 * lands optimistically, `CUSTOM kit.chat.ids` swaps its id for the persisted one, the assistant
 * reply accumulates in LOCAL state from `TEXT_MESSAGE_CONTENT` deltas (it is not server truth until
 * `RUN_FINISHED`, and deltas are accumulated across every message id the run opens — one per model
 * turn), and on `RUN_FINISHED` the finished message is written into the cache and the whole
 * `chat.conversations` family is invalidated so the list re-sorts and the auto-title arrives.
 * Stop = `AbortController.abort()` — a cancelled run emits NO terminal event, which is the
 * protocol's way of saying "the client went away"; it is a normal end, never an error.
 * `continueAfter(approvalId)` streams the same way with no user bubble: the assistant going on from
 * the person's answer to an approval card (`POST …/approvals/:approvalId/continue`); asked while a
 * reply is still streaming, it waits for that reply to end.
 */

import type { KitNoticeCode } from '@rocketflare/kit-contracts/ai/agui'
import {
  AguiEventType,
  KIT_CUSTOM_EVENTS,
  parseKitCustom,
} from '@rocketflare/kit-contracts/ai/agui'
import type {
  ConversationStats,
  ConversationWithMessages,
  CreateConversationRequest,
  Message,
  TokenUsage,
  UnitChatCard,
} from '@rocketflare/kit-contracts/ai/chat'
import { unitChatCardSchema } from '@rocketflare/kit-contracts/ai/chat'
import type { DocumentCard } from '@rocketflare/kit-contracts/ai/embeddings'
import {
  type ChatEntityCard,
  chatEntityCardKey,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import {
  compactConversationRoute,
  conversationStatsRoute,
  createConversationRoute,
  deleteConversationRoute,
  getConversationRoute,
  listConversationsRoute,
} from '@rocketflare/kit-contracts/routes/chat'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/api-client'
import { cleanFilters, queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import { showToast } from '../components/shared/Toast'
import { type ChatTurnResult, isAiNotConfigured, runChatTurn } from '../streams/aguiStream'

export interface ConversationsFilters {
  page?: number
  pageSize?: number
}

function conversationsQueryOptions(filters: ConversationsFilters = {}) {
  return queryOptions({
    queryKey: queryKeys.chat.conversations.list(cleanFilters(filters)),
    queryFn: () => callRoute(listConversationsRoute, { query: filters }),
    placeholderData: keepPreviousData,
  })
}

function conversationQueryOptions(id: string) {
  return queryOptions({
    queryKey: queryKeys.chat.conversations.detail(id),
    queryFn: () => callRoute(getConversationRoute, { params: { id } }),
  })
}

export function useConversations(filters: ConversationsFilters = {}) {
  return useQuery(conversationsQueryOptions(filters))
}

export function useConversation(id: string | undefined) {
  return useQuery({ ...conversationQueryOptions(id ?? ''), enabled: Boolean(id) })
}

/**
 * `POST /api/chat/conversations` — 503 `ai_not_configured` is the page's business (it renders
 * the configure call to action), so the default error toast is off and re-applied for the rest.
 */
export function useCreateConversation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateConversationRequest = {}) =>
      callRoute(createConversationRoute, { body }, { showErrorToast: false }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.chat.conversations.all }),
    onError: error => {
      if (!isAiNotConfigured(error)) showToast(error.message, 'error')
    },
  })
}

export function useDeleteConversation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string): Promise<unknown> =>
      callRoute(deleteConversationRoute, { params: { id } }),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.chat.conversations.detail(id) })
      return queryClient.invalidateQueries({ queryKey: queryKeys.chat.conversations.all })
    },
  })
}

// ---- the streaming turn -----------------------------------------------------------------------

export type StreamingStatus = 'idle' | 'streaming' | 'error'

/** The assistant turn in flight — LOCAL state, rendered as the trailing bubble. */
export interface StreamingTurn {
  status: StreamingStatus
  text: string
  model?: string
  usage?: TokenUsage
  /** One entry per tool CALL — a call and its result are one thing that happened, not two lines. */
  toolSteps: ToolStep[]
  /** A `CUSTOM kit.notice` the reader should see — rendered as a quiet line, not an error. */
  notice?: KitNoticeCode
  /** Documents the turn's tool calls surfaced (`CUSTOM kit.document`), rendered as a card strip. */
  documents: DocumentCard[]
  /** Knowledge-facts entities the turn's tools touched (`CUSTOM kit.entity`), one card each. */
  entities: ChatEntityCard[]
  /** Cards units' tools made (`Tool.cards`): every non-`kit.` CUSTOM event, in arrival order. */
  cards: UnitChatCard[]
  error?: { message: string; code: string }
}

/** A tool call in flight or finished: `TOOL_CALL_RESULT` completes the row `TOOL_CALL_START` opened. */
export interface ToolStep {
  id: string
  label: string
  done: boolean
}

/**
 * What a kit tool's call is called in the transcript until a `kit.tool.label` event names it: a
 * tool that declares `Tool.label` is shown in its own words, any other by `toolLabel`.
 */
const TOOL_LABELS: Record<string, string> = {
  search_knowledge: 'Searching the knowledge base',
  get_document: 'Reading a document',
  list_documents: 'Listing documents',
  lookup_facts: 'Looking up facts',
}

/** The verbs a read names (`crm_list_opportunities`): "Looking up …". */
const LOOKUP_VERBS = new Set(['list', 'get', 'find', 'search', 'lookup', 'read', 'fetch', 'query'])
/** The verbs a proposal names (`crm_propose_stage`): "Preparing …", for a card to confirm. */
const PREPARE_VERBS = new Set(['propose', 'draft', 'prepare', 'suggest'])
/**
 * The label while a call runs. A unit's data tool without a `Tool.label` (`crm_list_opportunities`)
 * gets a generic "Looking up …" from its wire name (`<unit>_<verb>_<what>`; a `propose` tool
 * "Preparing …"); once its result arrives, `toolResultLabel` replaces it with the result's own
 * `summary` where the tool supplied one. Only a name with one of those verbs after its first
 * word is guessed at: any other (one word, a write, `example_sales_leads`) keeps the wire name,
 * and a verb with nothing after it too.
 */
export function toolLabel(name: string): string {
  const known = TOOL_LABELS[name]
  if (known) return known
  const [, ...rest] = name.split('_')
  if (rest.length === 0) return name
  const at = rest.findIndex(word => LOOKUP_VERBS.has(word) || PREPARE_VERBS.has(word))
  if (at < 0) return name
  const verb = PREPARE_VERBS.has(rest[at] as string) ? 'Preparing' : 'Looking up'
  const what = rest.slice(at + 1).join(' ')
  return what ? `${verb} ${what}` : name
}

/**
 * The finished row's label: the tool result's `summary` string (a unit data tool's convention:
 * its JSON result may carry `summary`, "Found 3 open opportunities"), else the running label.
 * Never throws on a non-JSON result.
 */
export function toolResultLabel(content: unknown, fallback: string): string {
  if (typeof content !== 'string') return fallback
  try {
    const parsed: unknown = JSON.parse(content)
    if (parsed && typeof parsed === 'object' && 'summary' in parsed) {
      const summary = (parsed as { summary: unknown }).summary
      if (typeof summary === 'string' && summary.trim()) return summary.trim().slice(0, 140)
    }
  } catch {
    // Plain-text result: keep the running label.
  }
  return fallback
}

const IDLE_TURN: StreamingTurn = {
  status: 'idle',
  text: '',
  toolSteps: [],
  documents: [],
  entities: [],
  cards: [],
}

const OPTIMISTIC_PREFIX = 'optimistic-'

function appendMessage(
  thread: ConversationWithMessages | undefined,
  message: Message
): ConversationWithMessages | undefined {
  if (!thread) return thread
  return {
    ...thread,
    lastMessageAt: message.createdAt,
    messages: [...thread.messages.filter(m => m.id !== message.id), message],
  }
}

export function useSendMessage(conversationId: string | undefined) {
  const queryClient = useQueryClient()
  const [turn, setTurn] = useState<StreamingTurn>(IDLE_TURN)
  const abortRef = useRef<AbortController | null>(null)

  const stop = useCallback(() => abortRef.current?.abort(), [])

  // Switching thread (or unmounting) mid-reply ends the stream; the server keeps what it saved.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run on thread change by design
  useEffect(() => {
    setTurn(IDLE_TURN)
    return () => abortRef.current?.abort()
  }, [conversationId])

  const mutation = useMutation({
    mutationFn: async (turnIn: string | ContinueTurn): Promise<ChatTurnResult> => {
      if (!conversationId) throw new Error('No conversation selected')
      const key = queryKeys.chat.conversations.detail(conversationId)
      const controller = new AbortController()
      abortRef.current = controller
      const optimisticId = `${OPTIMISTIC_PREFIX}${Date.now()}`
      // A continuation adds no user message, so it shows no bubble of the person's.
      const content = typeof turnIn === 'string' ? turnIn : undefined
      const afterApprovalId = typeof turnIn === 'string' ? undefined : turnIn.afterApprovalId

      if (content !== undefined) {
        queryClient.setQueryData<ConversationWithMessages>(key, old =>
          appendMessage(old, {
            id: optimisticId,
            conversationId,
            role: 'user',
            content,
            createdAt: new Date(),
          })
        )
      }
      setTurn({ ...IDLE_TURN, status: 'streaming' })

      let result: ChatTurnResult
      try {
        result = await runChatTurn({
          conversationId,
          ...(afterApprovalId ? { afterApprovalId } : { content }),
          signal: controller.signal,
          onEvent: event => {
            switch (event.type) {
              case AguiEventType.CUSTOM: {
                const ids = parseKitCustom(KIT_CUSTOM_EVENTS.chatIds, event)
                if (ids) {
                  // The user message now has its real id; keep the bubble, swap the key.
                  queryClient.setQueryData<ConversationWithMessages>(key, old =>
                    old
                      ? {
                          ...old,
                          messages: old.messages.map(m =>
                            m.id === optimisticId ? { ...m, id: ids.userMessageId } : m
                          ),
                        }
                      : old
                  )
                  setTurn(t => ({ ...t, model: ids.model }))
                }
                const usage = parseKitCustom(KIT_CUSTOM_EVENTS.usage, event)
                if (usage) setTurn(t => ({ ...t, usage: usage.usage }))
                const notice = parseKitCustom(KIT_CUSTOM_EVENTS.notice, event)
                if (notice) setTurn(t => ({ ...t, notice: notice.code }))
                const labelled = parseKitCustom(KIT_CUSTOM_EVENTS.toolLabel, event)
                if (labelled) {
                  // A unit tool's own words (`Tool.label`) replace the fallback for its row.
                  setTurn(t => ({
                    ...t,
                    toolSteps: t.toolSteps.map(step =>
                      step.id === labelled.toolCallId ? { ...step, label: labelled.label } : step
                    ),
                  }))
                }
                const document = parseKitCustom(KIT_CUSTOM_EVENTS.document, event)
                if (document) {
                  // One card per document, however many tool calls named it this turn.
                  setTurn(t =>
                    t.documents.some(d => d.id === document.card.id)
                      ? t
                      : { ...t, documents: [...t.documents, document.card] }
                  )
                }
                // A unit's card (`Tool.cards`): any CUSTOM name outside the kit's own namespace.
                if (!event.name.startsWith('kit.')) {
                  const card = unitChatCardSchema.safeParse({
                    name: event.name,
                    value: event.value,
                  })
                  if (card.success) setTurn(t => ({ ...t, cards: [...t.cards, card.data] }))
                }
                const entity = parseKitCustom(KIT_CUSTOM_EVENTS.entity, event)
                if (entity) {
                  // One card per entity: the first tool call that named it supplies it.
                  const key = chatEntityCardKey(entity.card)
                  setTurn(t =>
                    t.entities.some(e => chatEntityCardKey(e) === key)
                      ? t
                      : { ...t, entities: [...t.entities, entity.card] }
                  )
                }
                break
              }
              case AguiEventType.TEXT_MESSAGE_CONTENT:
                setTurn(t => ({ ...t, text: t.text + event.delta }))
                break
              case AguiEventType.TOOL_CALL_START:
                setTurn(t => ({
                  ...t,
                  toolSteps: [
                    ...t.toolSteps,
                    { id: event.toolCallId, label: toolLabel(event.toolCallName), done: false },
                  ],
                }))
                break
              case AguiEventType.TOOL_CALL_RESULT:
                // Complete the row this result answers, by id — never append a second one.
                setTurn(t => ({
                  ...t,
                  toolSteps: t.toolSteps.map(step =>
                    step.id === event.toolCallId
                      ? { ...step, done: true, label: toolResultLabel(event.content, step.label) }
                      : step
                  ),
                }))
                break
              case AguiEventType.RUN_ERROR:
                setTurn(t => ({
                  ...t,
                  status: 'error',
                  error: { message: event.message, code: event.code ?? 'internal' },
                }))
                break
              default:
                break
            }
          },
        })
      } catch (error) {
        // Nothing streamed, nothing persisted: take the optimistic bubble back.
        queryClient.setQueryData<ConversationWithMessages>(key, old =>
          old ? { ...old, messages: old.messages.filter(m => m.id !== optimisticId) } : old
        )
        setTurn(IDLE_TURN)
        throw error
      } finally {
        if (abortRef.current === controller) abortRef.current = null
      }

      if (result.completed && result.messageId) {
        // Persisted server-side before `RUN_FINISHED`: write it into the cache so the reply never
        // blinks out between "stream closed" and "refetch landed".
        const assistant: Message = {
          id: result.messageId,
          conversationId,
          role: 'assistant',
          content: result.text,
          toolCalls: null,
          usage: result.usage ?? null,
          createdAt: new Date(),
        }
        queryClient.setQueryData<ConversationWithMessages>(key, old =>
          appendMessage(old, assistant)
        )
        setTurn(IDLE_TURN)
      } else if (result.aborted) {
        setTurn(IDLE_TURN)
      }
      // `RUN_ERROR`: the turn stays in `error` status (the page shows it) until the next send.

      await queryClient.invalidateQueries({ queryKey: queryKeys.chat.conversations.all })
      return result
    },
    onError: error => {
      if (isAiNotConfigured(error)) return
      // A continuation already taken, or one the person wrote past: their card says what happened.
      if (error instanceof ApiError && error.code === 'approval_not_continuable') return
      showToast(error instanceof ApiError ? error.message : 'The reply could not be sent', 'error')
    },
  })

  const reset = useCallback(() => setTurn(IDLE_TURN), [])

  // Continuations asked for while a reply was streaming: each runs once that reply has ended. Each
  // approval is continued once from here (the server holds the same rule).
  const waiting = useRef<string[]>([])
  const asked = useRef(new Set<string>())
  // biome-ignore lint/correctness/useExhaustiveDependencies: a thread's waiting continuations are its own
  useEffect(() => {
    waiting.current = []
    asked.current = new Set()
  }, [conversationId])
  const { mutate, mutateAsync, isPending } = mutation
  const send = useCallback((content: string) => mutate(content), [mutate])
  const sendAsync = useCallback((content: string) => mutateAsync(content), [mutateAsync])
  useEffect(() => {
    const next = isPending ? undefined : waiting.current.shift()
    if (next) mutate({ afterApprovalId: next })
  }, [isPending, mutate])
  const continueAfter = useCallback(
    (approvalId: string) => {
      if (asked.current.has(approvalId)) return
      asked.current.add(approvalId)
      if (isPending) waiting.current.push(approvalId)
      else mutate({ afterApprovalId: approvalId })
    },
    [isPending, mutate]
  )

  return {
    send,
    sendAsync,
    continueAfter,
    stop,
    reset,
    turn,
    isStreaming: mutation.isPending,
    error: mutation.error,
  }
}

/** A continuation turn: the assistant goes on from the person's answer to this approval. */
interface ContinueTurn {
  afterApprovalId: string
}

// ---- The inspector (admin+) -------------------------------------------------------------------

/**
 * `GET /api/chat/conversations/:id/stats` — everything the chat panel shows about a thread. Gated
 * by `manage AiConfig` on the server, so the hook takes `enabled` rather than guessing: a member
 * would get a 403 toast for a panel they cannot see.
 *
 * It polls only while the server still owes an answer — a queued summary — and stops the moment
 * nothing is pending, which is the polling rule (`.claude/rules/kit/ui.md`).
 */
const STATS_POLL_MS = 3_000

function statsPollInterval(stats: ConversationStats | undefined): number | false {
  return stats && stats.compaction.pendingMessages > 0 ? STATS_POLL_MS : false
}

export function useConversationStats(id: string | undefined, options: { enabled: boolean }) {
  return useQuery({
    queryKey: queryKeys.chat.conversations.stats(id ?? 'none'),
    queryFn: () => callRoute(conversationStatsRoute, { params: { id: id ?? '' } }),
    enabled: Boolean(id) && options.enabled,
    refetchInterval: query => statsPollInterval(query.state.data),
  })
}

/** Ask for a summary now instead of waiting for the automatic threshold. 202, then the poll. */
export function useCompactConversation(id: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => callRoute(compactConversationRoute, { params: { id: id ?? '' } }),
    onSuccess: () => {
      // The job has not run yet; refetching starts the poll that will show it landing.
      void queryClient.invalidateQueries({ queryKey: queryKeys.chat.conversations.stats(id ?? '') })
    },
  })
}
