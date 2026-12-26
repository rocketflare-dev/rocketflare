/**
 * Provider adapters behind the `ChatClient` / `EmbeddingsClient` seam in `types.ts`.
 *   - `anthropic` / `anthropic_compatible` → `@anthropic-ai/sdk` (fetch-based, runs in Workers).
 *     The SDK sends the key as `Authorization: Bearer` and API version `2026-10-21` to both.
 *   - `openai` → a small fetch client for the Responses API (`/v1/responses`, SSE, `store: false`);
 *     `openai_compatible` → the same for `/v1/chat/completions`. Both use `/v1/embeddings`. Base
 *     URLs include `/v1`.
 * What a MODEL accepts — thinking mode, sampling params, a forced `tool_choice` — is
 * `@rocketflare/kit-contracts/ai/internal/models`; each adapter recovers once from a refusal the
 * traits misjudged. Reasoning (Claude thinking blocks, OpenAI reasoning items) rides the transcript
 * as opaque `reasoning` blocks and goes back to the provider that produced it, unmodified.
 *   - `workers_ai` → `platform.ai.run(model, …)` (Workers AI on Cloudflare): `{ text }` for embeddings, `{ messages, tools, stream }`
 *     for chat (zero key; the binding proxies to the account, so every call is billed to it).
 *     Only the newer Workers AI models take `tool_choice` (`WORKERS_AI_TOOL_CHOICE_MODELS` in
 *     `providers.ts`, which is also the picker's list); for the rest a forced tool becomes a system
 *     instruction. Tool calls inside a stream are undocumented,
 *     so `stream()` with tools runs one non-streamed call and replays it as deltas.
 * Per-tenant request defaults (`service_tier`, `thinking`) are injected HERE, where the client is
 * built, so no call site can forget them; `reconcileThinking` keeps a thinking budget legal against
 * the request it lands in. `fetch` is injectable so tests drive the adapters without a network.
 * `@anthropic-ai/sdk` is loaded on a client's first Anthropic call (`loadAnthropic`), never at Worker
 * startup (CONCEPTS §10, "Worker startup"); only its types are imported here.
 */

import type Anthropic from '@anthropic-ai/sdk'
import type { TokenUsage } from '@rocketflare/kit-contracts/ai/chat'
import {
  ADAPTIVE_THINKING_MIN_MAX_TOKENS,
  type AiProvider,
  EMBEDDING_DIM,
  type ReasoningLevel,
  THINKING_ANSWER_HEADROOM,
} from '@rocketflare/kit-contracts/ai/config'
import {
  type ModelTraits,
  modelTraits,
  openAiLowestEffort,
  openAiModelTraits,
  reasoningControl,
  reasoningValue,
} from '@rocketflare/kit-contracts/ai/internal/models'
import type { ModelRuntime } from '@rocketflare/kit-core/platform/types'
import { cachedSystem, withRollingCacheBreakpoints } from '../../tool-loop/agent-loop'
import { DEFAULT_BASE_URLS, WORKERS_AI_TOOL_CHOICE_MODELS } from '../providers'
import type {
  ChatClient,
  ChatDelta,
  ChatMessage,
  ChatParams,
  ChatResult,
  ContentBlock,
  EmbeddingsClient,
  EmbedResult,
  RequestDefaults,
  StopReason,
} from '../types'
import { textOf } from '../types'
import { AiError, AiNotConfiguredError, normalizeAiError } from './errors'
import {
  DEFAULT_IMAGE_MAX_BYTES,
  DEFAULT_IMAGE_MAX_TOTAL_BYTES,
  guardImages,
  hasImages,
  imageUrlOf,
} from './images'

export type FetchLike = typeof fetch

export interface ChatClientOptions {
  provider: AiProvider
  apiKey?: string | null
  baseUrl?: string | null
  defaults?: RequestDefaults
  /** The platform's hosted models (`platform.ai`), for `workers_ai`. */
  ai?: ModelRuntime | null
  /** Injected for tests; defaults to the global `fetch`. */
  fetch?: FetchLike
  /** `workers_ai` only: how long to wait for `ai.run` (it cannot be aborted). */
  timeoutMs?: number
  /** Decoded bytes one image may hold (`AI_IMAGE_MAX_BYTES`); default `DEFAULT_IMAGE_MAX_BYTES`. */
  imageMaxBytes?: number
  /** Decoded bytes a call's images may hold together (`AI_IMAGE_MAX_TOTAL_BYTES`). */
  imageMaxTotalBytes?: number
}

export interface EmbeddingsClientOptions {
  provider: AiProvider
  model: string
  apiKey?: string | null
  baseUrl?: string | null
  /** The platform's hosted models (`platform.ai`), for `workers_ai`. */
  ai?: ModelRuntime | null
  fetch?: FetchLike
}

/**
 * The largest `max_tokens` the Anthropic SDK sends without streaming: it expects an hour per 128k
 * tokens and refuses a call it expects to pass ten minutes (`calculateNonstreamingTimeout`).
 */
const NON_STREAMING_MAX_TOKENS = Math.floor((128_000 * 10) / 60)

/** `tool_choice` values that FORCE a tool call and are therefore incompatible with extended thinking. */
const FORCED_TOOL_CHOICES = new Set(['tool', 'any'])

/**
 * Make an enabled thinking budget legal against the request it lands in: (1) thinking may not be
 * enabled when `tool_choice` forces a tool — drop it; (2) `max_tokens` must clear the budget by a
 * usable margin — raise it (output is billed on tokens produced, a cap never reached costs nothing).
 */
export function reconcileThinking(body: Record<string, unknown>): Record<string, unknown> {
  const thinking = body.thinking as { type?: string; budget_tokens?: number } | undefined
  if (thinking?.type !== 'enabled' || typeof thinking.budget_tokens !== 'number') return body
  const choice = (body.tool_choice as { type?: string } | undefined)?.type ?? ''
  if (FORCED_TOOL_CHOICES.has(choice)) {
    const { thinking: _dropped, ...rest } = body
    return rest
  }
  const floor = thinking.budget_tokens + THINKING_ANSWER_HEADROOM
  if (typeof body.max_tokens === 'number' && body.max_tokens >= floor) return body
  return { ...body, max_tokens: floor }
}

/**
 * The `thinking` field a config's setting becomes for THIS model, or undefined to send none.
 * `anthropic_compatible` vendors serve their own models behind Anthropic's wire format, so they keep
 * the original contract — explicit `disabled`, `enabled` + budget — and the refusal retry in the
 * client (`modelTraits`). First-party Claude follows `anthropicModelTraits`: 4.5 and earlier take
 * a budget; 4.6+ take `adaptive` (a stored budget is ignored — 4.7+ refuse it); "off" is
 * `disabled`, Sonnet 5.5's `between_tools`, or nothing at all on a model that always thinks.
 */
function anthropicThinking(
  provider: AiProvider,
  model: string,
  traits: ModelTraits,
  reasoning: Reasoning
): Record<string, unknown> | undefined {
  if (traits.thinking === 'extended') {
    const budget = !reasoning.on
      ? undefined
      : reasoning.level
        ? reasoningValue(reasoningControl(provider, model), reasoning.level)
        : reasoning.budget
    return typeof budget === 'number'
      ? { type: 'enabled', budget_tokens: budget }
      : { type: 'disabled' }
  }
  if (reasoning.on) return { type: 'adaptive' }
  if (traits.thinkingOff === 'disabled') return { type: 'disabled' }
  if (traits.thinkingOff === 'between_tools') return { type: 'between_tools' }
  return undefined
}

/**
 * Claude's `output_config.effort` for adaptive thinking: the level's effort while it reasons. None
 * otherwise: a model that cannot stop (Opus 5.5, Fable) then reasons at Anthropic's recommended
 * default, and a row saved before levels keeps the model's own default too.
 */
function anthropicEffort(
  provider: AiProvider,
  model: string,
  traits: ModelTraits,
  reasoning: Reasoning
): string | undefined {
  if (provider !== 'anthropic' || traits.thinking !== 'adaptive') return undefined
  const control = reasoningControl(provider, model)
  return reasoning.on && reasoning.level
    ? (reasoningValue(control, reasoning.level) as string)
    : undefined
}

/**
 * `reasoning_effort` for a model that takes one (Gemini, GLM 5.3), or undefined to send none: with no
 * level, and for "off" on a model that cannot stop, the provider's own default applies.
 */
function reasoningEffort(
  provider: AiProvider,
  params: ChatParams,
  defaults: RequestDefaults | undefined
): number | string | undefined {
  if (modelTraits(provider, params.model).thinking !== 'effort') return undefined
  const { on, level } = reasoningFor(params, defaults)
  return on && level ? reasoningValue(reasoningControl(provider, params.model), level) : undefined
}

/** The body params a config's defaults imply. Thinking is sent EXPLICITLY when the model takes it. */
function anthropicDefaults(
  provider: AiProvider,
  params: ChatParams,
  traits: ModelTraits,
  defaults: RequestDefaults | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (defaults?.serviceTier) out.service_tier = defaults.serviceTier
  const reasoning = reasoningFor(params, defaults)
  const thinking = anthropicThinking(provider, params.model, traits, reasoning)
  if (thinking) out.thinking = thinking
  const effort = anthropicEffort(provider, params.model, traits, reasoning)
  if (effort) out.output_config = { effort }
  return out
}

/** What a call asks of the model's reasoning: on at a level (or a stored budget), or off. */
interface Reasoning {
  on: boolean
  level?: ReasoningLevel
  budget?: number
}

/**
 * The call's own `reasoning` (an agent's or a step's `ModelCallOptions`) over the config's
 * setting. A config saved before levels is on with no level: a stored budget where the model takes
 * one, else the model's default depth.
 */
export function reasoningFor(params: ChatParams, defaults: RequestDefaults | undefined): Reasoning {
  if (params.reasoning === 'off') return { on: false }
  if (params.reasoning) return { on: true, level: params.reasoning }
  const setting = defaults?.thinking
  if (!setting?.enabled) return { on: false }
  return {
    on: true,
    ...(setting.level && { level: setting.level }),
    ...(setting.budgetTokens && { budget: setting.budgetTokens }),
  }
}

/**
 * The chat client for `opts.provider`. Every call's images are checked before the adapter sees
 * them (`guardImages`, `./images.ts`): type, size, URL, and whether the model reads images.
 */
export function createChatClient(opts: ChatClientOptions): ChatClient {
  return guardImages(adapterFor(opts), {
    maxBytes: opts.imageMaxBytes ?? DEFAULT_IMAGE_MAX_BYTES,
    maxTotalBytes: opts.imageMaxTotalBytes ?? DEFAULT_IMAGE_MAX_TOTAL_BYTES,
  })
}

function adapterFor(opts: ChatClientOptions): ChatClient {
  switch (opts.provider) {
    case 'anthropic':
    case 'anthropic_compatible':
      return createAnthropicChatClient(opts)
    case 'openai':
      return createOpenAiResponsesClient(opts)
    case 'openai_compatible':
      return createOpenAiChatClient(opts)
    case 'workers_ai':
      return createWorkersAiChatClient(opts)
    default:
      throw new AiError('invalid_request', opts.provider, `${opts.provider} has no chat adapter`)
  }
}

export function createEmbeddingsClient(opts: EmbeddingsClientOptions): EmbeddingsClient {
  switch (opts.provider) {
    case 'workers_ai':
      return createWorkersAiEmbeddings(opts)
    case 'openai':
    case 'openai_compatible':
      return createOpenAiEmbeddings(opts)
    default:
      throw new AiError(
        'invalid_request',
        opts.provider,
        `${opts.provider} has no embeddings adapter`
      )
  }
}

// ---- Anthropic -----------------------------------------------------------------------------------

type AnthropicModule = typeof import('@anthropic-ai/sdk')

let anthropicModule: Promise<AnthropicModule> | undefined

/**
 * The SDK, imported on the first Anthropic call in this isolate and kept: it is the largest library
 * the kit has, and a Worker that never calls Anthropic never compiles it. A failed import is
 * forgotten, so the next call tries again.
 */
function loadAnthropic(): Promise<AnthropicModule> {
  anthropicModule ??= import('@anthropic-ai/sdk').catch((err: unknown) => {
    anthropicModule = undefined
    throw err
  })
  return anthropicModule
}

function toAnthropicContent(
  content: string | ContentBlock[],
  provider: AiProvider
): Anthropic.MessageParam['content'] {
  if (typeof content === 'string') return content
  // Reasoning goes back only to the provider that produced it; another adapter's is dropped whole.
  const own = content.filter(b => b.type !== 'reasoning' || b.provider === provider)
  return own.map((block): Anthropic.ContentBlockParam => {
    switch (block.type) {
      case 'reasoning':
        return block.data as Anthropic.ContentBlockParam
      case 'text':
        return { type: 'text', text: block.text }
      case 'image':
        return {
          type: 'image',
          source:
            'url' in block
              ? { type: 'url', url: block.url }
              : { type: 'base64', media_type: block.mediaType, data: block.data },
        }
      case 'tool_use':
        return { type: 'tool_use', id: block.id, name: block.name, input: block.input ?? {} }
      case 'tool_result':
        return {
          type: 'tool_result',
          tool_use_id: block.toolUseId,
          content: block.content,
          ...(block.isError ? { is_error: true } : {}),
        }
      default:
        throw new Error(`Unknown content block: ${JSON.stringify(block)}`)
    }
  })
}

function fromAnthropicContent(
  content: Anthropic.ContentBlock[],
  provider: AiProvider
): ContentBlock[] {
  const out: ContentBlock[] = []
  for (const block of content) {
    if (block.type === 'text') out.push({ type: 'text', text: block.text })
    else if (block.type === 'tool_use')
      out.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input })
    // Thinking rides along opaque and UNMODIFIED (signature included): the API checks it when the
    // turn comes back with its tool results. Server tool blocks are dropped from the transcript.
    else if (block.type === 'thinking' || block.type === 'redacted_thinking')
      out.push({ type: 'reasoning', provider, data: block })
  }
  return out
}

function fromAnthropicUsage(usage: Anthropic.Usage | undefined): TokenUsage {
  const out: TokenUsage = {
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
  }
  if (usage?.cache_read_input_tokens != null) out.cacheReadTokens = usage.cache_read_input_tokens
  if (usage?.cache_creation_input_tokens != null)
    out.cacheWriteTokens = usage.cache_creation_input_tokens
  return out
}

function fromAnthropicStop(reason: Anthropic.Message['stop_reason']): StopReason {
  switch (reason) {
    case 'end_turn':
    case 'tool_use':
    case 'max_tokens':
    case 'stop_sequence':
      return reason
    default:
      return 'unknown'
  }
}

function toAnthropicToolChoice(choice: ChatParams['toolChoice']): Anthropic.ToolChoice | undefined {
  if (!choice) return undefined
  switch (choice.type) {
    case 'auto':
      return { type: 'auto' }
    case 'any':
      return { type: 'any' }
    case 'none':
      return { type: 'none' }
    case 'tool':
      return { type: 'tool', name: choice.name }
  }
}

/** What a client has learned its model refuses (see `createAnthropicChatClient`). */
interface AnthropicQuirks {
  omitThinking: boolean
  noSampling: boolean
  unforced: boolean
}

/** One recovery per kind, plus the reasoning strip — a bound, not a loop. */
const MAX_RECOVERIES = 4

function anthropicBody(
  provider: AiProvider,
  params: ChatParams,
  defaults: RequestDefaults | undefined,
  quirks?: AnthropicQuirks
): Anthropic.MessageCreateParams {
  const parsed = modelTraits(provider, params.model)
  const traits: ModelTraits = {
    ...parsed,
    sampling: parsed.sampling && !quirks?.noSampling,
    forcedToolChoice: parsed.forcedToolChoice && !quirks?.unforced,
  }
  const cache = params.cache ?? true
  const messages: Anthropic.MessageParam[] = params.messages.map(m => ({
    role: m.role,
    content: toAnthropicContent(m.content, provider),
  }))
  // A model that refuses a FORCED tool (Opus/Sonnet 5.5, Fable 5.1) is asked in the prompt instead
  // and left on `auto`; `callStructuredTool` already retries a reply that did not call it.
  const forced = params.toolChoice?.type === 'tool' || params.toolChoice?.type === 'any'
  const instruction =
    forced && !traits.forcedToolChoice ? forcedToolText(params.toolChoice) : undefined
  const system = instruction ? appendSystem(params.system, instruction) : params.system
  const body: Record<string, unknown> = {
    ...anthropicDefaults(provider, params, traits, defaults),
    model: params.model,
    max_tokens: params.maxTokens,
    messages: cache ? withRollingCacheBreakpoints(messages) : messages,
  }
  if (system !== undefined) body.system = cachedSystem(system, cache)
  if (params.tools?.length) {
    body.tools = params.tools.map(t => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema as Anthropic.Tool.InputSchema,
    }))
    const choice = instruction
      ? { type: 'auto' as const }
      : toAnthropicToolChoice(params.toolChoice)
    if (choice) body.tool_choice = choice
  }
  // The Claude API takes no sampling field from 2026-10-21; a compatible vendor's model may.
  const thinking = (body.thinking as { type?: string } | undefined)?.type
  const thinks = traits.thinksAnyway || thinking === 'enabled' || thinking === 'adaptive'
  if (
    provider === 'anthropic_compatible' &&
    params.temperature !== undefined &&
    traits.sampling &&
    !thinks
  ) {
    body.temperature = params.temperature
  }
  // Adaptive thinking spends `max_tokens` too; a cap sized for the answer alone truncates it.
  if (
    traits.thinking === 'adaptive' &&
    thinks &&
    params.maxTokens < ADAPTIVE_THINKING_MIN_MAX_TOKENS
  ) {
    body.max_tokens = ADAPTIVE_THINKING_MIN_MAX_TOKENS
  }
  if (quirks?.omitThinking) {
    body.thinking = undefined
    body.output_config = undefined
  }
  return reconcileThinking(body) as unknown as Anthropic.MessageCreateParams
}

/** Strip every reasoning block — the recovery when the API refuses a replayed one (see below). */
function withoutReasoning(params: ChatParams): ChatParams {
  return {
    ...params,
    messages: params.messages.map(m =>
      typeof m.content === 'string'
        ? m
        : { ...m, content: m.content.filter(b => b.type !== 'reasoning') }
    ),
  }
}

const hasReasoning = (params: ChatParams): boolean =>
  params.messages.some(
    m => typeof m.content !== 'string' && m.content.some(b => b.type === 'reasoning')
  )

function fromAnthropicMessage(message: Anthropic.Message, provider: AiProvider): ChatResult {
  return {
    content: fromAnthropicContent(message.content, provider),
    stopReason: fromAnthropicStop(message.stop_reason),
    usage: fromAnthropicUsage(message.usage),
    model: message.model,
  }
}

function createAnthropicChatClient(opts: ChatClientOptions): ChatClient {
  const provider = opts.provider
  if (!opts.apiKey) throw new AiError('auth', provider, 'An API key is required')
  if (provider === 'anthropic_compatible' && !opts.baseUrl) {
    throw new AiError(
      'invalid_request',
      provider,
      'A base URL is required for an Anthropic-compatible provider'
    )
  }
  // Built on the first call (the SDK loads then); the class's `APIError` is kept with it for `recover`.
  let built: Promise<{ sdk: Anthropic; APIError: typeof Anthropic.APIError }> | undefined
  const client = () => {
    built ??= loadAnthropic().then(
      ({ default: Sdk }) => ({
        sdk: new Sdk({
          apiKey: opts.apiKey,
          baseURL: opts.baseUrl || undefined,
          fetch: opts.fetch,
          maxRetries: 2,
        }),
        APIError: Sdk.APIError,
      }),
      (err: unknown) => {
        built = undefined
        throw err
      }
    )
    return built
  }

  // Each refusal the traits could misjudge is recovered ONCE and remembered for the rest of this
  // client (one resolve, i.e. one turn or run step), so only its first call pays for finding out:
  // - `omitThinking`: the model refuses the `thinking` we sent. The adapter sends `disabled` by default
  //   because some vendors' models (Fireworks' GLM/Kimi) reason — and bill for it — unless told
  //   not to, but Fireworks maps it to reasoning effort `none`, which gpt-oss answers with a 400; and
  //   a Claude id `anthropicModelTraits` misreads can refuse `disabled` / `between_tools` / a budget.
  // - `noSampling` / `unforced`: a non-default `temperature`, or a forced `tool_choice`, refused.
  // - reasoning blocks the API will not take back (a changed prefix invalidates their signatures)
  //   are stripped for that one call — never remembered, the next turn's blocks are fresh.
  const quirks: AnthropicQuirks = { omitThinking: false, noSampling: false, unforced: false }
  const bodyFor = (params: ChatParams): Anthropic.MessageCreateParams =>
    anthropicBody(provider, params, opts.defaults, quirks)
  /** The recovery a 400 calls for, applied; null when there is none left to try. */
  const recover = (
    err: unknown,
    params: ChatParams,
    APIError: typeof Anthropic.APIError | undefined
  ): ChatParams | null => {
    if (!APIError || !(err instanceof APIError) || err.status !== 400) return null
    const message = err.message
    if (hasReasoning(params) && /signature|cannot be modified|redacted_thinking/i.test(message)) {
      return withoutReasoning(params)
    }
    if (!quirks.omitThinking && /reasoning effort|thinking|effort|output_config/i.test(message)) {
      quirks.omitThinking = true
      return params
    }
    if (
      !quirks.noSampling &&
      params.temperature !== undefined &&
      /temperature|top_p|top_k/i.test(message)
    ) {
      quirks.noSampling = true
      return params
    }
    if (!quirks.unforced && /tool_choice/i.test(message)) {
      quirks.unforced = true
      return params
    }
    return null
  }

  /** One streamed request, raw SDK errors and all — `stream` decides whether to retry. */
  async function* streamOnce(params: ChatParams, sdk: Anthropic): AsyncIterable<ChatDelta> {
    const stream = sdk.messages.stream(bodyFor(params), { signal: params.signal })
    const pendingTools = new Map<number, { id: string; name: string; json: string }>()
    for await (const event of stream) {
      if (event.type === 'message_start') {
        // What the call was sent is known, and billed, before a word of the answer.
        yield { type: 'usage', usage: fromAnthropicUsage(event.message.usage) }
      } else if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
        pendingTools.set(event.index, {
          id: event.content_block.id,
          name: event.content_block.name,
          json: '',
        })
      } else if (event.type === 'content_block_delta') {
        if (event.delta.type === 'text_delta') yield { type: 'text', text: event.delta.text }
        else if (event.delta.type === 'input_json_delta') {
          const pending = pendingTools.get(event.index)
          if (pending) pending.json += event.delta.partial_json
        }
      } else if (event.type === 'content_block_stop') {
        const pending = pendingTools.get(event.index)
        if (pending) {
          pendingTools.delete(event.index)
          yield {
            type: 'tool_use',
            id: pending.id,
            name: pending.name,
            input: safeJson(pending.json),
          }
        }
      }
    }
    const result = fromAnthropicMessage(await stream.finalMessage(), provider)
    yield { type: 'usage', usage: result.usage }
    yield { type: 'end', result }
  }

  return {
    provider,
    async complete(params) {
      let current = params
      let loaded: Awaited<ReturnType<typeof client>> | undefined
      for (let attempt = 0; ; attempt++) {
        try {
          loaded = await client()
          const body = bodyFor(current)
          // Above this the SDK refuses a non-streamed call ("Streaming is required for operations
          // that may take longer than 10 minutes"): a large reasoning budget raises `max_tokens`
          // past it, so such a call streams and returns the final message, as Anthropic advises.
          const message =
            body.max_tokens > NON_STREAMING_MAX_TOKENS
              ? await loaded.sdk.messages.stream(body, { signal: params.signal }).finalMessage()
              : await loaded.sdk.messages.create(
                  { ...body, stream: false },
                  { signal: params.signal }
                )
          return fromAnthropicMessage(message, provider)
        } catch (err) {
          const next = attempt < MAX_RECOVERIES ? recover(err, current, loaded?.APIError) : null
          if (!next) throw normalizeAiError(err, provider)
          current = next
        }
      }
    },
    async *stream(params) {
      let current = params
      let loaded: Awaited<ReturnType<typeof client>> | undefined
      for (let attempt = 0; ; attempt++) {
        let yielded = false
        try {
          loaded = await client()
          for await (const delta of streamOnce(current, loaded.sdk)) {
            yielded = true
            yield delta
          }
          return
        } catch (err) {
          // A refusal arrives before the first event, so a retry can never duplicate output.
          const next =
            !yielded && attempt < MAX_RECOVERIES ? recover(err, current, loaded?.APIError) : null
          if (!next) throw normalizeAiError(err, provider)
          current = next
        }
      }
    },

    async countTokens(params) {
      try {
        const body = anthropicBody(provider, { ...params, maxTokens: 1 }, undefined)
        const { sdk } = await client()
        const { input_tokens } = await sdk.messages.countTokens({
          model: body.model,
          messages: body.messages,
          ...(body.system ? { system: body.system } : {}),
          ...(body.tools
            ? { tools: body.tools as Anthropic.MessageCountTokensParams['tools'] }
            : {}),
        })
        return input_tokens
      } catch (err) {
        throw normalizeAiError(err, provider)
      }
    },
  }
}

function safeJson(text: string): unknown {
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { _raw: text }
  }
}

// ---- OpenAI-compatible chat ------------------------------------------------------------------------

interface OpenAiToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
  /**
   * Vendor data on a tool call that must come back with it. Gemini 3+ puts its thought signature
   * here (`{ google: { thought_signature } }`) and answers 400 on the next turn without it.
   */
  extra_content?: unknown
}

/**
 * A tool call's `extra_content`, carried as an opaque `reasoning` block beside its `tool_use` so
 * the transcript's block types stay the same; `toOpenAiMessages` puts it back on the call.
 */
interface ToolCallExtra {
  toolCallId: string
  extraContent: unknown
}

function toolCallExtraBlock(
  provider: AiProvider,
  toolCallId: string,
  extra: unknown
): ContentBlock {
  const data: ToolCallExtra = { toolCallId, extraContent: extra }
  return { type: 'reasoning', provider, data }
}

function isToolCallExtra(data: unknown): data is ToolCallExtra {
  return (
    typeof data === 'object' &&
    data !== null &&
    typeof (data as ToolCallExtra).toolCallId === 'string' &&
    'extraContent' in data
  )
}

/** A Chat Completions content part: what a user turn with an image becomes. */
type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null | OpenAiContentPart[]
  tool_calls?: OpenAiToolCall[]
  tool_call_id?: string
}

interface OpenAiUsage {
  prompt_tokens?: number
  completion_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number }
}

/** A message as the provider answers it: text content only. */
type OpenAiAnswer = Omit<OpenAiMessage, 'content'> & { content: string | null }

interface OpenAiChoice {
  index: number
  finish_reason: string | null
  message?: OpenAiAnswer
  delta?: Partial<OpenAiAnswer> & {
    tool_calls?: Array<
      Partial<OpenAiToolCall> & { index: number; function?: Partial<OpenAiToolCall['function']> }
    >
  }
}

interface OpenAiCompletion {
  model?: string
  choices: OpenAiChoice[]
  usage?: OpenAiUsage
}

function systemText(system: ChatParams['system']): string | undefined {
  if (system === undefined) return undefined
  if (typeof system === 'string') return system
  return system.volatile?.trim() ? `${system.stable}\n\n${system.volatile}` : system.stable
}

/**
 * Our block-shaped transcript → OpenAI's flat message list (tool results become `role: tool` turns).
 * `carryFor` names the provider whose tool-call `extra_content` goes back on the wire; any other
 * provider's opaque blocks are dropped.
 */
function toOpenAiMessages(params: ChatParams, carryFor?: AiProvider): OpenAiMessage[] {
  const out: OpenAiMessage[] = []
  const system = systemText(params.system)
  if (system) out.push({ role: 'system', content: system })
  for (const m of params.messages) {
    if (typeof m.content === 'string') {
      out.push({ role: m.role, content: m.content })
      continue
    }
    if (m.role === 'assistant') {
      const text = m.content
        .filter(b => b.type === 'text')
        .map(b => (b as { text: string }).text)
        .join('')
      const extras = new Map<string, unknown>()
      for (const b of m.content)
        if (
          b.type === 'reasoning' &&
          carryFor &&
          b.provider === carryFor &&
          isToolCallExtra(b.data)
        )
          extras.set(b.data.toolCallId, b.data.extraContent)
      const calls = m.content
        .filter((b): b is Extract<ContentBlock, { type: 'tool_use' }> => b.type === 'tool_use')
        .map<OpenAiToolCall>(b => ({
          id: b.id,
          type: 'function',
          function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
          ...(extras.has(b.id) ? { extra_content: extras.get(b.id) } : {}),
        }))
      out.push({
        role: 'assistant',
        // Null is correct OpenAI for a pure tool-call turn; the Workers AI adapter coerces it.
        content: text || null,
        ...(calls.length ? { tool_calls: calls } : {}),
      })
      continue
    }
    const texts: string[] = []
    // A turn with an image is content parts, in order; one without stays the joined text it was.
    const parts: OpenAiContentPart[] = []
    for (const block of m.content) {
      if (block.type === 'text') {
        texts.push(block.text)
        parts.push({ type: 'text', text: block.text })
      } else if (block.type === 'image') {
        parts.push({ type: 'image_url', image_url: { url: imageUrlOf(block) } })
      } else if (block.type === 'tool_result')
        out.push({ role: 'tool', tool_call_id: block.toolUseId, content: block.content })
    }
    if (parts.length > texts.length) out.push({ role: 'user', content: parts })
    else if (texts.length) out.push({ role: 'user', content: texts.join('\n') })
  }
  return out
}

/**
 * What `privacy: 'strict'` adds to a Chat Completions body, from the base URL's HOST (never a
 * look-alike path) — only fields that vendor documents, because an unknown field is a 400 on some:
 *
 * - OpenRouter (`openrouter.ai`): `provider: { data_collection: 'deny', zdr: true,
 *   allow_fallbacks: false }` — route only to endpoints that keep no data (Zero Data Retention)
 *   and do not collect it, and never fall back to another provider.
 * - OpenAI (`api.openai.com`): `store: false` — the completion is not stored for later retrieval.
 *   Retention beyond that (abuse monitoring) is the account's agreement with OpenAI.
 * - Any other host: nothing. The kit cannot know the vendor's flag; strict still keeps the call's
 *   content out of the traces and refuses Workers AI, and the vendor's terms are the guarantee.
 */
export function strictPrivacyFields(baseUrl: string): Record<string, unknown> {
  let host = ''
  try {
    host = new URL(baseUrl).hostname.toLowerCase()
  } catch {
    host = ''
  }
  if (host === 'openrouter.ai' || host.endsWith('.openrouter.ai')) {
    return { provider: { data_collection: 'deny', zdr: true, allow_fallbacks: false } }
  }
  if (host === 'api.openai.com') return { store: false }
  return {}
}

function openAiBody(
  params: ChatParams,
  stream: boolean,
  baseUrl: string,
  provider: AiProvider,
  defaults?: RequestDefaults
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: params.model,
    messages: toOpenAiMessages(params, provider),
    max_tokens: params.maxTokens,
    stream,
    ...(params.privacy === 'strict' && strictPrivacyFields(baseUrl)),
  }
  if (stream) body.stream_options = { include_usage: true }
  if (params.temperature !== undefined) body.temperature = params.temperature
  const effort = reasoningEffort(provider, params, defaults)
  if (effort) body.reasoning_effort = effort
  if (params.tools?.length) {
    body.tools = params.tools.map(t => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.inputSchema },
    }))
    const choice = params.toolChoice
    if (choice?.type === 'tool')
      body.tool_choice = { type: 'function', function: { name: choice.name } }
    else if (choice?.type === 'any') body.tool_choice = 'required'
    else if (choice?.type === 'none') body.tool_choice = 'none'
    else if (choice) body.tool_choice = 'auto'
  }
  return body
}

/**
 * `TokenUsage.inputTokens` means UNCACHED input everywhere: that is what Anthropic reports
 * (`input_tokens` excludes both cache counters) and what `estimateCostMicrocents` prices at the
 * input rate. OpenAI counts the other way — `prompt_tokens` INCLUDES
 * `prompt_tokens_details.cached_tokens` — so the cached half is subtracted here, or it is billed
 * twice, at the full rate and again at the cache rate. Normalising in the adapter keeps the one
 * meaning in one place, rather than a per-provider branch inside pricing where nobody reading a
 * cost would think to look.
 */
function fromOpenAiUsage(usage: OpenAiUsage | undefined): TokenUsage {
  const prompt = usage?.prompt_tokens ?? 0
  const cached = usage?.prompt_tokens_details?.cached_tokens
  const out: TokenUsage = {
    inputTokens: typeof cached === 'number' ? Math.max(prompt - cached, 0) : prompt,
    outputTokens: usage?.completion_tokens ?? 0,
  }
  if (typeof cached === 'number') out.cacheReadTokens = cached
  return out
}

function fromOpenAiFinish(reason: string | null | undefined, hadTools: boolean): StopReason {
  if (reason === 'tool_calls' || (reason === 'stop' && hadTools)) return 'tool_use'
  if (reason === 'stop') return 'end_turn'
  if (reason === 'length') return 'max_tokens'
  return reason ? 'unknown' : 'end_turn'
}

function parseArguments(args: string): unknown {
  return safeJson(args)
}

class OpenAiHttpError extends Error {
  constructor(
    public readonly status: number,
    body: string
  ) {
    super(`${status} ${body}`)
    this.name = 'OpenAiHttpError'
  }
}

async function postJson(
  fetchImpl: FetchLike,
  url: string,
  apiKey: string,
  body: unknown,
  signal?: AbortSignal
): Promise<Response> {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok)
    throw new OpenAiHttpError(res.status, (await res.text().catch(() => '')).slice(0, 500))
  return res
}

/** Yield the `data:` payloads of an SSE body, stopping at `[DONE]`. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let boundary = buffer.indexOf('\n\n')
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const data = frame
          .split('\n')
          .filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).trimStart())
          .join('\n')
        if (data === '[DONE]') return
        if (data) yield data
        boundary = buffer.indexOf('\n\n')
      }
    }
    const tail = buffer.trim()
    if (tail.startsWith('data:')) {
      const data = tail.slice(5).trim()
      if (data && data !== '[DONE]') yield data
    }
  } finally {
    reader.releaseLock()
  }
}

function createOpenAiChatClient(opts: ChatClientOptions): ChatClient {
  const provider = opts.provider
  if (!opts.apiKey) throw new AiError('auth', provider, 'An API key is required')
  const base = (opts.baseUrl || DEFAULT_BASE_URLS[provider] || '').replace(/\/+$/, '')
  if (!base)
    throw new AiError(
      'invalid_request',
      provider,
      'A base URL is required for an OpenAI-compatible provider'
    )
  const apiKey = opts.apiKey
  const fetchImpl = opts.fetch ?? fetch
  const url = `${base}/chat/completions`

  return {
    provider,
    async complete(params) {
      try {
        let res: Response
        try {
          res = await postJson(
            fetchImpl,
            url,
            apiKey,
            openAiBody(params, false, base, provider, opts.defaults),
            params.signal
          )
        } catch (err) {
          // Reasoning models (o-series, gpt-5) only accept the default temperature and answer 400
          // "Unsupported value: 'temperature'". Determinism is a preference, not a requirement:
          // retry once without it.
          if (
            params.temperature === undefined ||
            !(err instanceof OpenAiHttpError) ||
            err.status !== 400 ||
            !/temperature/i.test(err.message)
          )
            throw err
          res = await postJson(
            fetchImpl,
            url,
            apiKey,
            openAiBody({ ...params, temperature: undefined }, false, base, provider, opts.defaults),
            params.signal
          )
        }
        const json = (await res.json()) as OpenAiCompletion
        const choice = json.choices?.[0]
        const content: ContentBlock[] = []
        if (choice?.message?.content) content.push({ type: 'text', text: choice.message.content })
        for (const call of choice?.message?.tool_calls ?? []) {
          if (call.extra_content !== undefined)
            content.push(toolCallExtraBlock(provider, call.id, call.extra_content))
          content.push({
            type: 'tool_use',
            id: call.id,
            name: call.function.name,
            input: parseArguments(call.function.arguments),
          })
        }
        return {
          content,
          stopReason: fromOpenAiFinish(
            choice?.finish_reason,
            Boolean(choice?.message?.tool_calls?.length)
          ),
          usage: fromOpenAiUsage(json.usage),
          model: json.model ?? params.model,
        }
      } catch (err) {
        throw normalizeAiError(err, provider)
      }
    },
    async *stream(params) {
      try {
        const res = await postJson(
          fetchImpl,
          url,
          apiKey,
          openAiBody(params, true, base, provider, opts.defaults),
          params.signal
        )
        if (!res.body) throw new AiError('unavailable', provider, 'Empty response body')
        let text = ''
        let model = params.model
        let usage: TokenUsage = { inputTokens: 0, outputTokens: 0 }
        let finish: string | null = null
        const calls = new Map<number, { id: string; name: string; args: string; extra?: unknown }>()
        for await (const data of sseData(res.body)) {
          const chunk = safeJson(data) as OpenAiCompletion & { error?: { message?: string } }
          if (chunk.error)
            throw new AiError('unknown', provider, chunk.error.message ?? 'Provider error')
          if (chunk.model) model = chunk.model
          if (chunk.usage) usage = fromOpenAiUsage(chunk.usage)
          const choice = chunk.choices?.[0]
          if (!choice) continue
          if (choice.finish_reason) finish = choice.finish_reason
          const delta = choice.delta
          if (delta?.content) {
            text += delta.content
            yield { type: 'text', text: delta.content }
          }
          for (const tc of delta?.tool_calls ?? []) {
            const entry = calls.get(tc.index) ?? { id: '', name: '', args: '' }
            if (tc.id) entry.id = tc.id
            if (tc.function?.name) entry.name = tc.function.name
            if (tc.function?.arguments) entry.args += tc.function.arguments
            if (tc.extra_content !== undefined) entry.extra = tc.extra_content
            calls.set(tc.index, entry)
          }
        }
        const content: ContentBlock[] = []
        if (text) content.push({ type: 'text', text })
        for (const call of [...calls.entries()].sort(([a], [b]) => a - b).map(([, c]) => c)) {
          const id = call.id || crypto.randomUUID()
          if (call.extra !== undefined) content.push(toolCallExtraBlock(provider, id, call.extra))
          const block: ContentBlock = {
            type: 'tool_use',
            id,
            name: call.name,
            input: parseArguments(call.args),
          }
          content.push(block)
          yield block
        }
        const result: ChatResult = {
          content,
          stopReason: fromOpenAiFinish(finish, calls.size > 0),
          usage,
          model,
        }
        yield { type: 'usage', usage }
        yield { type: 'end', result }
      } catch (err) {
        throw normalizeAiError(err, provider)
      }
    },
  }
}

// ---- OpenAI Responses (first-party `openai`) -----------------------------------------------------

/**
 * OpenAI's own endpoint speaks the Responses API, not Chat Completions: Chat Completions cannot call
 * tools on `gpt-6-astra` / `gpt-6.1-sol` at all, and on Luna/Sol only with reasoning switched off,
 * which is every tool loop the app runs. `store: false` keeps nothing on OpenAI's side; the
 * reasoning items come back with `encrypted_content` and ride the transcript as opaque
 * `reasoning` blocks, sent back in their original order with the tool results that follow — "all
 * items between the last user message and your function call output … untouched".
 * `openai_compatible` stays on Chat Completions, which is what vLLM, Ollama and proxies speak.
 */
type ResponsesItem = Record<string, unknown>

interface ResponsesUsage {
  input_tokens?: number
  input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number }
  output_tokens?: number
}

interface ResponsesResult {
  model?: string
  status?: string
  incomplete_details?: { reason?: string } | null
  error?: { message?: string } | null
  output?: ResponsesItem[]
  usage?: ResponsesUsage
}

/** Our block-shaped transcript → Responses input items, assistant blocks kept in order. */
export function toResponsesInput(params: ChatParams): ResponsesItem[] {
  const out: ResponsesItem[] = []
  for (const m of params.messages) {
    if (typeof m.content === 'string') {
      out.push({ role: m.role, content: m.content })
      continue
    }
    if (m.role === 'assistant') {
      let text = ''
      const flush = () => {
        if (text) out.push({ role: 'assistant', content: text })
        text = ''
      }
      for (const block of m.content) {
        if (block.type === 'text') text += block.text
        else if (block.type === 'reasoning') {
          if (block.provider !== 'openai') continue
          flush()
          out.push(block.data as ResponsesItem)
        } else if (block.type === 'tool_use') {
          flush()
          out.push({
            type: 'function_call',
            call_id: block.id,
            name: block.name,
            arguments: JSON.stringify(block.input ?? {}),
          })
        }
      }
      flush()
      continue
    }
    const texts: string[] = []
    const parts: ResponsesItem[] = []
    for (const block of m.content) {
      if (block.type === 'text') {
        texts.push(block.text)
        parts.push({ type: 'input_text', text: block.text })
      } else if (block.type === 'image') {
        parts.push({ type: 'input_image', image_url: imageUrlOf(block), detail: 'auto' })
      } else if (block.type === 'tool_result')
        out.push({ type: 'function_call_output', call_id: block.toolUseId, output: block.content })
    }
    if (parts.length > texts.length) out.push({ role: 'user', content: parts })
    else if (texts.length) out.push({ role: 'user', content: texts.join('\n') })
  }
  return out
}

/** The smallest `max_output_tokens` the Responses API accepts. */
const RESPONSES_MIN_OUTPUT_TOKENS = 16

/** What a Responses client has learned its model refuses (see `createOpenAiResponsesClient`). */
interface ResponsesQuirks {
  effortLow: boolean
  noSampling: boolean
}

export function responsesBody(
  params: ChatParams,
  defaults: RequestDefaults | undefined,
  stream: boolean,
  quirks?: ResponsesQuirks
): Record<string, unknown> {
  const traits = openAiModelTraits(params.model)
  const body: Record<string, unknown> = {
    model: params.model,
    input: toResponsesInput(params),
    // The Responses API refuses a cap below its floor ("Expected a value >= 16"); a call that asks
    // for less (the connection test's 10) gets the floor, and output is billed as produced.
    max_output_tokens: Math.max(params.maxTokens, RESPONSES_MIN_OUTPUT_TOKENS),
    stream,
    store: false,
  }
  const instructions = systemText(params.system)
  if (instructions) body.instructions = instructions
  // Off = `none` where the model takes it; a model that cannot stop gets no effort, so OpenAI's
  // recommended default applies. On = the level's effort, or the model's own default for a config
  // saved before levels.
  let effort: string | undefined
  if (traits.thinking === 'effort') {
    const reasoning = reasoningFor(params, defaults)
    if (!reasoning.on && !traits.thinksAnyway)
      effort = quirks?.effortLow ? 'low' : openAiLowestEffort(params.model)
    else if (reasoning.level)
      effort = reasoningValue(reasoningControl('openai', params.model), reasoning.level) as string
    if (effort) body.reasoning = { effort }
  }
  const reasons = traits.thinking === 'effort' && effort !== 'none'
  // GPT-6: "When reasoning effort is not `none`, remove `temperature`".
  if (params.temperature !== undefined && !quirks?.noSampling && (traits.sampling || !reasons)) {
    body.temperature = params.temperature
  }
  if (reasons && params.maxTokens < ADAPTIVE_THINKING_MIN_MAX_TOKENS) {
    body.max_output_tokens = ADAPTIVE_THINKING_MIN_MAX_TOKENS
  }
  if (params.tools?.length) {
    body.tools = params.tools.map(t => ({
      type: 'function',
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
      // Strict mode needs every property `required` + `additionalProperties: false`, which a zod
      // schema with optional fields does not render to; `callStructuredTool` validates anyway.
      strict: false,
    }))
    const choice = params.toolChoice
    if (choice?.type === 'tool') body.tool_choice = { type: 'function', name: choice.name }
    else if (choice?.type === 'any') body.tool_choice = 'required'
    else if (choice?.type === 'none') body.tool_choice = 'none'
    else if (choice) body.tool_choice = 'auto'
  }
  return body
}

/**
 * `input_tokens` INCLUDES the cached and the cache-written tokens (OpenAI's caching guide:
 * ordinary = input − cached − cache_write); `TokenUsage` counters are disjoint, as everywhere.
 */
export function fromResponsesUsage(usage: ResponsesUsage | undefined): TokenUsage {
  const input = usage?.input_tokens ?? 0
  const cached = usage?.input_tokens_details?.cached_tokens
  const written = usage?.input_tokens_details?.cache_write_tokens
  const out: TokenUsage = {
    inputTokens: Math.max(input - (cached ?? 0) - (written ?? 0), 0),
    outputTokens: usage?.output_tokens ?? 0,
  }
  if (typeof cached === 'number') out.cacheReadTokens = cached
  if (typeof written === 'number' && written > 0) out.cacheWriteTokens = written
  return out
}

function fromResponsesItems(items: ResponsesItem[]): ContentBlock[] {
  const content: ContentBlock[] = []
  for (const item of items) {
    if (item.type === 'message') {
      const parts = (item.content as Array<{ type?: string; text?: string }> | undefined) ?? []
      const text = parts
        .filter(p => p.type === 'output_text')
        .map(p => p.text ?? '')
        .join('')
      if (text) content.push({ type: 'text', text })
    } else if (item.type === 'function_call') {
      content.push({
        type: 'tool_use',
        id: String(item.call_id ?? item.id ?? crypto.randomUUID()),
        name: String(item.name ?? ''),
        input: parseArguments(String(item.arguments ?? '')),
      })
    } else if (item.type === 'reasoning') {
      content.push({ type: 'reasoning', provider: 'openai', data: item })
    }
  }
  return content
}

function fromResponsesResult(
  json: ResponsesResult,
  items: ResponsesItem[],
  model: string
): ChatResult {
  const content = fromResponsesItems(items)
  const calls = content.some(b => b.type === 'tool_use')
  const stopReason: StopReason =
    json.status === 'incomplete'
      ? json.incomplete_details?.reason === 'max_output_tokens'
        ? 'max_tokens'
        : 'unknown'
      : calls
        ? 'tool_use'
        : json.status === 'completed' || json.status === undefined
          ? 'end_turn'
          : 'unknown'
  return { content, stopReason, usage: fromResponsesUsage(json.usage), model: json.model ?? model }
}

function createOpenAiResponsesClient(opts: ChatClientOptions): ChatClient {
  const provider = opts.provider
  if (!opts.apiKey) throw new AiError('auth', provider, 'An API key is required')
  const base = (opts.baseUrl || DEFAULT_BASE_URLS[provider] || '').replace(/\/+$/, '')
  const apiKey = opts.apiKey
  const fetchImpl = opts.fetch ?? fetch
  const url = `${base}/responses`

  // Recovered ONCE and remembered for this client, like the Anthropic adapter: a model that
  // refuses the lowest effort we sent (`none` on a model this file does not know), or `temperature`.
  const quirks: ResponsesQuirks = { effortLow: false, noSampling: false }
  const recover = (err: unknown, params: ChatParams): boolean => {
    if (!(err instanceof OpenAiHttpError) || err.status !== 400) return false
    if (!quirks.effortLow && /effort|reasoning/i.test(err.message)) {
      quirks.effortLow = true
      return true
    }
    if (
      !quirks.noSampling &&
      params.temperature !== undefined &&
      /temperature/i.test(err.message)
    ) {
      quirks.noSampling = true
      return true
    }
    return false
  }
  const post = async (params: ChatParams, stream: boolean): Promise<Response> => {
    for (let attempt = 0; ; attempt++) {
      try {
        const body = responsesBody(params, opts.defaults, stream, quirks)
        return await postJson(fetchImpl, url, apiKey, body, params.signal)
      } catch (err) {
        if (attempt >= 2 || !recover(err, params)) throw err
      }
    }
  }

  return {
    provider,
    async complete(params) {
      try {
        const res = await post(params, false)
        const json = (await res.json()) as ResponsesResult
        if (json.status === 'failed')
          throw new AiError('unknown', provider, json.error?.message ?? 'Provider error')
        return fromResponsesResult(json, json.output ?? [], params.model)
      } catch (err) {
        throw normalizeAiError(err, provider)
      }
    },
    async *stream(params) {
      try {
        const res = await post(params, true)
        if (!res.body) throw new AiError('unavailable', provider, 'Empty response body')
        // Items are taken from `output_item.done` — `encrypted_content` on `.added` may be partial.
        const items = new Map<number, ResponsesItem>()
        let final: ResponsesResult | undefined
        for await (const data of sseData(res.body)) {
          const event = safeJson(data) as {
            type?: string
            delta?: string
            output_index?: number
            item?: ResponsesItem
            response?: ResponsesResult
            message?: string
          }
          if (event.type === 'response.output_text.delta' && event.delta) {
            yield { type: 'text', text: event.delta }
          } else if (event.type === 'response.output_item.done' && event.item) {
            items.set(event.output_index ?? items.size, event.item)
            const [block] = fromResponsesItems([event.item])
            if (block?.type === 'tool_use') yield block
          } else if (event.type === 'response.completed' || event.type === 'response.incomplete') {
            final = event.response
          } else if (event.type === 'response.failed') {
            throw new AiError(
              'unknown',
              provider,
              event.response?.error?.message ?? 'Provider error'
            )
          } else if (event.type === 'error') {
            throw new AiError('unknown', provider, event.message ?? 'Provider error')
          }
        }
        const ordered = [...items.entries()].sort(([a], [b]) => a - b).map(([, item]) => item)
        const result = fromResponsesResult(
          final ?? {},
          ordered.length ? ordered : (final?.output ?? []),
          params.model
        )
        yield { type: 'usage', usage: result.usage }
        yield { type: 'end', result }
      } catch (err) {
        throw normalizeAiError(err, provider)
      }
    },
  }
}

// ---- Workers AI chat -----------------------------------------------------------------------------

/** A tool call as Workers AI models emit it — legacy `{ name, arguments }` or OpenAI-shaped. */
interface WorkersAiToolCall {
  id?: string
  name?: string
  arguments?: unknown
  type?: string
  function?: { name?: string | null; arguments?: unknown }
  /** Present on STREAMED deltas: which call a fragment belongs to (`ToolCallAssembler`). */
  index?: number
}

/**
 * Workers AI answers in TWO shapes and the model decides which. The older models
 * (`llama-3.3-70b-instruct-fp8-fast`) return `{ response, tool_calls }`; the newer ones — which are
 * also the ones that accept `tool_choice` — return the OpenAI chat-completions envelope,
 * `{ choices: [{ message | delta, finish_reason }] }`. Reading only the first shape is why a newer
 * model appears to answer with nothing at all.
 */
interface WorkersAiChoice {
  message?: { content?: string | null; tool_calls?: WorkersAiToolCall[] }
  delta?: { content?: string | null; tool_calls?: WorkersAiToolCall[] }
  finish_reason?: string | null
}

interface WorkersAiTextOutput {
  response?: string
  tool_calls?: WorkersAiToolCall[]
  usage?: OpenAiUsage
  choices?: WorkersAiChoice[]
}

/** Text, tool calls and finish reason from either shape — `message` when finished, `delta` mid-stream. */
function readWorkersAiPart(chunk: WorkersAiTextOutput): {
  text: string
  calls: WorkersAiToolCall[]
  finishReason?: string | null
} {
  const choice = chunk.choices?.[0]
  const part = choice?.message ?? choice?.delta
  const text = typeof chunk.response === 'string' ? chunk.response : (part?.content ?? '')
  return {
    text: text ?? '',
    calls: chunk.tool_calls ?? part?.tool_calls ?? [],
    finishReason: choice?.finish_reason,
  }
}

function workersAiStopReason(hasTools: boolean, finishReason?: string | null): StopReason {
  if (hasTools) return 'tool_use'
  if (finishReason === 'length') return 'max_tokens'
  return 'end_turn'
}

/**
 * Whether `stream()` may send tools to this model instead of replaying a non-streamed call.
 *
 * **No Workers AI model documents its stream shape** — every schema declares the SSE branch as
 * opaque `format: binary` — so this cannot be read off the catalog. It is the same list again
 * because every model on it was measured: driven through a real two-turn tool loop (call, tool
 * result, answer), each streams the tool call and then streams its answer as text. Re-measure when
 * adding one.
 *
 * A model OFF the list is an older one a stored config still names. Those replay a single
 * non-streamed call, which is what keeps them usable: `llama-3.3-70b-instruct-fp8-fast` asked a
 * knowledge question with tools streaming loops the same search to the turn cap and emits no text.
 */
export const workersAiStreamsTools = (model: string): boolean => workersAiSupportsToolChoice(model)

/**
 * Whether a forced tool can be SENT to this model as `tool_choice`, making it a real constraint
 * rather than a sentence in the prompt the model may ignore.
 *
 * The catalog is `WORKERS_AI_TOOL_CHOICE_MODELS` in `providers.ts`; the settings picker offers a
 * subset of it, so a model somebody can choose is a model a forced tool can really constrain. Those schemas declare OpenAI's
 * shape exactly (`'none' | 'auto' | 'required'`, or `{ type: 'function', function: { name } }`),
 * which is what `workersAiChatInputs` sends.
 *
 * Anything off it — an older model a stored config names — falls back to `forcedToolInstruction`
 * plus `recoverForcedToolCall`, which asks in the prompt and unwraps whatever prose JSON comes
 * back. That path can fail on a model that answers in plain prose.
 */
const TOOL_CHOICE_MODELS: ReadonlySet<string> = new Set(
  WORKERS_AI_TOOL_CHOICE_MODELS.map(model => model.toLowerCase())
)

export const workersAiSupportsToolChoice = (model: string): boolean =>
  TOOL_CHOICE_MODELS.has(model.trim().toLowerCase())

/** `tool_choice` in the OpenAI shape Workers AI declares, for a model that accepts it. */
function workersAiToolChoice(params: ChatParams): unknown | undefined {
  const choice = params.toolChoice
  if (!choice || !workersAiSupportsToolChoice(params.model)) return undefined
  if (choice.type === 'tool') return { type: 'function', function: { name: choice.name } }
  if (choice.type === 'any') return 'required'
  return undefined
}

/**
 * A forced tool as an INSTRUCTION, for models without `tool_choice` (see
 * {@link workersAiSupportsToolChoice}). Undefined when the model takes `tool_choice`, so the
 * constraint is never sent twice — once as a rule and once as a plea.
 */
export function forcedToolInstruction(params: ChatParams): string | undefined {
  if (!params.tools?.length) return undefined
  if (workersAiSupportsToolChoice(params.model)) return undefined
  return forcedToolText(params.toolChoice)
}

/** A forcing `tool_choice` as a sentence, for a model that cannot be forced on the wire. */
export function forcedToolText(choice: ChatParams['toolChoice']): string | undefined {
  if (choice?.type === 'tool')
    return `You must answer by calling the "${choice.name}" tool with its required arguments. Do not reply in plain text.`
  if (choice?.type === 'any')
    return 'You must answer by calling one of the available tools. Do not reply in plain text.'
  return undefined
}

function appendSystem(system: ChatParams['system'], extra: string): ChatParams['system'] {
  if (system === undefined) return extra
  if (typeof system === 'string') return `${system}\n\n${extra}`
  return {
    stable: system.stable,
    volatile: system.volatile?.trim() ? `${system.volatile}\n\n${extra}` : extra,
  }
}

/**
 * Flatten an OpenAI-shaped transcript to the LOWEST common Workers AI schema: every message is
 * `{ role: 'system' | 'user' | 'assistant', content: <non-empty string> }` — no `tool_calls`, no
 * `role: 'tool'`, no null content. Model schemas differ per model on Workers AI (some accept the
 * OpenAI tool extras, some declare `content` as a plain string and reject the request with
 * `5006 … oneOf at '/' not met`), and a rejected transcript kills a run mid-loop. The tool call and
 * its result survive as text, which the model can still read and act on.
 */
export function flattenWorkersAiMessages(messages: OpenAiMessage[]): OpenAiMessage[] {
  const out: OpenAiMessage[] = []
  for (const message of messages) {
    const text = typeof message.content === 'string' ? message.content : ''
    if (message.role === 'tool') {
      out.push({ role: 'user', content: `Tool result:\n${text || '(empty)'}` })
      continue
    }
    const calls = (message.tool_calls ?? [])
      .map(c => `${c.function.name}(${c.function.arguments})`)
      .join('\n')
    const content = [text, calls && `Called: ${calls}`].filter(Boolean).join('\n\n')
    out.push({ role: message.role, content: content || '(no content)' })
  }
  return out
}

/** A payload the model's schema refused — retrying the same shape cannot help, flattening can. */
export function isWorkersAiSchemaError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /5006|oneOf at |Type mismatch of /.test(message)
}

/**
 * The `ai.run` inputs for a chat call — OpenAI-shaped messages and tools, plus `tool_choice`
 * for the models that declare it.
 * `flatten` drops to the lowest common schema (see `flattenWorkersAiMessages`).
 */
export function workersAiChatInputs(
  params: ChatParams,
  stream: boolean,
  flatten = false,
  defaults?: RequestDefaults
): Record<string, unknown> {
  const instruction = forcedToolInstruction(params)
  const system = instruction ? appendSystem(params.system, instruction) : params.system
  const messages = toOpenAiMessages({ ...params, system })
  const inputs: Record<string, unknown> = {
    messages: flatten
      ? flattenWorkersAiMessages(messages)
      : // Null content is legal OpenAI but not in every Workers AI model schema.
        messages.map(m => (m.content === null ? { ...m, content: '' } : m)),
    max_tokens: params.maxTokens,
    stream,
  }
  if (params.temperature !== undefined) inputs.temperature = params.temperature
  const effort = reasoningEffort('workers_ai', params, defaults)
  if (effort) inputs.reasoning_effort = effort
  if (params.tools?.length && params.toolChoice?.type !== 'none') {
    inputs.tools = params.tools.map(t => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.inputSchema },
    }))
    // Only a FORCING choice is sent: `auto` is the model's own default, and every extra field is
    // one more thing a per-model schema could refuse mid-run.
    const choice = workersAiToolChoice(params)
    if (choice !== undefined) inputs.tool_choice = choice
  }
  return inputs
}

/**
 * Reassemble tool calls that arrive in PIECES across stream frames — the OpenAI streaming contract,
 * which most Workers AI models follow: the first frame carries
 * `{ index, id, function: { name, arguments: '' } }`, later frames only
 * `{ index, function: { arguments: '<fragment>' } }` with `id` and `name` null. **`index` is the
 * identity**, not arrival order, so parallel calls interleave safely; concatenating each index's
 * fragments rebuilds its JSON.
 *
 * Every streamed call goes through here, because a call delivered complete in one frame
 * (`glm-4.7-flash`) is just the one-fragment case. Reading a frame as a whole call instead would
 * emit one `tool_use` per fragment, each with unparseable arguments.
 */
export class ToolCallAssembler {
  private readonly byIndex = new Map<number, { id: string; name: string; args: string }>()

  add(deltas: readonly WorkersAiToolCall[]): void {
    for (const delta of deltas) {
      const key = typeof delta.index === 'number' ? delta.index : this.byIndex.size
      const call = this.byIndex.get(key) ?? { id: '', name: '', args: '' }
      if (delta.id) call.id = delta.id
      const name = delta.function?.name ?? delta.name
      if (name) call.name = name
      const args = delta.function?.arguments ?? delta.arguments
      // A string is a fragment and appends; an object is a whole value and replaces (some models
      // send the arguments pre-parsed, and concatenating `[object Object]` would lose them).
      if (typeof args === 'string') call.args += args
      else if (args !== undefined && args !== null) call.args = JSON.stringify(args)
      this.byIndex.set(key, call)
    }
  }

  /** The assembled calls, in index order, in the shape `fromWorkersAiToolCalls` reads. */
  done(): WorkersAiToolCall[] {
    return [...this.byIndex.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, call]) => ({ id: call.id, name: call.name, arguments: call.args }))
  }
}

type ToolUseBlock = Extract<ContentBlock, { type: 'tool_use' }>

/**
 * GLM's own tool-call markup, which Workers AI sometimes passes through as the arguments STRING
 * instead of parsing it: `<tool_call>name<arg_key>k</arg_key><arg_value>v</arg_value>…</tool_call>`.
 * Measured on `@cf/zai-org/glm-4.7-flash` with `tool_choice` forced: about one call in eight with
 * an array argument came back this way, and read as JSON it was `{ _raw }`, which no tool schema
 * accepts. The chat template writes a string value as itself and anything else as JSON, so only a
 * value that opens with `[` or `{` is parsed; everything else stays the string it was.
 */
export function parseToolCallMarkup(
  text: string
): { name: string | undefined; input: Record<string, unknown> } | undefined {
  if (!text.includes('<arg_key>')) return undefined
  const input: Record<string, unknown> = {}
  const pairs = /<arg_key>([\s\S]*?)<\/arg_key>\s*<arg_value>([\s\S]*?)<\/arg_value>/g
  for (const [, key, value] of text.matchAll(pairs)) {
    const name = key?.trim()
    if (!name || value === undefined) continue
    input[name] = markupValue(value)
  }
  if (Object.keys(input).length === 0) return undefined
  const name = text.match(/<tool_call>\s*([^<\s]+)/)?.[1]
  return { name, input }
}

function markupValue(value: string): unknown {
  const trimmed = value.trim()
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed)
    } catch {
      // Not JSON after all: the string is the value.
    }
  }
  return value
}

/**
 * Llama's "pythonic" tool call, written as the reply's text: `[name(key='v', n=2, tags=['a'])]`.
 * Llama 4 Scout on Workers AI answers a forced tool this way, with an image in the turn, and the
 * reading inside is right. Only a whole reply that is one such call is read, its values Python
 * literals (strings, numbers, `True`/`False`/`None`, lists, tuples, dicts); anything else is
 * undefined, so prose that merely mentions a call is never taken for one.
 */
export function parsePythonicToolCall(
  text: string
): { name: string; input: Record<string, unknown> } | undefined {
  let src = text.trim()
  if (src.startsWith('[') && src.endsWith(']')) src = src.slice(1, -1).trim()
  const head = src.match(/^([A-Za-z_][\w.-]*)\s*\(/)
  if (!head?.[1] || !src.endsWith(')')) return undefined
  const reader = new PythonLiteralReader(src, head[0].length)
  try {
    const input: Record<string, unknown> = {}
    reader.space()
    while (!reader.eat(')')) {
      const key = reader.identifier()
      reader.space()
      reader.expect('=')
      input[key] = reader.value()
      reader.space()
      if (!reader.eat(',')) {
        reader.space()
        reader.expect(')')
        break
      }
      reader.space()
    }
    reader.space()
    if (!reader.atEnd()) return undefined
    return { name: head[1], input }
  } catch {
    return undefined
  }
}

/** Reads Python literals from `src`, starting at `pos`; throws on anything else. */
class PythonLiteralReader {
  constructor(
    private readonly src: string,
    private pos: number
  ) {}

  atEnd(): boolean {
    return this.pos >= this.src.length
  }

  space(): void {
    while (/\s/.test(this.src[this.pos] ?? '')) this.pos++
  }

  eat(ch: string): boolean {
    if (this.src[this.pos] !== ch) return false
    this.pos++
    return true
  }

  expect(ch: string): void {
    if (!this.eat(ch)) throw new Error(`expected ${ch} at ${this.pos}`)
  }

  identifier(): string {
    const m = /^[A-Za-z_]\w*/.exec(this.src.slice(this.pos))
    if (!m) throw new Error(`expected a name at ${this.pos}`)
    this.pos += m[0].length
    return m[0]
  }

  value(): unknown {
    this.space()
    const ch = this.src[this.pos]
    if (ch === "'" || ch === '"') return this.string(ch)
    if (ch === '[') return this.sequence(']')
    if (ch === '(') return this.sequence(')')
    if (ch === '{') return this.dict()
    const m = /^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|True|False|None|true|false|null)/.exec(
      this.src.slice(this.pos)
    )
    if (!m?.[1]) throw new Error(`expected a value at ${this.pos}`)
    this.pos += m[1].length
    const word = m[1]
    if (word === 'True' || word === 'true') return true
    if (word === 'False' || word === 'false') return false
    if (word === 'None' || word === 'null') return null
    return Number(word)
  }

  private string(quote: string): string {
    this.pos++
    let out = ''
    const escapes: Record<string, string> = {
      n: '\n',
      t: '\t',
      r: '\r',
      '\\': '\\',
      "'": "'",
      '"': '"',
    }
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos++] as string
      if (ch === quote) return out
      if (ch === '\\') {
        const next = this.src[this.pos++] ?? ''
        out += escapes[next] ?? `\\${next}`
      } else out += ch
    }
    throw new Error('unterminated string')
  }

  private sequence(close: string): unknown[] {
    this.pos++
    const items: unknown[] = []
    this.space()
    while (!this.eat(close)) {
      items.push(this.value())
      this.space()
      if (!this.eat(',')) {
        this.space()
        this.expect(close)
        break
      }
      this.space()
    }
    return items
  }

  private dict(): Record<string, unknown> {
    this.pos++
    const out: Record<string, unknown> = {}
    this.space()
    while (!this.eat('}')) {
      const key = this.value()
      if (typeof key !== 'string') throw new Error('a dict key that is not a string')
      this.space()
      this.expect(':')
      out[key] = this.value()
      this.space()
      if (!this.eat(',')) {
        this.space()
        this.expect('}')
        break
      }
      this.space()
    }
    return out
  }
}

/** A Workers AI arguments string: JSON, or GLM's markup, or `{ _raw }` for neither. */
function parseWorkersAiArguments(args: string): unknown {
  const parsed = parseArguments(args)
  if (!isRecord(parsed) || typeof parsed._raw !== 'string') return parsed
  return parseToolCallMarkup(parsed._raw)?.input ?? parsed
}

function fromWorkersAiToolCalls(calls: WorkersAiToolCall[] | undefined): ToolUseBlock[] {
  const out: ToolUseBlock[] = []
  for (const call of calls ?? []) {
    const name = call.function?.name ?? call.name
    if (!name) continue
    const args = call.function?.arguments ?? call.arguments
    out.push({
      type: 'tool_use',
      id: call.id || crypto.randomUUID(),
      name,
      input: typeof args === 'string' ? parseWorkersAiArguments(args) : (args ?? {}),
    })
  }
  return out
}

function fromWorkersAiOutput(out: unknown, model: string): ChatResult {
  if (typeof out === 'string') {
    return { content: [{ type: 'text', text: out }], stopReason: 'end_turn', usage: ZERO, model }
  }
  const json = (out ?? {}) as WorkersAiTextOutput
  const part = readWorkersAiPart(json)
  const content: ContentBlock[] = []
  if (part.text) content.push({ type: 'text', text: part.text })
  const tools = fromWorkersAiToolCalls(part.calls)
  content.push(...tools)
  return {
    content,
    stopReason: workersAiStopReason(tools.length > 0, part.finishReason),
    usage: fromOpenAiUsage(json.usage),
    model,
  }
}

const ZERO: TokenUsage = { inputTokens: 0, outputTokens: 0 }

/** The tool a forced choice names — `any` counts only when there is exactly one tool to pick. */
function forcedToolName(params: ChatParams): string | undefined {
  const choice = params.toolChoice
  if (!choice || !params.tools?.length) return undefined
  if (choice.type === 'tool') return choice.name
  if (choice.type === 'any' && params.tools.length === 1) return params.tools[0]?.name
  return undefined
}

/** The first JSON object in a text (a ```json fence or bare), or undefined. */
export function extractJsonObject(text: string): Record<string, unknown> | undefined {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced?.[1] ?? text
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start === -1 || end <= start) return undefined
  try {
    const value: unknown = JSON.parse(candidate.slice(start, end + 1))
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

/**
 * Without `tool_choice`, a Workers AI model asked to call a tool sometimes writes the arguments as a
 * JSON object in prose instead (Mistral Small does this for short inputs). When ONE tool was forced
 * and the reply has no call but does carry a JSON object, treat it as that call — a `{ name,
 * arguments }` object naming the tool is unwrapped, anything else is the input itself.
 */
/** Keys a model puts its tool ARGUMENTS under when it writes the call out as prose JSON. */
const ARGUMENT_KEYS = ['arguments', 'parameters', 'input', 'args'] as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/**
 * Strip the call envelope a model wrapped its arguments in, or return the object unchanged when it
 * IS the arguments. Observed in the wild from Llama 3.3 70B on Workers AI:
 * `{"type":"function","name":"submit_summary","parameters":{…}}` — the right content, one layer
 * down. `arguments` also arrives as a JSON string (the OpenAI wire shape), and some models nest the
 * whole thing under `function`.
 *
 * The guard matters: a tool whose OWN schema has a `parameters` field must not be unwrapped, so an
 * envelope is only believed when it also names the tool or declares itself a function call.
 */
function unwrapToolArguments(
  object: Record<string, unknown>,
  name: string
): Record<string, unknown> {
  const inner = isRecord(object.function) ? object.function : object
  const isEnvelope = inner.name === name || inner.type === 'function' || isRecord(object.function)
  if (!isEnvelope) return object
  for (const key of ARGUMENT_KEYS) {
    const value = inner[key]
    if (isRecord(value)) return value
    if (typeof value === 'string') {
      try {
        const parsed: unknown = JSON.parse(value)
        if (isRecord(parsed)) return parsed
      } catch {
        // Not JSON after all — keep looking, then fall through to the object as-is.
      }
    }
  }
  return object
}

export function recoverForcedToolCall(params: ChatParams, result: ChatResult): ChatResult {
  const name = forcedToolName(params)
  if (!name || result.content.some(b => b.type === 'tool_use')) return result
  const text = textOf(result.content)
  // GLM writing its own call markup as the reply's text, with no call parsed out of it.
  const markup = parseToolCallMarkup(text)
  if (markup && (markup.name === undefined || markup.name === name)) {
    return {
      ...result,
      content: [{ type: 'tool_use', id: crypto.randomUUID(), name, input: markup.input }],
      stopReason: 'tool_use',
    }
  }
  // Llama writing a pythonic call, `[name(key=value, …)]`, as the reply's text.
  const pythonic = parsePythonicToolCall(text)
  if (pythonic?.name === name) {
    return {
      ...result,
      content: [{ type: 'tool_use', id: crypto.randomUUID(), name, input: pythonic.input }],
      stopReason: 'tool_use',
    }
  }
  const object = extractJsonObject(text)
  if (!object) return result
  return {
    ...result,
    content: [
      { type: 'tool_use', id: crypto.randomUUID(), name, input: unwrapToolArguments(object, name) },
    ],
    stopReason: 'tool_use',
  }
}

/**
 * How long a single `ai.run` chat call may take. `AiOptions` carries no `signal`, so a Workers
 * AI call cannot be aborted — an unanswered one would otherwise hold a Workflow step until its
 * 10-minute timeout with nothing to show, which reads to a person as "the agent is stuck". Waiting
 * stops here instead: the call becomes an `unavailable` `AiError`, which the agent runtime already
 * treats as retryable, so the step retries and then fails with a message.
 */
export const WORKERS_AI_TIMEOUT_MS = 120_000

/** Resolve `promise`, or reject once `timeoutMs` passes / `signal` aborts. The call itself runs on. */
export async function withDeadline<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new AiError(
                'unavailable',
                'workers_ai',
                `Workers AI did not answer within ${Math.round(timeoutMs / 1000)}s`
              )
            ),
          timeoutMs
        )
        if (signal) {
          onAbort = () =>
            reject(new AiError('unavailable', 'workers_ai', 'The request was cancelled'))
          if (signal.aborted) onAbort()
          else signal.addEventListener('abort', onAbort, { once: true })
        }
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
    if (onAbort) signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * Workers AI is a shared platform model with no per-request retention or training flag, so a
 * `privacy: 'strict'` call never reaches it — the resolver refuses first, and this is the floor
 * for a client built by hand. Thrown before any `normalizeAiError`, so it stays the typed 503.
 */
function refuseStrict(params: ChatParams): void {
  if (params.privacy === 'strict') throw new AiNotConfiguredError('chat', 'strict_privacy')
}

function createWorkersAiChatClient(opts: ChatClientOptions): ChatClient {
  const ai = opts.ai
  if (!ai) throw new AiError('unavailable', 'workers_ai', 'The AI binding is not configured')
  const timeoutMs = opts.timeoutMs ?? WORKERS_AI_TIMEOUT_MS

  const complete = async (params: ChatParams): Promise<ChatResult> => {
    refuseStrict(params)
    const call = async (flatten: boolean) =>
      withDeadline(
        ai.run(params.model, workersAiChatInputs(params, false, flatten, opts.defaults)),
        timeoutMs,
        params.signal
      )
    try {
      let out: unknown
      try {
        out = await call(false)
      } catch (err) {
        // The model's schema refused the transcript (tool extras, null content). Every model on
        // Workers AI takes the flattened shape, so retry once there rather than failing the run —
        // unless it carries an image, which flattening would drop without a word.
        if (!isWorkersAiSchemaError(err) || hasImages(params)) throw err
        out = await call(true)
      }
      return recoverForcedToolCall(params, fromWorkersAiOutput(out, params.model))
    } catch (err) {
      throw normalizeAiError(err, 'workers_ai')
    }
  }

  /** Emit a finished result as the deltas a consumer would have seen from a real stream. */
  async function* replay(result: ChatResult): AsyncGenerator<ChatDelta> {
    for (const block of result.content) {
      if (block.type === 'text') yield { type: 'text', text: block.text }
      else if (block.type === 'tool_use') yield block
    }
    yield { type: 'usage', usage: result.usage }
    yield { type: 'end', result }
  }

  return {
    provider: 'workers_ai',
    complete,
    async *stream(params) {
      refuseStrict(params)
      // Streaming WITH tools is per-model behaviour — see `workersAiStreamsTools`. For anything
      // unverified, one non-streamed call, replayed as deltas.
      if (
        params.tools?.length &&
        params.toolChoice?.type !== 'none' &&
        !workersAiStreamsTools(params.model)
      ) {
        yield* replay(await complete(params))
        return
      }
      let body: unknown
      try {
        try {
          body = await ai.run(params.model, workersAiChatInputs(params, true, false, opts.defaults))
        } catch (err) {
          // Same schema fallback as `complete` — a chat transcript can carry tool turns too.
          if (!isWorkersAiSchemaError(err) || hasImages(params)) throw err
          body = await ai.run(params.model, workersAiChatInputs(params, true, true, opts.defaults))
        }
      } catch (err) {
        throw normalizeAiError(err, 'workers_ai')
      }
      if (!(body instanceof ReadableStream)) {
        yield* replay(fromWorkersAiOutput(body, params.model))
        return
      }
      let text = ''
      let usage: TokenUsage = ZERO
      const calls = new ToolCallAssembler()
      try {
        for await (const data of sseData(body)) {
          if (params.signal?.aborted) break
          const chunk = safeJson(data) as WorkersAiTextOutput
          const part = readWorkersAiPart(chunk)
          if (part.text) {
            text += part.text
            yield { type: 'text', text: part.text }
          }
          if (chunk.usage) usage = fromOpenAiUsage(chunk.usage)
          if (part.calls.length) calls.add(part.calls)
        }
      } catch (err) {
        throw normalizeAiError(err, 'workers_ai')
      }
      if (params.signal?.aborted) await body.cancel().catch(() => undefined)
      const content: ContentBlock[] = []
      if (text) content.push({ type: 'text', text })
      const tools = fromWorkersAiToolCalls(calls.done())
      for (const block of tools) {
        content.push(block)
        yield block
      }
      const result: ChatResult = {
        content,
        stopReason: tools.length ? 'tool_use' : 'end_turn',
        usage,
        model: params.model,
      }
      yield { type: 'usage', usage }
      yield { type: 'end', result }
    },
  }
}

// ---- Embeddings ----------------------------------------------------------------------------------

function createOpenAiEmbeddings(opts: EmbeddingsClientOptions): EmbeddingsClient {
  const provider = opts.provider
  if (!opts.apiKey) throw new AiError('auth', provider, 'An API key is required')
  const base = (opts.baseUrl || DEFAULT_BASE_URLS[provider] || '').replace(/\/+$/, '')
  if (!base)
    throw new AiError(
      'invalid_request',
      provider,
      'A base URL is required for an OpenAI-compatible provider'
    )
  const apiKey = opts.apiKey
  const fetchImpl = opts.fetch ?? fetch
  const embedWithUsage = async (texts: string[]): Promise<EmbedResult> => {
    if (texts.length === 0) return { vectors: [], inputTokens: 0 }
    try {
      const res = await postJson(fetchImpl, `${base}/embeddings`, apiKey, {
        model: opts.model,
        input: texts,
        dimensions: EMBEDDING_DIM,
      })
      const json = (await res.json()) as {
        data: Array<{ index: number; embedding: number[] }>
        usage?: { prompt_tokens?: unknown; total_tokens?: unknown }
      }
      const tokens = json.usage?.prompt_tokens ?? json.usage?.total_tokens
      return {
        vectors: json.data.sort((a, b) => a.index - b.index).map(d => d.embedding),
        inputTokens: typeof tokens === 'number' && Number.isFinite(tokens) ? tokens : null,
      }
    } catch (err) {
      throw normalizeAiError(err, provider)
    }
  }
  return {
    provider,
    model: opts.model,
    dimension: EMBEDDING_DIM,
    embedWithUsage,
    async embed(texts) {
      return (await embedWithUsage(texts)).vectors
    },
  }
}

function createWorkersAiEmbeddings(opts: EmbeddingsClientOptions): EmbeddingsClient {
  const ai = opts.ai
  if (!ai) throw new AiError('unavailable', 'workers_ai', 'The AI binding is not configured')
  const embed = async (texts: string[]): Promise<number[][]> => {
    if (texts.length === 0) return []
    try {
      const out = (await ai.run(opts.model, { text: texts })) as { data?: number[][] }
      const data = out?.data
      if (!Array.isArray(data))
        throw new AiError('unknown', 'workers_ai', 'Unexpected Workers AI response shape')
      return data
    } catch (err) {
      throw normalizeAiError(err, 'workers_ai')
    }
  }
  return {
    provider: 'workers_ai',
    model: opts.model,
    dimension: EMBEDDING_DIM,
    embed,
    // Workers AI reports no token count for embeddings: null, so the meter estimates.
    embedWithUsage: async texts => ({ vectors: await embed(texts), inputTokens: null }),
  }
}

/** Re-exported so consumers wiring messages by hand have one import. */
export type { ChatMessage }
