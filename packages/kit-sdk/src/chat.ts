/**
 * `streamChat` — a scoped, streamed chat turn for a plugin route, in AG-UI.
 *
 * The kit's own chat (`@rocketflare/kit-ai/chat/chat-turn`) is bound to a conversation row: it
 * persists both turns, compacts history and offers the knowledge tools. A plugin that answers a
 * question in its own surface ("Ask the Guide") wants none of that, and it must not rebuild the
 * parts it DOES want — the resolve seam, the streaming tool loop, the AG-UI encoder, usage and
 * tracing — because a copy of those is the thing that drifts. This is those parts, with the
 * plugin's prompt and its tools:
 *
 * ```
 * RUN_STARTED → STATE_SNAPSHOT { provider, model, tools[] } [→ CUSTOM kit.notice…]
 *   → per model turn: TEXT_MESSAGE_START → CONTENT… → END
 *                     TOOL_CALL_START → ARGS → END → TOOL_CALL_RESULT [→ CUSTOM <id>.… from a tool]
 *   -- recordUsage (awaited, on the stream's own client) --
 *   → CUSTOM <id>.… from onFinish → CUSTOM kit.usage → RUN_FINISHED { result: { text, usage, stopReason } }
 * ```
 *
 * The rules it holds for the plugin, so the plugin cannot get them wrong:
 *
 * - **Everything that can fail as JSON fails BEFORE the stream.** No chat provider is the kit's
 *   503 `ai_not_configured` envelope; a prompt key the plugin did not register or a feature label
 *   outside its namespace is a 500 with no stream opened.
 * - **The namespace is the PROMPT's owner.** `promptKey` must be one this plugin registered in
 *   `ServerPlugin.prompts`; the plugin that registered it is the id every CUSTOM event and the
 *   `feature` label must carry. A CUSTOM name outside `<id>.` (or under `kit.`) is refused: the
 *   run ends with `RUN_ERROR` code `invalid_custom_event`, never with the event on the wire.
 * - **Tools are built inside the stream, from the stream's database client** — the request's is
 *   closed the moment the Response is returned. Only the plugin's tools are offered; a tool that
 *   declares an approval gate is withheld (chat cannot park a turn).
 * - **Budgets are the chat's**: `AGENT_MAX_OUTPUT_TOKENS` per call (the resolved ceiling),
 *   `maxTurns` clamped to the interactive cap, history trimmed to `CHAT_HISTORY_MAX_CHARS`
 *   newest-first (a `kit.notice history_truncated` says so). A turn is not counted against
 *   `AGENT_TENANT_DAILY_COST_USD` (agent runs only) nor the kit chat's caps: it is recorded under
 *   the unit's own `domain`, and the unit's daily cap, when one is set, refuses it BEFORE the
 *   stream (429 `ai_budget_exceeded`, scope `domain`).
 * - **Cancellation emits nothing**; a failure closes open messages and emits `RUN_ERROR` — the
 *   same terminal conventions as the kit's chat.
 *
 * `@rocketflare/kit-ai/prompts/internal/registry` (the registry, and `promptOwner` over it) and
 * `@rocketflare/kit-agents/budgets/budgets` are reached through a FUNCTION-SCOPE
 * `await import(...)`: it reads the plugin barrel at module scope, which imports every plugin,
 * which imports this module — the cycle `http.ts` documents.
 */

import {
  aguiTextSegmenter,
  aguiToolEvents,
  createAguiEncoder,
  kitCustom,
} from '@rocketflare/kit-ai/chat/internal/agui'
import { workersAiStreamsTools } from '@rocketflare/kit-ai/models/internal/client'
import {
  AiError,
  describeAiError,
  normalizeAiError,
} from '@rocketflare/kit-ai/models/internal/errors'
import { resolveChat } from '@rocketflare/kit-ai/models/internal/resolve'
import { traceChatClient } from '@rocketflare/kit-ai/models/internal/tracing'
import type { ChatClient, ChatDelta, StopReason } from '@rocketflare/kit-ai/models/types'
import type { RegistryPromptKey } from '@rocketflare/kit-ai/prompts/internal/registry'
import { assertChatBudget } from '@rocketflare/kit-ai/spend/internal/budgets'
import { recordUsage } from '@rocketflare/kit-ai/spend/usage'
import {
  type RunStreamingChatOptions,
  runStreamingChat,
  type StreamingToolCall,
  type Tool,
} from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { toolsForTurn, turnEffects } from '@rocketflare/kit-ai/tool-loop/internal/chat-person'
import { acts, refuseChatTrifecta } from '@rocketflare/kit-ai/tool-loop/internal/governance'
import { requesterUrlsFromTexts } from '@rocketflare/kit-ai/tool-loop/internal/requester-urls'
import {
  limitSurfaceTools,
  unitAutonomyLimits,
} from '@rocketflare/kit-ai/tool-loop/internal/surface-limits'
import { withToolPerson } from '@rocketflare/kit-ai/tool-loop/internal/tool-person'
import {
  AguiEventType,
  KIT_CUSTOM_EVENTS,
  type KitAguiEvent,
  type KitNoticeCode,
} from '@rocketflare/kit-contracts/ai/agui'
import {
  CHAT_HISTORY_MAX_MESSAGES,
  CHAT_MAX_TOOL_TURNS,
  type TokenUsage,
} from '@rocketflare/kit-contracts/ai/chat'
import { inOrder, started } from '@rocketflare/kit-core/db/internal/in-order'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { streamDatabase, withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import type { AppContext, AuthContext } from '@rocketflare/kit-core/http/types'
import { withAgentTrace } from '@rocketflare/kit-core/observability/internal/tracing'
import { DomainUnavailableError } from '@rocketflare/kit-core/org/internal/domain-switch'
import { accessScopeOf } from '@rocketflare/kit-core/permissions/internal/access-sql'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { stream } from 'hono/streaming'
import { type ToolCtx, toolCtx } from './ai'
import type { Database } from './types'

/** The kit's provider-neutral model client, and what its calls take and give: what `openChat` hands a loop. */
export type {
  ChatClient,
  ChatDelta,
  ChatParams,
  ChatResult,
} from '@rocketflare/kit-ai/models/types'

/** One prior turn of the plugin's own conversation, oldest first. */
export interface StreamChatTurn {
  role: 'user' | 'assistant'
  content: string
}

/** Emit one CUSTOM event named `<plugin id>.<what>`. Any other name is refused. */
export type StreamChatEmit = (name: string, value: unknown) => Promise<void>

/** What a plugin's tool builder is handed: the usual `ToolCtx`, on the stream's client, plus `emit`. */
export interface StreamChatToolCtx extends ToolCtx {
  emit: StreamChatEmit
}

/** What the turn produced, handed to `onFinish` and returned in `RUN_FINISHED.result`. */
export interface StreamChatResult {
  /** The text the reader was shown, every turn's joined. */
  text: string
  toolCalls: StreamingToolCall[]
  usage: TokenUsage
  stopReason: StopReason | 'max_turns'
  provider: string
  model: string
}

export interface StreamChatOptions {
  /**
   * A key THIS plugin registered in `ServerPlugin.prompts`. Its text (a tenant's override or the
   * default) is the system prompt, and `agent_models` may assign it a model of its own.
   */
  promptKey: string
  /**
   * Per-request context appended AFTER the prompt (the volatile half of the system prompt, so the
   * prompt itself stays cacheable) — the screen the person is on, say. Never tenant data the reader
   * could not otherwise see.
   */
  system?: string
  /** `{{variables}}` for the prompt, over the defaults `appName`, `tenantName` and `userName`. */
  variables?: Record<string, string | undefined>
  /** The conversation so far, oldest first. Trimmed newest-first to `CHAT_HISTORY_MAX_CHARS`. */
  history?: readonly StreamChatTurn[]
  /** This turn's question. */
  message: string
  /**
   * The plugin's own tools, built INSIDE the stream from the context it is handed (the stream's
   * database client, the reader's scope and grants). No kit knowledge tool is added.
   *
   * Called again before each call of a tool that writes or may send data out, for the person as they
   * are then, and that list's tool is what runs. What a turn's calls share lives outside it.
   */
  tools?: (ctx: StreamChatToolCtx) => Tool[] | Promise<Tool[]>
  /** Model turns allowed; clamped to the interactive cap (`CHAT_MAX_TOOL_TURNS`, `AGENT_MAX_TURNS`). */
  maxTurns?: number
  /** Many tools of connected services are sent as cards; `false` sends all in full (`RunToolLoopOptions`). */
  toolCards?: RunStreamingChatOptions['toolCards']
  /** The `ai_usage` label: `<plugin id>`, `<plugin id>:<what>` or `<plugin id>.<what>`. */
  feature: string
  /** Aborts the turn as if the client went away (nothing more is emitted). */
  signal?: AbortSignal
  /** Echoed as `threadId` on `RUN_STARTED` / `RUN_FINISHED`; a fresh uuid when absent. */
  threadId?: string
  /**
   * After the model's last turn, before `RUN_FINISHED`: emit the plugin's closing events
   * (`guide.answer` with its citations). A throw here is a `RUN_ERROR`.
   */
  onFinish?: (result: StreamChatResult, ctx: { emit: StreamChatEmit }) => void | Promise<void>
}

/** A CUSTOM name a plugin may not emit. A TYPE, so the stream can say which code it was. */
export class InvalidCustomEventError extends Error {
  readonly code = 'invalid_custom_event'
  constructor(message: string) {
    super(message)
    this.name = 'InvalidCustomEventError'
  }
}

/** Why `name` is not a CUSTOM event `pluginId` may emit, or null when it may. Pure. */
export function customEventNameIssue(pluginId: string, name: string): string | null {
  if (name.startsWith('kit.')) return `'${name}' is in the kit's reserved 'kit.' namespace`
  const prefix = `${pluginId}.`
  if (!name.startsWith(prefix) || name.length === prefix.length) {
    return `'${name}' must be named '${prefix}<what>'`
  }
  return null
}

/** Why `feature` is not a usage label `pluginId` may record under, or null when it may. Pure. */
export function usageFeatureIssue(pluginId: string, feature: string): string | null {
  if (feature === pluginId) return null
  if (
    (feature.startsWith(`${pluginId}:`) || feature.startsWith(`${pluginId}.`)) &&
    feature.length > pluginId.length + 1
  ) {
    return null
  }
  return `feature '${feature}' must be '${pluginId}', '${pluginId}:<what>' or '${pluginId}.<what>'`
}

/** Newest-first under both budgets; the newest turn is kept even when it alone is over. */
function trimHistory(
  history: readonly StreamChatTurn[],
  maxChars: number
): { kept: StreamChatTurn[]; dropped: number } {
  const kept: StreamChatTurn[] = []
  let chars = 0
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i] as StreamChatTurn
    chars += turn.content.length
    if (kept.length > 0 && (chars > maxChars || kept.length >= CHAT_HISTORY_MAX_MESSAGES)) break
    kept.unshift(turn)
  }
  // The window opens on a person's turn: an assistant turn first, or two user turns in a row once
  // this turn's message is appended, is a request some providers refuse.
  while (kept[0]?.role === 'assistant') kept.shift()
  return { kept, dropped: history.length - kept.length }
}

/** Does the unit's code declare a daily cost cap (`defineDomain({ budget })`)? */
function declaresDailyCap(units: readonly { id: string }[], unitId: string): boolean {
  const unit = units.find(u => u.id === unitId) as
    | { budget?: { dailyCostUsd?: number } }
    | undefined
  return unit?.budget?.dailyCostUsd !== undefined
}

/**
 * Stream one chat turn for a plugin route, as AG-UI (SSE, or protobuf when the client's `Accept`
 * negotiates it). Call it as the route's return value:
 *
 * ```ts
 * router.post('/ask', validate('json', askSchema), c =>
 *   streamChat(c, { promptKey: 'guide-chat', feature: 'guide:ask', message, history,
 *     tools: ctx => guideTools(ctx), onFinish: (r, { emit }) => emit('guide.answer', cite(r.text)) }))
 * ```
 */
export async function streamChat(c: AppContext, options: StreamChatOptions): Promise<Response> {
  const { db, cfg, tenantId, user, auth, tracer, logger } = withAuthAndDb(c)
  const { units, contracts } = hostOf(c)

  // ---- everything that can fail as JSON, before the first frame ----
  const { promptOwner, resolvePrompt } = await import(
    '@rocketflare/kit-ai/prompts/internal/registry'
  )
  const pluginId = promptOwner(units, options.promptKey)
  if (!pluginId) {
    throw new Error(
      `streamChat: prompt '${options.promptKey}' is not registered by any installed plugin's ServerPlugin.prompts`
    )
  }
  const featureIssue = usageFeatureIssue(pluginId, options.feature)
  if (featureIssue) throw new Error(`streamChat: ${featureIssue}`)
  // The unit's own daily cap (code, or a lower override): 429 `ai_budget_exceeded`, scope `domain`.
  // Function-scope import for the same cycle as `@rocketflare/kit-ai/prompts/internal/registry`
  // above (it reads the registry).
  const { assertDomainSpend } = await import('@rocketflare/kit-agents/budgets/budgets')
  // The cap, the resolve (503 `ai_not_configured` lands here, as an envelope) and the prompt start
  // together and are judged in that order: the 429 before the 503.
  const [, resolved, prompt] = await inOrder([
    assertDomainSpend(db, units, tenantId, pluginId),
    resolveChat(db, cfg, platformOf(c), tenantId, {
      promptKey: options.promptKey,
      // The unit's own daily cap counts priced rows only: an unpriced model it pays for is refused.
      costCapped: declaresDailyCap(units, pluginId),
    }),
    resolvePrompt(db, units, tenantId, options.promptKey as RegistryPromptKey, {
      appName: cfg.APP_NAME,
      tenantName: auth.tenant?.name ?? '',
      userName: user.name,
      ...options.variables,
    }),
  ])
  const system = options.system ? { stable: prompt, volatile: options.system } : prompt
  const { kept, dropped } = trimHistory(options.history ?? [], cfg.CHAT_HISTORY_MAX_CHARS)
  const notices: KitNoticeCode[] = dropped > 0 ? ['history_truncated'] : []
  const chatMessages = [
    ...kept.map(t => ({ role: t.role, content: t.content })),
    { role: 'user' as const, content: options.message },
  ]
  const maxTurns = Math.max(
    1,
    Math.min(options.maxTurns ?? CHAT_MAX_TOOL_TURNS, CHAT_MAX_TOOL_TURNS, cfg.AGENT_MAX_TURNS)
  )
  const threadId = options.threadId ?? crypto.randomUUID()
  const runId = crypto.randomUUID()

  const encoder = createAguiEncoder(c.req.header('Accept'))
  c.header('Content-Type', encoder.contentType)
  if (!encoder.binary) {
    c.header('Cache-Control', 'no-cache')
    c.header('Connection', 'keep-alive')
    c.header('X-Accel-Buffering', 'no')
  }

  return stream(c, async s => {
    const handle = streamDatabase(c)
    const sdb = handle.db
    const effects = turnEffects(c, logger)
    const abort = new AbortController()
    s.onAbort(() => abort.abort())
    if (options.signal?.aborted) abort.abort()
    else options.signal?.addEventListener('abort', () => abort.abort(), { once: true })

    const write = async (event: KitAguiEvent) => {
      const bytes = await encoder.encode(event)
      if (bytes) await s.write(bytes)
    }
    // The first refused name, kept so a refusal inside a TOOL (whose throw the loop turns into an
    // error result the model reads) still ends the run.
    let refused: InvalidCustomEventError | null = null
    const emit: StreamChatEmit = async (name, value) => {
      const issue = customEventNameIssue(pluginId, name)
      if (issue) {
        refused ??= new InvalidCustomEventError(`Plugin '${pluginId}' may not emit ${issue}`)
        throw refused
      }
      await write({ type: AguiEventType.CUSTOM, name, value })
    }
    const text = aguiTextSegmenter(write, crypto.randomUUID())
    const toolEvents = aguiToolEvents(write, text)

    try {
      await write({ type: AguiEventType.RUN_STARTED, threadId, runId })
      // The unit's limits are read alongside its tools (one read, remembered for the turn).
      if (options.tools) void started(unitAutonomyLimits(sdb, tenantId))
      // Judged as the kit's chat judges its set (`toolsFor('chat')`): the organisation's limit on
      // this unit refuses its write and egress tools, and a set holding the trifecta refuses its
      // unanswered egress tools. Both keep the tool listed, answering why it did not run.
      const build = async (person: AuthContext): Promise<Tool[]> => {
        // The door the route passed, shut since: none of the unit's tools.
        if (auth.domains.includes(pluginId) && !person.domains.includes(pluginId)) return []
        const actor = actorOfAuth(person)
        const platform = platformOf(c)
        const built =
          (await options.tools?.({
            ...toolCtx(
              withToolPerson(
                {
                  db: sdb,
                  cfg,
                  env: c.env,
                  platform,
                  units,
                  contracts,
                  actor,
                  scope: accessScopeOf(person),
                  can: (action, subject) => person.ability.can(action, subject),
                },
                {
                  auth: person,
                  platform,
                  logger,
                  tracer,
                  defer: effects.defer,
                  readOnly: false,
                  unitId: pluginId,
                }
              )
            ),
            emit,
          })) ?? []
        const limited = built.some(tool => tool.handler && acts(tool))
          ? limitSurfaceTools(
              built,
              () => pluginId,
              await unitAutonomyLimits(sdb, tenantId),
              'chat'
            )
          : built
        return refuseChatTrifecta(limited, logger)
      }
      const tools = (await toolsForTurn(c, sdb, auth, build)).map(({ tool }) => tool)

      await write({
        type: AguiEventType.STATE_SNAPSHOT,
        snapshot: {
          provider: resolved.provider,
          model: resolved.model,
          tools: tools.map(t => t.name),
          capabilities: { humanInTheLoop: { supported: false, feedback: false } },
        },
      })
      if (
        resolved.provider === 'workers_ai' &&
        tools.length > 0 &&
        !workersAiStreamsTools(resolved.model)
      ) {
        await write(kitCustom(KIT_CUSTOM_EVENTS.notice, { code: 'workers_ai_no_token_streaming' }))
      }
      for (const code of notices) await write(kitCustom(KIT_CUSTOM_EVENTS.notice, { code }))

      const loop = await withAgentTrace(
        options.feature,
        {
          tracer,
          tenantId,
          userId: user.id,
          tags: [pluginId, 'chat'],
          metadata: { model: resolved.model, promptKey: options.promptKey },
          input: options.message,
        },
        trace =>
          runStreamingChat(
            traceChatClient(resolved.client, trace, { provider: resolved.provider }, tracer),
            {
              model: resolved.model,
              maxTokens: resolved.maxOutputTokens,
              system,
              messages: chatMessages,
              tools,
              maxTurns,
              ...(options.toolCards !== undefined && { toolCards: options.toolCards }),
              signal: abort.signal,
              onDelta: delta => text.delta(delta),
              onToolStart: toolEvents.onToolStart,
              // A source rule's 'user' source: what this person asked in this turn.
              egress: { requesterUrls: requesterUrlsFromTexts([options.message]) },
              onToolEnd: async call => {
                await toolEvents.onToolEnd(call)
                if (refused) throw refused
              },
            }
          )
      )
      await text.close()

      // Recorded BEFORE the terminal event, on the stream's client, awaited — even when a refused
      // event is about to fail the run: the tokens were spent either way.
      await recordUsage(sdb, {
        tenantId,
        userId: user.id,
        feature: options.feature,
        // The unit's spend, so its daily cap sees it; never the kit chat's.
        domain: pluginId,
        provider: resolved.provider,
        model: resolved.model,
        usage: loop.usage,
      })
      if (refused) throw refused

      const result: StreamChatResult = {
        text: loop.text,
        toolCalls: loop.toolCalls,
        usage: loop.usage,
        // Nothing here asks a reply to stop, so it never answers 'stopped'.
        stopReason: loop.stopReason === 'stopped' ? 'end_turn' : loop.stopReason,
        provider: resolved.provider,
        model: resolved.model,
      }
      await options.onFinish?.(result, { emit })
      await write(kitCustom(KIT_CUSTOM_EVENTS.usage, { usage: loop.usage }))
      await write({
        type: AguiEventType.RUN_FINISHED,
        threadId,
        runId,
        result: { text: loop.text, usage: loop.usage, stopReason: loop.stopReason },
        usage: [
          {
            provider: resolved.provider,
            model: resolved.model,
            inputTokens: loop.usage.inputTokens,
            outputTokens: loop.usage.outputTokens,
          },
        ],
      })
    } catch (err) {
      // A cancelled turn closes silently: the socket is gone, and a terminal frame would be a lie.
      if (abort.signal.aborted) return
      const failure =
        err instanceof InvalidCustomEventError
          ? { message: err.message, code: err.code }
          : (() => {
              const aiError =
                err instanceof AiError ? err : normalizeAiError(err, resolved.provider)
              return { message: describeAiError(aiError), code: aiError.code as string }
            })()
      logger.warn({ err, plugin: pluginId, feature: options.feature }, 'streamChat: turn failed')
      try {
        await toolEvents.closeOpen()
        await text.close()
        await write({ type: AguiEventType.RUN_ERROR, ...failure })
      } catch {
        // The connection went away while we were reporting the failure; nothing left to say.
      }
    } finally {
      await effects.close(handle.close)
      await tracer.flush()
    }
  })
}

// ---- openChat: the model for a loop the kit does not run ------------------------------------------

export interface OpenChatOptions {
  /**
   * The unit the spend belongs to: installed, and open to this person in this organisation (404
   * `domain_unavailable` when it is turned off here or restricted to groups they are not in).
   */
  unitId: string
}

/** What `OpenedChat.run` hands the loop, for as long as `run`'s callback runs. */
export interface OpenedChatSession {
  /**
   * The chat model, metered: before each call after the first, the chat and unit caps are judged
   * again (a spent cap throws the 429 `BudgetExceededError`, `ai_budget_exceeded`), and each call
   * records its own usage, awaited, as it completes. Traced like `streamChat`'s calls.
   */
  client: ChatClient
  /** A database client for the run's life (the request's closes once the Response returns). */
  db: Database
}

/** The workspace's chat model, opened for one unit under the chat budget. */
export interface OpenedChat {
  provider: string
  model: string
  /** The per-call `max_tokens` ceiling (`AGENT_MAX_OUTPUT_TOKENS`). */
  maxOutputTokens: number
  /**
   * Run the loop. The client and database exist only inside `fn`; when it settles, the database
   * closes and the trace flushes. Call it inside the stream body, so the loop outlives the request.
   */
  run<T>(fn: (session: OpenedChatSession) => Promise<T>): Promise<T>
}

/**
 * Wrap a client so every call is judged against the caps before it starts (except the first, which
 * `openChat` judged before any stream) and records its usage, awaited, when its result arrives. A
 * stream the caller abandons after its usage arrived still records it.
 */
function meteredClient(
  client: ChatClient,
  judge: () => Promise<void>,
  record: (usage: TokenUsage) => Promise<void>
): ChatClient {
  let calls = 0
  const before = async () => {
    if (calls++ > 0) await judge()
  }
  return {
    provider: client.provider,
    ...(client.countTokens && { countTokens: client.countTokens.bind(client) }),
    async complete(params) {
      await before()
      const result = await client.complete(params)
      await record(result.usage)
      return result
    },
    async *stream(params) {
      await before()
      let pending: TokenUsage | null = null
      let recorded = false
      try {
        for await (const delta of client.stream(params) as AsyncIterable<ChatDelta>) {
          if (delta.type === 'usage') pending = delta.usage
          if (delta.type === 'end') {
            recorded = true
            await record(delta.result.usage)
          }
          yield delta
        }
      } finally {
        if (!recorded && pending) await record(pending)
      }
    },
  }
}

/**
 * The workspace's chat model for a unit route that runs its OWN model loop: a third-party agent
 * that takes a provider and drives the turns itself. Prefer `streamChat` whenever the kit's loop
 * fits; this is for a loop the unit cannot replace.
 *
 * Before any stream opens, so each is the kit's JSON envelope: the unit must be open to the caller
 * (404 `domain_unavailable`), the chat caps (`CHAT_TENANT_DAILY_COST_USD`, `CHAT_USER_DAILY_COST_USD`)
 * and the unit's own daily cap must have room (429 `ai_budget_exceeded`), and a model must resolve
 * (503 `ai_not_configured`). The spend is the kit chat's (`feature: 'chat'`), labelled with the
 * unit's `domain`, so both the chat caps and the unit's cap count it. The kit records it, per call:
 * the unit never handles usage.
 *
 * ```ts
 * router.post('/agent', async c => {
 *   const chat = await openChat(c, { unitId: 'my-plugin' })
 *   return new Response(new ReadableStream({
 *     start: controller => chat.run(async ({ client, db }) => { ...the loop... })
 *       .finally(() => controller.close()),
 *   }))
 * })
 * ```
 */
export async function openChat(c: AppContext, options: OpenChatOptions): Promise<OpenedChat> {
  const { db, cfg, tenantId, user, auth, tracer } = withAuthAndDb(c)
  const { units } = hostOf(c)
  const { unitId } = options
  if (!units.some(u => u.id === unitId)) {
    throw new Error(`openChat: '${unitId}' is not an installed unit`)
  }
  if (!auth.domains.includes(unitId)) throw new DomainUnavailableError(unitId)
  // Function-scope, for the cycle the file header names: the budgets read the units.
  const { assertDomainSpend } = await import('@rocketflare/kit-agents/budgets/budgets')
  const judge = (on: typeof db) =>
    inOrder([
      assertChatBudget(on, cfg, tenantId, user.id),
      assertDomainSpend(on, units, tenantId, unitId),
    ]).then(() => undefined)
  // The caps, then the resolve, judged in that order: the 429 before the 503.
  const [, resolved] = await inOrder([
    judge(db),
    resolveChat(db, cfg, platformOf(c), tenantId, {
      // The unit's own daily cap counts priced rows only: an unpriced model it pays for is refused.
      costCapped: declaresDailyCap(units, unitId),
    }),
  ])

  return {
    provider: resolved.provider,
    model: resolved.model,
    maxOutputTokens: resolved.maxOutputTokens,
    async run(fn) {
      const handle = streamDatabase(c)
      const sdb = handle.db
      try {
        return await withAgentTrace(
          `${unitId}:chat`,
          {
            tracer,
            tenantId,
            userId: user.id,
            tags: [unitId, 'chat'],
            metadata: { model: resolved.model },
          },
          trace =>
            fn({
              db: sdb,
              client: meteredClient(
                traceChatClient(resolved.client, trace, { provider: resolved.provider }, tracer),
                () => judge(sdb),
                async usage => {
                  await recordUsage(sdb, {
                    tenantId,
                    userId: user.id,
                    feature: 'chat',
                    domain: unitId,
                    provider: resolved.provider,
                    model: resolved.model,
                    usage,
                  })
                }
              ),
            })
        )
      } finally {
        await handle.close()
        await tracer.flush()
      }
    },
  }
}
