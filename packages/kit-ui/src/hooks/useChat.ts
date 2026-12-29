/**
 * Chat: MY conversations (`GET/POST /api/chat/conversations`, paginated), one thread with
 * its messages (`GET /:id`), delete, and the streaming turn, which speaks **AG-UI**.
 * `useSendMessage` is the only hook in the app that writes to the cache mid-flight: the user bubble
 * lands optimistically, `CUSTOM kit.chat.ids` swaps its id for the persisted one, the assistant
 * reply accumulates in LOCAL state from `TEXT_MESSAGE_CONTENT` deltas (it is not server truth until
 * `RUN_FINISHED`, and deltas are accumulated across every message id the run opens — one per model
 * turn), and on `RUN_FINISHED` the finished message is written into the cache and the whole
 * `chat.conversations` family is invalidated so the list re-sorts and the auto-title arrives.
 * Stop asks the SERVER to end the reply (`POST …/stop`) and keeps the stream open: the reply ends with
 * what it has, saved, so what its tools did is on the thread and no call of it runs afterwards. Leaving
 * (unmounting, or showing another thread) does the same, and stops reading once the server says it is
 * over. A stream that breaks by itself is an error, and the server is asked to stop what may still run.
 * Every message and continuation ends in exactly one `onTurnFinished`, whatever became of it, so what a
 * host holds until then is always let go.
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
  ChatContextHint,
  ChatContextRef,
  ConversationStats,
  ConversationWithMessages,
  CreateConversationRequest,
  Message,
  TokenUsage,
  UnitChatCard,
} from '@rocketflare/kit-contracts/ai/chat'
import { CHAT_APPROVAL_CARD, unitChatCardSchema } from '@rocketflare/kit-contracts/ai/chat'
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
  stopChatReplyRoute,
} from '@rocketflare/kit-contracts/routes/chat'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'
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
  load_tools: 'Choosing its tools',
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

/** A tool call of a reply that ended (or one the person approved on its card). */
export interface ChatToolFinished {
  /** The tool's name (`example_sales_set_stage`). */
  name: string
  /** What it was called with; undefined for an approved call the thread no longer holds. */
  input: unknown
  /** Its result, parsed when it is JSON; undefined for an approved call. */
  result: unknown
  /** The result's own short line, when it has one. */
  summary: string | null
  isError: boolean
  /** It changed something, or may have: a tool that writes (or sends data out) ran and did not fail. */
  changed: boolean
}

/**
 * How a message or a continuation ended, told once for each, one that never went out included. No tool
 * call of it runs after this, unless `settled` is false.
 */
export interface ChatTurnFinished {
  /**
   * `finished`; `limit` (the most steps one reply may take: the person may continue); `waiting` (for
   * their answer to an approval card); `stopped` (by them, or because they left); `failed`.
   */
  outcome: 'finished' | 'limit' | 'waiting' | 'stopped' | 'failed'
  /** False when the connection was lost and the server could not say the reply is over. */
  settled: boolean
  /** What went wrong, for `failed`. */
  message?: string
}

export interface SendMessageOptions {
  /** What a thread the first message opens is about, for good. */
  context?: ChatContextRef
  /** What the person is looking at in it: sent with every message, as it is then. */
  hint?: ChatContextHint
  /** With no conversation yet, the first message opens one (about `context`) and names it here. */
  onConversation?: (conversationId: string) => void
  /** Awaited before a message is sent. Throwing stops the send: `error` then carries its message. */
  beforeSend?: () => void | Promise<void>
  onToolFinished?: (event: ChatToolFinished) => void
  onTurnFinished?: (event: ChatTurnFinished) => void
  /** The caller shows `error` itself: no toast. */
  inlineErrors?: boolean
}

/** The reply being written, for a Stop: by the message id the server gave it. */
interface LiveReply {
  controller: AbortController
  conversationId?: string
  messageId?: string
  /** Resolves when a Stop is asked for, so nothing before the reply can hold one up. */
  stop: Gate
  /** Nobody is looking at it any more: it is over as soon as the server says so. */
  left: boolean
  /** What the server said of a Stop: is the reply over? Undefined until it answers. */
  ended?: boolean
  /** Its host was told that it is over. */
  told: boolean
}

/** A promise opened from outside, and whether it was. */
export interface Gate {
  readonly opened: Promise<void>
  isOpen: boolean
  open: () => void
}

export function gate(): Gate {
  let resolve = () => {}
  const opened = new Promise<void>(done => {
    resolve = done
  })
  const self: Gate = {
    opened,
    isOpen: false,
    open: () => {
      self.isOpen = true
      resolve()
    },
  }
  return self
}

/** `promise`, or `late` once `ms` have passed. */
export function within<T, L>(ms: number, promise: Promise<T>, late: L): Promise<T | L> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const waited = new Promise<L>(resolve => {
    timer = setTimeout(() => resolve(late), ms)
  })
  return Promise.race([promise, waited]).finally(() => clearTimeout(timer))
}

/** The longest a Stop waits for the reply to end: the server says within 25 s, or cannot tell. */
const STOP_LIMIT_MS = 40_000
/** How long the last frames of a reply the server calls over may take. */
const LAST_FRAMES_MS = 5_000
/** How long the thread's own re-read may hold up the word that a reply is over. */
const REREAD_MS = 5_000

const LOST = {
  message: 'The connection was lost before the reply finished.',
  code: 'connection_lost',
}

/** Ask the server to end a reply; whether it is over (false: it could not say). */
async function endReply({ conversationId, messageId }: LiveReply): Promise<boolean> {
  if (!conversationId || !messageId) return true
  const { ended } = await callRoute(
    stopChatReplyRoute,
    { params: { id: conversationId }, body: { messageId } },
    { showErrorToast: false }
  )
  return ended
}

/** Ask the server whether the reply is over, and stop reading once its last frames had their time. */
async function askEnded(reply: LiveReply): Promise<void> {
  const answer = await endReply(reply).catch(() => null)
  reply.ended = answer === true
  // It could not be asked: the reader going away is all the server will see.
  if (answer === null || reply.left) return reply.controller.abort()
  if (answer) setTimeout(() => reply.controller.abort(), LAST_FRAMES_MS)
}

function askToStop(reply: LiveReply): void {
  if (reply.stop.isOpen) return
  reply.stop.open()
  setTimeout(() => reply.controller.abort(), STOP_LIMIT_MS)
  // Not told its id yet: asked as soon as it is.
  if (reply.messageId) void askEnded(reply)
}

function leaveReply(reply: LiveReply): void {
  reply.left = true
  if (reply.ended !== undefined) reply.controller.abort()
  else askToStop(reply)
}

function parsedResult(content: unknown): unknown {
  if (typeof content !== 'string') return content
  try {
    return JSON.parse(content)
  } catch {
    return content
  }
}

/** Did a reply end before the assistant was done (`Message.stopReason`). Pure. */
export const endedEarly = (reason: string | null | undefined): boolean =>
  reason === 'max_turns' || reason === 'stopped'

/** How a reply whose stream closed ended. `asked`: it left an approval card. Pure. */
function outcomeOf(result: ChatTurnResult, asked: boolean): ChatTurnFinished['outcome'] {
  if (result.error) return 'failed'
  if (result.stopReason === 'stopped') return 'stopped'
  if (asked) return 'waiting'
  return result.stopReason === 'max_turns' ? 'limit' : 'finished'
}

export function useSendMessage(
  conversationId: string | undefined,
  options: SendMessageOptions = {}
) {
  const queryClient = useQueryClient()
  const [turn, showTurn] = useState<StreamingTurn>(IDLE_TURN)
  const [stopping, setStopping] = useState(false)
  // Replies under way or waiting for one to end: `isPending` alone has a gap between two of them.
  const [running, setRunning] = useState(0)
  const live = useRef<LiveReply | null>(null)
  const latest = useRef(options)
  latest.current = options

  const stop = useCallback(() => {
    const reply = live.current
    if (!reply || reply.stop.isOpen) return
    setStopping(true)
    askToStop(reply)
  }, [])

  // Continuations asked for while a reply was streaming: each runs once that reply has ended. Each
  // approval is continued once from here (the server holds the same rule).
  const waiting = useRef<string[]>([])
  const asked = useRef(new Set<string>())

  /** Nobody looks at this thread any more: its reply is stopped, and what waited never starts. */
  const leave = useCallback(() => {
    const reply = live.current
    live.current = null
    if (reply) leaveReply(reply)
    const dropped = waiting.current
    waiting.current = []
    asked.current = new Set()
    if (dropped.length > 0) setRunning(n => Math.max(0, n - dropped.length))
    for (const _ of dropped) {
      latest.current.onTurnFinished?.({ outcome: 'stopped', settled: true })
    }
  }, [])

  // The thread the first message just opened is the same chat going on.
  const shown = useRef(conversationId)
  useEffect(() => {
    if (shown.current === conversationId) return
    shown.current = conversationId
    leave()
    showTurn(IDLE_TURN)
  }, [conversationId, leave])
  useEffect(() => leave, [leave])

  /** What comes before a message: the host's own step, then a thread to send it on. */
  const prepare = async (reply: LiveReply): Promise<string | undefined> => {
    const { beforeSend, context, onConversation } = latest.current
    await beforeSend?.()
    if (conversationId || !onConversation || reply.stop.isOpen) return conversationId
    const created = await callRoute(
      createConversationRoute,
      { body: { ...(context && { context }) } },
      { showErrorToast: false }
    )
    // An older version of the app, still answering during a deploy, opens an ordinary chat instead.
    if (context && !created.contextKind) {
      throw new Error('The app is being updated. Try again in a moment.')
    }
    queryClient.setQueryData<ConversationWithMessages>(
      queryKeys.chat.conversations.detail(created.id),
      { ...created, messages: [] }
    )
    shown.current = created.id
    onConversation(created.id)
    return created.id
  }

  const tellOver = (reply: LiveReply, event: ChatTurnFinished) => {
    if (reply.told) return
    reply.told = true
    latest.current.onTurnFinished?.(event)
  }

  const mutation = useMutation({
    mutationFn: async (turnIn: string | ContinueTurn): Promise<ChatTurnResult> => {
      const reply: LiveReply = {
        controller: new AbortController(),
        stop: gate(),
        left: false,
        told: false,
      }
      live.current = reply
      try {
        return await runTurn(turnIn, reply)
      } catch (error) {
        // It never went out, or was refused: over all the same.
        tellOver(reply, {
          outcome: 'failed',
          settled: true,
          message: error instanceof Error ? error.message : String(error),
        })
        throw error
      } finally {
        if (live.current === reply) live.current = null
      }
    },
    onSettled: () => {
      setStopping(false)
      setRunning(n => Math.max(0, n - 1))
    },
    onError: error => {
      if (latest.current.inlineErrors || isAiNotConfigured(error)) return
      // A continuation already taken, or one the person wrote past: their card says what happened.
      if (error instanceof ApiError && error.code === 'approval_not_continuable') return
      showToast(error instanceof ApiError ? error.message : 'The reply could not be sent', 'error')
    },
  })

  const runTurn = async (
    turnIn: string | ContinueTurn,
    reply: LiveReply
  ): Promise<ChatTurnResult> => {
    const { controller } = reply
    // A thread nobody looks at any more changes nothing on the one that is.
    const setTurn = (next: SetStateAction<StreamingTurn>) => {
      if (!reply.left) showTurn(next)
    }
    setStopping(false)
    setTurn({ ...IDLE_TURN, status: 'streaming' })
    let threadId = conversationId
    if (typeof turnIn === 'string') {
      // A Stop does not wait for the host's own step, however long that takes.
      const ready = prepare(reply)
      ready.catch(() => {})
      try {
        threadId = await Promise.race([ready, reply.stop.opened.then(() => undefined)])
      } catch (error) {
        setTurn(IDLE_TURN)
        throw error
      }
    }
    if (reply.stop.isOpen) {
      setTurn(IDLE_TURN)
      tellOver(reply, { outcome: 'stopped', settled: true })
      return { text: '', documents: [], completed: false, aborted: true }
    }
    if (!threadId) throw new Error('No conversation selected')
    reply.conversationId = threadId
    const { hint, onToolFinished } = latest.current
    const key = queryKeys.chat.conversations.detail(threadId)
    const calls = new Map<string, { input: unknown; content?: unknown }>()
    let askedPerson = false
    const optimisticId = `${OPTIMISTIC_PREFIX}${Date.now()}`
    // A continuation adds no user message, so it shows no bubble of the person's.
    const content = typeof turnIn === 'string' ? turnIn : undefined
    const afterApprovalId = typeof turnIn === 'string' ? undefined : turnIn.afterApprovalId

    if (content !== undefined) {
      queryClient.setQueryData<ConversationWithMessages>(key, old =>
        appendMessage(old, {
          id: optimisticId,
          conversationId: threadId,
          role: 'user',
          content,
          createdAt: new Date(),
        })
      )
    }

    let result: ChatTurnResult
    try {
      result = await runChatTurn({
        conversationId: threadId,
        ...(afterApprovalId ? { afterApprovalId } : { content, ...(hint && { hint }) }),
        about: Boolean(
          latest.current.context ??
            queryClient.getQueryData<ConversationWithMessages>(key)?.contextKind
        ),
        signal: controller.signal,
        onEvent: event => {
          switch (event.type) {
            case AguiEventType.CUSTOM: {
              const ids = parseKitCustom(KIT_CUSTOM_EVENTS.chatIds, event)
              if (ids) {
                reply.messageId = ids.assistantMessageId
                if (reply.stop.isOpen) void askEnded(reply)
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
              const finished = parseKitCustom(KIT_CUSTOM_EVENTS.toolFinished, event)
              if (finished) {
                const call = calls.get(finished.toolCallId)
                onToolFinished?.({
                  name: finished.name,
                  input: call?.input,
                  result: parsedResult(call?.content),
                  summary: toolResultLabel(call?.content, '') || null,
                  isError: finished.isError,
                  changed: finished.changed,
                })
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
                if (card.success) {
                  askedPerson ||= event.name.endsWith(`.${CHAT_APPROVAL_CARD}`)
                  setTurn(t => ({ ...t, cards: [...t.cards, card.data] }))
                }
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
            case AguiEventType.TOOL_CALL_ARGS:
              calls.set(event.toolCallId, { input: parsedResult(event.delta) })
              break
            case AguiEventType.TOOL_CALL_RESULT:
              calls.set(event.toolCallId, {
                input: calls.get(event.toolCallId)?.input,
                content: event.content,
              })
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
      // Closed with no terminal event, and not by us: the connection broke.
      if (!result.completed && !result.aborted && !result.error) result.error = LOST
    } catch (error) {
      // It broke mid-reply: the turn is on the thread, and what the reply did may be too.
      if (reply.messageId && !(error instanceof ApiError)) {
        result = { text: '', documents: [], completed: false, aborted: false, error: LOST }
      } else {
        // Nothing streamed, nothing persisted: take the optimistic bubble back.
        queryClient.setQueryData<ConversationWithMessages>(key, old =>
          old ? { ...old, messages: old.messages.filter(m => m.id !== optimisticId) } : old
        )
        setTurn(IDLE_TURN)
        throw error
      }
    }
    // Aborted: only the server can say whether it is over.
    let settled = !result.aborted || reply.ended === true
    if (result.error === LOST) {
      // Nobody here knows what still runs, so the server is asked to end it, and says when it has.
      settled = await within(
        STOP_LIMIT_MS,
        endReply(reply).catch(() => false),
        false
      )
      setTurn(t => ({ ...t, status: 'error', error: LOST }))
    }

    if (result.completed && result.messageId) {
      // Persisted server-side before `RUN_FINISHED`: write it into the cache so the reply never
      // blinks out between "stream closed" and "refetch landed".
      const assistant: Message = {
        id: result.messageId,
        conversationId: threadId,
        role: 'assistant',
        content: result.text,
        toolCalls: null,
        usage: result.usage ?? null,
        stopReason: endedEarly(result.stopReason) ? result.stopReason : null,
        createdAt: new Date(),
      }
      queryClient.setQueryData<ConversationWithMessages>(key, old => appendMessage(old, assistant))
      setTurn(IDLE_TURN)
    } else if (result.aborted) {
      setTurn(IDLE_TURN)
    }
    // `RUN_ERROR`: the turn stays in `error` status (the page shows it) until the next send.

    const reread = async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.chat.conversations.all })
      const active = queryClient.getQueryCache().find({ queryKey: key, type: 'active' })
      // The thread this very message opened may not be on screen yet, so nothing read it again.
      if (!result.aborted && !active) {
        await queryClient.fetchQuery(conversationQueryOptions(threadId)).catch(() => undefined)
      }
    }
    if (reply.left) void reread()
    else await within(REREAD_MS, reread(), undefined)
    tellOver(reply, {
      outcome: result.aborted ? 'stopped' : outcomeOf(result, askedPerson),
      settled,
      ...(result.error && { message: result.error.message }),
    })
    return result
  }

  const reset = useCallback(() => showTurn(IDLE_TURN), [])

  const { mutate, mutateAsync, isPending } = mutation
  const send = useCallback(
    (content: string) => {
      setRunning(n => n + 1)
      mutate(content)
    },
    [mutate]
  )
  const sendAsync = useCallback(
    (content: string) => {
      setRunning(n => n + 1)
      return mutateAsync(content)
    },
    [mutateAsync]
  )
  useEffect(() => {
    const next = isPending ? undefined : waiting.current.shift()
    if (next) mutate({ afterApprovalId: next })
  }, [isPending, mutate])
  const continueAfter = useCallback(
    (approvalId: string): boolean => {
      if (asked.current.has(approvalId)) return false
      asked.current.add(approvalId)
      setRunning(n => n + 1)
      if (isPending) waiting.current.push(approvalId)
      else mutate({ afterApprovalId: approvalId })
      return true
    },
    [isPending, mutate]
  )

  return {
    send,
    sendAsync,
    continueAfter,
    stop,
    /** A Stop was asked for and the reply has not ended yet. */
    stopping,
    reset,
    turn,
    isStreaming: isPending || running > 0,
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
