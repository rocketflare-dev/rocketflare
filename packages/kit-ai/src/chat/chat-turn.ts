/**
 * ONE implementation of a streamed chat turn, in AG-UI. Both entry points call it —
 * `POST /api/chat/conversations/:id/messages` (the app's own UI) and `POST /api/agui/run` (the
 * protocol endpoint) — so there is exactly one place the sequence below can drift.
 *
 * ```
 * RUN_STARTED
 *   → CUSTOM kit.chat.ids { conversationId, userMessageId, assistantMessageId, provider, model }
 *   → STATE_SNAPSHOT { conversationId, provider, model, tools[] }   [ → lead events ]
 *   → per model turn: TEXT_MESSAGE_START → CONTENT… → END
 *                     TOOL_CALL_START → TOOL_CALL_ARGS → TOOL_CALL_END → TOOL_CALL_RESULT
 *   -- persist the row, bump lastMessageAt, auto-title, recordUsage (all awaited, stream client) --
 *   → CUSTOM kit.usage → RUN_FINISHED { result: chatRunResult }
 * ```
 *
 * Two terminal conventions, both deliberate:
 *
 * - **Failure** closes any open text/tool message and emits `RUN_ERROR`. There is no `RUN_FINISHED`
 *   after it and nothing is persisted.
 * - **Cancellation emits nothing at all**, not AG-UI 1.0's `RUN_FINISHED` `cancelled` outcome
 *   (a known gap, `docs/CONCEPTS.md` §9), so the contract is: *a run whose body closes with neither `RUN_FINISHED` nor `RUN_ERROR` was cancelled by the
 *   client.* It starts no further tool call, and what it used is counted like any reply's. The abort is checked explicitly rather than swallowed, so a real write failure still
 *   surfaces as `RUN_ERROR`.
 *
 * A person's **Stop** (`stopChatReplyAs`) is neither: the reply ends with what it has, saved, and
 * `RUN_FINISHED` says `stopReason: 'stopped'`. A `chat_runs` row stands while the reply is written: it
 * carries the request, and once it is gone no tool call of the reply can still run.
 *
 * The streaming discipline (`.claude/rules/kit/api.md`): everything that can fail as JSON happens
 * BEFORE this is called — the caller resolves the client, the prompt, the history and the user row,
 * so a 503 `ai_not_configured` is an envelope rather than a broken stream. Inside, every write uses
 * `streamDatabase(c)`'s own client (the request's `db` is closed in `waitUntil` the moment the
 * Response is returned, which is before this body runs), every write and `tracer.flush()` is
 * awaited, and the handle is closed in `finally`. There is no `defer` after the Response.
 */

import {
  AguiEventType,
  type ChatRunResult,
  KIT_CUSTOM_EVENTS,
  type KitAguiEvent,
  type KitNoticeCode,
} from '@rocketflare/kit-contracts/ai/agui'
import {
  CHAT_HISTORY_MAX_MESSAGES,
  CHAT_TIME_ZONE_HEADER,
  type ChatContextHint,
  CONVERSATION_TITLE_LENGTH,
  type TokenUsage,
  type UnitChatCard,
} from '@rocketflare/kit-contracts/ai/chat'
import type { Database } from '@rocketflare/kit-core/db/client'
import { inOrder, started } from '@rocketflare/kit-core/db/internal/in-order'
import { readOnlyDatabase } from '@rocketflare/kit-core/db/internal/read-only'
import {
  BadRequestError,
  ConflictError,
  isUniqueViolation,
} from '@rocketflare/kit-core/http/errors'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { streamDatabase, withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import type { AppContext, AuthContext } from '@rocketflare/kit-core/http/types'
import { enqueueJob } from '@rocketflare/kit-core/jobs/internal/producer'
import { withAgentTrace } from '@rocketflare/kit-core/observability/internal/tracing'
import { accessScopeOf } from '@rocketflare/kit-core/permissions/internal/access'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { authRequester } from '@rocketflare/kit-core/permissions/internal/member-ability'
import type { Defer } from '@rocketflare/kit-core/platform/types'
import { and, desc, eq } from 'drizzle-orm'
import { stream } from 'hono/streaming'
import type { AiDatabase } from '../internal/database'
import { ownTool, toolsFor, unitOfTool } from '../knowledge/tools'
import { CHAT_GET_DOCUMENT_MAX_CHARS } from '../knowledge/tools/get-document'
import { workersAiStreamsTools } from '../models/internal/client'
import { AiError, describeAiError, normalizeAiError } from '../models/internal/errors'
import { type ResolvedChat, resolveChat } from '../models/internal/resolve'
import { traceChatClient } from '../models/internal/tracing'
import type { ChatMessage, SystemPrompt } from '../models/types'
import { resolvePrompt } from '../prompts/internal/registry'
import type { ConversationRow, MessageRow } from '../schema'
import { conversations, messages } from '../schema'
import { assertChatBudget } from '../spend/internal/budgets'
import { recordUsage } from '../spend/usage'
import { runStreamingChat, type Tool, type ToolCardsOption } from '../tool-loop/agent-loop'
import {
  recheckedAfterCards,
  toolsForTurn,
  turnEffects,
  withReadOnlyCards,
} from '../tool-loop/internal/chat-person'
import type { AgentToolContext } from '../tool-loop/internal/context'
import type { EgressProvenance } from '../tool-loop/internal/egress-guard'
import { acts } from '../tool-loop/internal/governance'
import { readOnlyBindings, readOnlyPlatform } from '../tool-loop/internal/read-only-platform'
import { requesterUrlsFromTexts } from '../tool-loop/internal/requester-urls'
import { withToolPerson } from '../tool-loop/internal/tool-person'
import { cutText } from '../tool-loop/internal/untrusted'
import {
  historyMessages,
  pendingCompaction,
  selectHistoryWindow,
  withSummary,
  withUserTurn,
} from './chat-history'
import { chatRunStopRequested, endChatRun, startChatRun } from './chat-runs'
import { knownTimeZone, todayLine, withToday } from './chat-today'
import {
  aguiTextSegmenter,
  aguiToolEvents,
  createAguiEncoder,
  kitCustom,
  unitChatCardsOf,
} from './internal/agui'
import {
  APPROVAL_CARD_MS,
  cardRefusal,
  cardTookTooLong,
  type MadeCard,
  makeApprovalCard,
} from './internal/approval-card'
import {
  approvalCard,
  askChatApproval,
  awaitingApprovalResult,
  claimApprovalContinuation,
  continuableApproval,
  notContinuable,
  unknownOutcomes,
} from './internal/approvals'
import {
  chatMaxTurns,
  chatToolCards,
  contextOf,
  contextTools,
  type OpenedChatContext,
  offContext,
  openChatContext,
  threadTools,
  withChatContext,
  withPageData,
} from './internal/contexts'

interface ChatTurnParams {
  conversation: ConversationRow
  /**
   * The persisted row this run answers: the user turn, or for a continuation the `tool` row an
   * answered approval appended (`kit.chat.ids`' `userMessageId` is then its id).
   */
  userMessage: MessageRow
  /** Everything the model sees, history first, ending in the user turn. */
  chatMessages: ChatMessage[]
  system: SystemPrompt
  resolved: ResolvedChat
  /**
   * Built INSIDE the stream, from the stream's own client. Building them from the request's `db`
   * is the one bug this design invites: that client is closed in `waitUntil` the moment the
   * Response is returned, so every tool call would fail after the first frame — as an error frame,
   * intermittently, only where `waitUntil` really runs.
   */
  buildTools: (db: Database, defer?: Defer) => Promise<Tool[]>
  /** Hard cap on model turns for THIS run (interactive, so lower than a Workflow's). */
  maxTurns: number
  /**
   * Where URLs came from before this turn: the person's own turns and the tool calls of the
   * assistant turns in the window — what a tool's source rule (`Tool.egressGuard`) is judged on.
   */
  egress?: EgressProvenance
  /** How many tools of connected services are sent (`RunStreamingChatOptions.toolCards`). */
  toolCards?: ToolCardsOption
  /** Set the thread's title from the user turn when it is the first one. */
  isFirstUserTurn: boolean
  /** Events emitted straight after `RUN_STARTED`, before the ids (`MESSAGES_SNAPSHOT`). */
  lead?: KitAguiEvent[]
  /** Things the reader should know about this turn that are not failures (`CUSTOM kit.notice`). */
  notices?: KitNoticeCode[]
  /** The client's run id where it supplied one; echoed, never stored. */
  runId?: string
}

/** Gated calls one reply may make, those refused included: past a handful nobody reads the cards. */
const MAX_ASKS_PER_REPLY = 10
/** How often a reply looks for a Stop while the model writes; it also looks before every tool call. */
const STOP_POLL_MS = 2_000
const TOO_MANY_ASKS = `This did not run, and the person was not asked: one reply may make ${MAX_ASKS_PER_REPLY} calls that need their approval. Tell them what is left, and go on with it once they have answered.`
const CARDS_TOO_SLOW =
  'This did not run, and the person was not asked: working out what an earlier call would do took too long. Make no more of these calls in this reply. Tell the person to ask again later.'

export function streamChatTurn(c: AppContext, params: ChatTurnParams): Response {
  const { tenantId, user, tracer, logger, cfg } = withAuthAndDb(c)
  const { conversation, userMessage, resolved } = params
  // `CHAT_MAX_OUTPUT_TOKENS` caps a chat reply below the agents' ceiling, when set.
  const maxTokens = Math.min(
    resolved.maxOutputTokens,
    cfg.CHAT_MAX_OUTPUT_TOKENS ?? resolved.maxOutputTokens
  )
  const assistantMessageId = crypto.randomUUID()
  const runId = params.runId ?? crypto.randomUUID()
  const content = userMessage.content

  const encoder = createAguiEncoder(c.req.header('Accept'))
  c.header('Content-Type', encoder.contentType)
  if (!encoder.binary) {
    // `streamSSE` set these for us; `stream` does not, and a buffering proxy swallows a reply.
    c.header('Cache-Control', 'no-cache')
    c.header('Connection', 'keep-alive')
    c.header('X-Accel-Buffering', 'no')
  }

  return stream(c, async s => {
    const handle = streamDatabase(c)
    const sdb = handle.db
    const abort = new AbortController()
    s.onAbort(() => abort.abort())

    const emit = async (event: KitAguiEvent) => {
      const bytes = await encoder.encode(event)
      if (bytes) await s.write(bytes)
    }
    const effects = turnEffects(c, logger)
    const run = { tenantId, conversationId: conversation.id, id: assistantMessageId }
    const stopping = new AbortController()
    const stopRequested = async () => {
      if (!stopping.signal.aborted && (await chatRunStopRequested(sdb, run))) stopping.abort()
      return stopping.signal.aborted
    }
    let looking: Promise<unknown> = Promise.resolve()
    const poll = setInterval(() => {
      // A look that fails is made again; the one before a tool call is what counts.
      looking = looking.then(stopRequested).catch(() => undefined)
    }, STOP_POLL_MS)
    const text = aguiTextSegmenter(emit, assistantMessageId)
    // A unit tool's cards (`Tool.cards`): sent as its own CUSTOM events and kept on the call's
    // record, so a reloaded thread shows them again. A card outside the unit's namespace is dropped.
    const toolsByName = new Map<string, Tool>()
    const cardsByCall = new Map<string, UnitChatCard[]>()
    // A gated call the person was asked about: its approval card, in place of the tool's own.
    const asked = new Map<string, UnitChatCard>()
    let asks = 0
    // What the model turns have used, for a reply that never gets to say it; null once it is recorded.
    let spent: TokenUsage | null = null
    const recordSpent = async (usage: TokenUsage) => {
      spent = null
      await recordUsage(sdb, {
        tenantId,
        userId: user.id,
        feature: 'chat',
        provider: resolved.provider,
        model: resolved.model,
        usage,
      })
    }
    // One card that never came: the next ones would each be waited for as long.
    let noMoreCards = false
    const toolEvents = aguiToolEvents(emit, text, call => {
      const ask = asked.get(call.toolUseId)
      if (ask) {
        cardsByCall.set(call.toolUseId, [ask])
        return [ask]
      }
      const tool = toolsByName.get(call.name)
      if (!tool?.cards) return []
      const { cards, dropped } = unitChatCardsOf(tool, unitOfTool(tool), call)
      for (const why of dropped) logger.warn({ tool: call.name }, `chat card dropped: ${why}`)
      if (cards.length) cardsByCall.set(call.toolUseId, cards)
      return cards
    })

    try {
      // The row stands before the reply's id is told, so a Stop always finds it.
      const [tools] = await Promise.all([
        params.buildTools(sdb, effects.defer),
        startChatRun(sdb, run),
      ])
      for (const tool of tools) toolsByName.set(tool.name, tool)
      await emit({ type: AguiEventType.RUN_STARTED, threadId: conversation.id, runId })
      for (const event of params.lead ?? []) await emit(event)
      await emit(
        kitCustom(KIT_CUSTOM_EVENTS.chatIds, {
          conversationId: conversation.id,
          userMessageId: userMessage.id,
          assistantMessageId,
          provider: resolved.provider,
          model: resolved.model,
        })
      )
      await emit({
        type: AguiEventType.STATE_SNAPSHOT,
        snapshot: {
          conversationId: conversation.id,
          provider: resolved.provider,
          model: resolved.model,
          tools: tools.map(t => t.name),
          // Chat asks a person through its own card and route (a gated call's
          // `<unit>.approve-tool-call` CUSTOM event, answered at
          // `POST /api/chat/conversations/:id/approvals/:approvalId`), not AG-UI's interrupt, so a
          // generic client reading `supported: true` would render a button that does nothing.
          // `feedback` is real: a thumbs on the answer is `POST /api/feedback` with the
          // `assistantMessageId` from `kit.chat.ids`.
          capabilities: { humanInTheLoop: { supported: false, feedback: true } },
        },
      })
      // Only when this model's stream is NOT known to carry tool calls: the adapter then runs one
      // non-streamed call and replays it, so the reply arrives in bursts per turn rather than
      // token by token. Say so once rather than letting it read as a stall.
      if (
        resolved.provider === 'workers_ai' &&
        tools.length > 0 &&
        !workersAiStreamsTools(resolved.model)
      ) {
        await emit(kitCustom(KIT_CUSTOM_EVENTS.notice, { code: 'workers_ai_no_token_streaming' }))
      }
      for (const code of params.notices ?? []) {
        await emit(kitCustom(KIT_CUSTOM_EVENTS.notice, { code }))
      }

      let traceId: string | null = null
      const result = await withAgentTrace(
        'chat',
        {
          tracer,
          tenantId,
          userId: user.id,
          conversationId: conversation.id,
          tags: ['chat'],
          metadata: { model: resolved.model },
          input: content,
        },
        trace => {
          if (tracer.enabled) traceId = trace.traceId
          const client = traceChatClient(
            resolved.client,
            trace,
            { provider: resolved.provider },
            tracer
          )
          return runStreamingChat(client, {
            model: resolved.model,
            maxTokens,
            system: params.system,
            messages: params.chatMessages,
            tools,
            maxTurns: params.maxTurns,
            signal: abort.signal,
            onDelta: delta => text.delta(delta),
            onToolStart: toolEvents.onToolStart,
            onToolEnd: async call => {
              await toolEvents.onToolEnd(call)
              const tool = toolsByName.get(call.name)
              await emit(
                kitCustom(KIT_CUSTOM_EVENTS.toolFinished, {
                  toolCallId: call.toolUseId,
                  name: call.name,
                  isError: call.isError,
                  changed: call.ran && !call.isError && tool !== undefined && acts(tool),
                })
              )
            },
            stop: { signal: stopping.signal, requested: stopRequested },
            onUsage: total => {
              spent = total
            },
            // A gated call is stored and shown as a card; the person's Approve runs it later
            // (`answerChatApproval`), as them, after the tool is checked again.
            askApproval: async ({ tool, toolUseId, input, question }) => {
              if (++asks > MAX_ASKS_PER_REPLY) return { text: TOO_MANY_ASKS, isError: true }
              const about = contextOf(conversation)
              const elsewhere = offContext(tool, input, about)
              if (elsewhere) return { text: elsewhere, isError: true }
              if (noMoreCards && tool.approvalCard && !question)
                return { text: CARDS_TOO_SLOW, isError: true }
              const unit = unitOfTool(tool)
              let card: MadeCard | null = null
              try {
                if (!question) card = await makeApprovalCard(tool, input, { signal: abort.signal })
              } catch (err) {
                noMoreCards ||= cardTookTooLong(err)
                logger.warn({ err, tool: tool.name }, 'chat: no approval card, so nobody was asked')
                return { text: cardRefusal(tool, err), isError: true }
              }
              const row = await askChatApproval(sdb, {
                tenantId,
                conversationId: conversation.id,
                requestedByUserId: user.id,
                tool,
                unit,
                toolCallId: toolUseId,
                input,
                card,
                ...(question && { question }),
                about,
                ttlSeconds: cfg.CHAT_APPROVAL_TTL_SECONDS,
              })
              asked.set(toolUseId, approvalCard(unit, row.id))
              return awaitingApprovalResult(tool.name, question !== undefined)
            },
            ...(params.egress && { egress: params.egress }),
            ...(params.toolCards !== undefined && { toolCards: params.toolCards }),
          })
        }
      )
      await text.close()

      // Persist BEFORE the terminal event — a client treats `RUN_FINISHED` as "it is saved".
      await sdb.insert(messages).values({
        id: assistantMessageId,
        conversationId: conversation.id,
        tenantId,
        role: 'assistant',
        content: result.text,
        toolCalls: result.toolCalls.length
          ? result.toolCalls.map(call =>
              cardsByCall.has(call.id) ? { ...call, cards: cardsByCall.get(call.id) } : call
            )
          : null,
        usage: result.usage,
        // What actually answered. The turn re-resolves, so this is the only durable record of it —
        // without it a thread whose provider changed cannot be priced or explained after the fact.
        provider: resolved.provider,
        model: resolved.model,
        stopReason:
          result.stopReason === 'max_turns' || result.stopReason === 'stopped'
            ? result.stopReason
            : null,
        // The CLI's `traces show <this message id>` resolves through this column.
        traceId,
      })
      await sdb
        .update(conversations)
        .set({
          lastMessageAt: new Date(),
          // Kept in step with the turn rather than frozen at creation: the row is read as "what
          // this thread is running on", and a value that silently stopped being true is worse than
          // no value at all.
          provider: resolved.provider,
          model: resolved.model,
          ...(params.isFirstUserTurn && conversation.title === 'New conversation'
            ? { title: cutText(content, CONVERSATION_TITLE_LENGTH).trim() || conversation.title }
            : {}),
        })
        .where(and(eq(conversations.id, conversation.id), eq(conversations.tenantId, tenantId)))
      await recordSpent(result.usage)

      const chatResult: ChatRunResult = {
        conversationId: conversation.id,
        messageId: assistantMessageId,
        usage: result.usage,
        stopReason: result.stopReason,
      }
      await emit(kitCustom(KIT_CUSTOM_EVENTS.usage, { usage: result.usage }))
      await emit({
        type: AguiEventType.RUN_FINISHED,
        threadId: conversation.id,
        runId,
        result: chatResult,
        usage: [
          {
            provider: resolved.provider,
            model: resolved.model,
            inputTokens: result.usage.inputTokens,
            outputTokens: result.usage.outputTokens,
          },
        ],
      })
    } catch (err) {
      // Left half way or failed: what it used counts against the budget all the same.
      if (spent)
        await recordSpent(spent).catch(why => logger.warn({ err: why }, 'chat: usage lost'))
      // A cancelled run closes silently: the socket is gone, and a terminal frame would be a lie.
      if (abort.signal.aborted) return
      const aiError = err instanceof AiError ? err : normalizeAiError(err, resolved.provider)
      logger.warn({ err: aiError, conversationId: conversation.id }, 'chat: stream failed')
      try {
        await toolEvents.closeOpen()
        await text.close()
        await emit({
          type: AguiEventType.RUN_ERROR,
          message: describeAiError(aiError),
          code: aiError.code,
        })
      } catch {
        // The connection went away while we were reporting the failure; nothing left to say.
      }
    } finally {
      clearInterval(poll)
      await looking
      // Last: whoever waits on this row (a Stop) is told that nothing of this reply can still run.
      await endChatRun(sdb, run).catch(err => logger.warn({ err }, 'chat: run row not removed'))
      await effects.close(handle.close)
      await tracer.flush()
    }
  })
}

/** A tool made from another still belongs to the unit that contributed it. */
const keptOwner = (tool: Tool, from: Tool | undefined): Tool =>
  !from || tool === from ? tool : ownTool(tool, unitOfTool(from))

/** The person a tool context is built for, and the connection it uses. */
type ToolPerson = Pick<AgentToolContext, 'db'> & { auth: AuthContext }

/** The tool context of a chat turn for `auth` on `db`, and the person behind it. */
function chatToolContext(
  c: AppContext,
  { db, auth }: ToolPerson,
  requesterUrls: ReadonlySet<string>,
  defer?: Defer
) {
  const route = withAuthAndDb(c)
  const { units, contracts } = hostOf(c)
  const platform = platformOf(c)
  const ctx: AgentToolContext = {
    db,
    cfg: route.cfg,
    env: c.env,
    platform,
    units,
    contracts,
    actor: actorOfAuth(auth),
    // The chatting person's own visibility — chat cannot surface a document its reader could not
    // open on the Knowledge page.
    scope: accessScopeOf(auth),
    can: (action, subject) => auth.ability.can(action, subject),
    // The request's own flags — `lookup_facts` rides on `knowledge-facts`.
    features: auth.features,
    requester: authRequester(auth, units),
    // An agent run may read 50 000 characters of a document because that is the job; a chat turn
    // may not, because the result sits in the same window as the history and every turn after it.
    // The prompt already discourages it — this is the limit.
    maxDocumentChars: CHAT_GET_DOCUMENT_MAX_CHARS,
    // What this person typed — their own turns (a conversation has one owner) and this one. Never
    // the assistant's turns, a tool result or the summary of older turns.
    requesterUrls,
  }
  const person = {
    auth,
    platform,
    logger: route.logger,
    tracer: route.tracer,
    defer: defer ?? route.defer,
  }
  return { ctx, person }
}

/**
 * What a unit opens a chat's thing with (`openChatContext`): the person this request is from, or
 * `auth` resolved again, on a connection that may only read.
 */
export function chatContextReader(
  c: AppContext,
  { db, auth }: ToolPerson = withAuthAndDb(c)
): AgentToolContext {
  const { ctx, person } = chatToolContext(c, { db, auth }, new Set())
  return withToolPerson(ctx, { ...person, readOnly: true })
}

/**
 * The tools chat offers the person this request is from, built on `db`: what a turn offers, and
 * what a chat approval's answer rebuilds to check the call again (`toolsFor('chat', …)`, with the
 * person's own scope, rights, flags and units). None when `CHAT_KNOWLEDGE_TOOLS` is off. For a
 * thread about something (`about`), those its kind offers, the thing opened for the person as they
 * are now: this rejects with the refusal when they may no longer open it.
 */
export async function chatToolsFor(
  c: AppContext,
  db: Database,
  requesterUrls: ReadonlySet<string> = new Set(),
  /** Where the tools' services put work for after the answer; a stream hands its own. */
  defer?: Defer,
  /**
   * The person, already resolved again for this call (a turn does, before each). Absent: the
   * request's, who is resolved again once a card is made, before what it was made for may run.
   */
  resolved?: AuthContext,
  /**
   * The conversation: always hand it. Its tools are told which one it is (`ToolCallInfo.thread`), and
   * a thread about something offers fewer.
   */
  about?: Pick<ConversationRow, 'contextKind' | 'contextRef' | 'contextHint'> &
    Partial<Pick<ConversationRow, 'id'>>,
  /** It, already opened for this person just now. */
  opened?: OpenedChatContext
): Promise<Tool[]> {
  const route = withAuthAndDb(c)
  const auth = resolved ?? route.auth
  const { cfg } = route
  if (!cfg.CHAT_KNOWLEDGE_TOOLS) return []
  const { ctx, person } = chatToolContext(c, { db, auth }, requesterUrls, defer)
  const { platform } = person
  const thing = about && contextOf(about)
  const open =
    opened ??
    (thing &&
      (await openChatContext(chatContextReader(c, { db, auth }), thing, about.contextHint, {
        stored: true,
      })))
  const narrow = (all: Tool[]) => {
    const within = open ? contextTools(all, open) : all
    return about?.id ? threadTools(within, about.id) : within
  }
  const tools = await toolsFor('chat', withToolPerson(ctx, { ...person, readOnly: false }), narrow)
  // A card is worked out by the same tools on a context that may only read (`Tool.approvalCard`).
  const reading = () =>
    toolsFor(
      'chat',
      withToolPerson(
        {
          ...ctx,
          db: readOnlyDatabase(db, Date.now() + APPROVAL_CARD_MS),
          platform: readOnlyPlatform(platform),
          env: readOnlyBindings(c.env),
        },
        { ...person, readOnly: true, records: db }
      ),
      narrow
    )
  const carded = withReadOnlyCards(tools, reading)
  const checked = resolved
    ? carded
    : recheckedAfterCards(c, db, auth, carded, now =>
        chatToolsFor(c, db, requesterUrls, defer, now, about)
      )
  return checked.map((tool, i) => keptOwner(tool, tools[i]))
}

/**
 * Rows read per turn: one more than the count backstop, so "is there an older prefix?" is answered
 * exactly rather than inferred from a full page. The real budget is characters — see
 * `chat-history.ts` for why a count alone produces a thread that fails on every turn.
 */
export const HISTORY_FETCH_LIMIT = CHAT_HISTORY_MAX_MESSAGES + 1

interface PrepareChatTurnOptions {
  /**
   * Already resolved by the caller, or being resolved (the AG-UI endpoint resolves before it adopts
   * a thread, and hands the same promise in).
   */
  resolved?: ResolvedChat | Promise<ResolvedChat>
  /**
   * Reuse an already-persisted user row instead of inserting one. `POST /api/agui/run` passes the
   * row a replayed message id resolved to, so a client retry does not double-insert.
   */
  userMessage?: MessageRow | Promise<MessageRow | undefined>
  /**
   * Persist the user turn under an id the CLIENT chose, which is what makes a replay detectable at
   * all — without it the row gets a fresh id and the same request twice is two turns.
   */
  userMessageId?: string
  /**
   * The conversation's id when the caller knows it before the row (the AG-UI thread id): the
   * history read starts with the others instead of after the conversation's.
   */
  conversationId?: string
  lead?: KitAguiEvent[]
  runId?: string
  /**
   * What the person is looking at in the thing the thread is about (400 on an ordinary thread). A
   * message without one says nothing is selected, and clears the last one; a continuation keeps it.
   */
  hint?: ChatContextHint
  /** The caller already ran `assertChatBudget` (the AG-UI endpoint does, before it adopts a thread). */
  budgetChecked?: boolean
  /**
   * A continuation: the assistant goes on from the caller's answer to this approval
   * (`POST …/approvals/:approvalId/continue`), over the thread as it stands, with NO user message
   * added (`content` is ignored). The ask must be the caller's, on this conversation, answered
   * (approved and run, or declined), never continued, and the person must not have written since;
   * else 404 or 409 `approval_not_continuable`. Claimed once, after every other check, so a 429 or
   * a 503 leaves it continuable and two continues at once are one turn.
   */
  afterApprovalId?: string
}

/** What {@link prepareChatTurn} answers: the turn's parameters and the thread as it now stands. */
export interface PreparedChatTurn extends ChatTurnParams {
  /**
   * The newest `HISTORY_FETCH_LIMIT` rows of the thread, oldest first, the user turn included:
   * the history read plus the row this turn inserted, so a caller showing the transcript
   * (`MESSAGES_SNAPSHOT`) reads nothing again.
   */
  transcript: MessageRow[]
}

/**
 * Everything that must happen — and may fail as a JSON envelope — BEFORE a stream opens: the chat
 * spend caps (429 `ai_budget_exceeded`, scope `chat` / `chat_user`, with no row written), resolve
 * the client (503 `ai_not_configured` lands here, with no row written), build the system prompt,
 * read the history the model sees, and persist the user turn.
 *
 * The reads start together (the conversation, when it is still a promise, the caps, the resolve,
 * the prompt and the history) and are judged in that order, so the refusal is the one the
 * sequential checks gave: the conversation's 403 or 404, then the refusal of the thing it is about
 * (`openChatContext`), then the 429, then the 503. Only then is the user turn written.
 */
export async function prepareChatTurn(
  c: AppContext,
  conversationOrRead: ConversationRow | Promise<ConversationRow>,
  content: string,
  options: PrepareChatTurnOptions = {}
): Promise<PreparedChatTurn> {
  const { db, tenantId, user, cfg, auth, defer } = withAuthAndDb(c)
  const { units } = hostOf(c)
  const conversationRead = started(Promise.resolve(conversationOrRead))
  const afterApprovalId =
    options.afterApprovalId === undefined
      ? undefined
      : requireUuid(options.afterApprovalId, 'approvalId')
  const unknownOf = (conversationId: string) => unknownOutcomes(db, { tenantId, conversationId })
  const historyOf = (conversationId: string) =>
    db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), eq(messages.tenantId, tenantId)))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(HISTORY_FETCH_LIMIT)
  const [conversation, answered, context, , resolved, prompt, recent, replayed, unknown, timeZone] =
    await inOrder([
      conversationRead,
      afterApprovalId
        ? conversationRead.then(row =>
            continuableApproval(
              db,
              { tenantId, conversationId: row.id, userId: user.id },
              afterApprovalId
            )
          )
        : undefined,
      conversationRead.then(row => {
        const thing = contextOf(row)
        if (!thing && options.hint)
          throw new BadRequestError('This chat is not about a page', 'chat_context_invalid')
        const stored = afterApprovalId !== undefined
        const hint = stored ? row.contextHint : options.hint
        return thing && openChatContext(chatContextReader(c), thing, hint, { stored })
      }),
      options.budgetChecked ? undefined : assertChatBudget(db, cfg, tenantId, user.id),
      options.resolved ?? resolveChat(db, cfg, platformOf(c), tenantId, { promptKey: 'chat' }),
      resolvePrompt(db, units, tenantId, 'chat', {
        appName: cfg.APP_NAME,
        tenantName: auth.tenant?.name ?? '',
        userName: user.name,
      }),
      options.conversationId
        ? historyOf(options.conversationId)
        : conversationRead.then(row => historyOf(row.id)),
      options.userMessage,
      options.conversationId
        ? unknownOf(options.conversationId)
        : conversationRead.then(row => unknownOf(row.id)),
      personTimeZone(c, db, tenantId),
    ])
  const system = withToday(prompt, todayLine(new Date(), timeZone))
  const history = recent.reverse()
  const earlier = replayed ? history.filter(m => m.id !== replayed.id) : history
  const isFirstUserTurn = !answered && !earlier.some(m => m.role === 'user')

  // A continuation goes on from the outcome the answer appended: the row is the turn, and it is
  // read last (an answer given while its own turn was still streaming lands before that turn's
  // reply), once. Anything the person wrote since means the conversation moved on.
  const outcome = answered && outcomeRowOf(earlier, answered)
  if (answered && !outcome) throw notContinuable('moved_on')
  const ordered = outcome ? [...earlier.filter(m => m.id !== outcome.id), outcome] : earlier

  // Trim to the character budget, newest-first; whatever falls out belongs to the summary.
  const { window, dropped } = selectHistoryWindow(ordered, { maxChars: cfg.CHAT_HISTORY_MAX_CHARS })
  const notices: KitNoticeCode[] = []
  if (dropped.length > 0) {
    notices.push(conversation.summary ? 'history_summarised' : 'history_truncated')
    // Compaction is a job, so the turn that FIRST crosses the budget answers without a summary —
    // the notice says so. The job recomputes the window itself and decides whether the pending
    // material is worth a model call, so enqueuing on every long turn is cheap and idempotent.
    if (pendingCompaction(dropped, conversation.summarisedThroughId).length > 0) {
      defer(() =>
        enqueueJob(platformOf(c).jobs, {
          type: 'chat.compact',
          payload: { tenantId, conversationId: conversation.id },
        })
      )
    }
  }

  // A replayed row is the turn: its stored text is what the model saw the first time, so the
  // caller's copy of it never overrides the record.
  let userMessage = replayed ?? outcome
  const turnText = userMessage?.content ?? content
  const transcript = [...history]
  if (answered) await claimApprovalContinuation(db, answered)
  const contextHint = answered ? conversation.contextHint : (options.hint ?? null)
  if (contextHint !== conversation.contextHint) {
    // For what follows this message and sends none: its calls that act, an approval, its continuation.
    await db
      .update(conversations)
      .set({ contextHint })
      .where(and(eq(conversations.id, conversation.id), eq(conversations.tenantId, tenantId)))
  }
  if (!userMessage) {
    const [row] = await db
      .insert(messages)
      .values({
        ...(options.userMessageId ? { id: options.userMessageId } : {}),
        conversationId: conversation.id,
        tenantId,
        role: 'user',
        content,
      })
      .returning()
      .catch(err => {
        // The client chose an id that already exists in ANOTHER conversation. Rare, and better
        // said out loud than papered over with a server id the client cannot replay against.
        if (isUniqueViolation(err))
          throw new ConflictError('That message id is already in use', 'message_id_in_use')
        throw err
      })
    if (!row) throw new Error('messages: insert returned no row')
    userMessage = row
    transcript.push(row)
    if (transcript.length > HISTORY_FETCH_LIMIT) transcript.shift()
  }

  // What this person typed — their own turns (a conversation has one owner) and this one. Never
  // the assistant's turns, a tool result or the summary of older turns.
  const requesterUrls = requesterUrlsFromTexts([
    ...window.filter(m => m.role === 'user').map(m => m.content),
    ...(answered ? [] : [turnText]),
  ])
  // The window's earlier tool calls, for a source rule: a URL web_search returned two turns ago
  // is as much this conversation's as one it returns now. Older turns fell out with the window.
  const earlierCalls = window.flatMap(m =>
    m.role === 'assistant'
      ? (m.toolCalls ?? []).map(({ name, result, isError }) => ({ name, result, isError }))
      : []
  )

  // A `tool` row (an approved or declined call's outcome) reads as the user's side; turns of one
  // role in a row are joined. A continuation adds no turn: the outcome row already ends the window.
  const past = historyMessages(window, unknown)
  const spoken: ChatMessage[] = answered ? past : withUserTurn(past, turnText)
  const chatMessages = context ? withPageData(spoken, context) : spoken

  return {
    conversation,
    userMessage,
    transcript,
    chatMessages,
    // The trimmed prefix comes back as the system prompt's volatile half, not as messages.
    system: withSummary(
      context ? withChatContext(system, context) : system,
      conversation.summary,
      conversation.summarisedThroughId
    ),
    resolved,
    buildTools: async (sdb, defer) => {
      const about = { ...conversation, contextHint }
      // Opened a moment ago for the first list; again for each call that acts, for who they are then.
      let opened = context ?? undefined
      const tools = await toolsForTurn(c, sdb, auth, person => {
        const now = opened
        opened = undefined
        return chatToolsFor(c, sdb, requesterUrls, defer, person, about, now)
      })
      return tools.map(({ tool, built }) => keptOwner(tool, built))
    },
    egress: { requesterUrls, earlierCalls },
    toolCards: chatToolCards(context?.definition, earlierCalls),
    // `AGENT_MAX_TURNS` (30) is a budget for a Workflow step with a ten-minute timeout; an
    // interactive reply shares the Worker's CPU and subrequest budget, so it gets a lower cap.
    maxTurns: chatMaxTurns(cfg.AGENT_MAX_TURNS, context?.definition),
    isFirstUserTurn,
    lead: options.lead,
    notices,
    runId: options.runId,
  }
}

/** The browser's time zone, else the organisation's setting (read only then), else UTC. */
async function personTimeZone(c: AppContext, db: AiDatabase, tenantId: string): Promise<string> {
  const sent = knownTimeZone(c.req.header(CHAT_TIME_ZONE_HEADER))
  if (sent) return sent
  const row = await db.query.tenantSettings.findFirst({
    columns: { timezone: true },
    where: (settings, { eq }) => eq(settings.tenantId, tenantId),
  })
  return knownTimeZone(row?.timezone) ?? 'UTC'
}

/**
 * The `tool` row an answered approval appended, when nothing the person wrote came after it: what a
 * continuation goes on from. Undefined when the person wrote since, or the row left the read.
 */
function outcomeRowOf(
  rows: readonly MessageRow[],
  approval: { toolCallId: string }
): MessageRow | undefined {
  for (let at = rows.length - 1; at >= 0; at--) {
    const row = rows[at] as MessageRow
    if (row.role === 'user') return undefined
    if (row.role === 'tool' && row.toolCalls?.some(call => call.id === approval.toolCallId)) {
      return row
    }
  }
  return undefined
}
