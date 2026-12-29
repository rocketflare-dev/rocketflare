/**
 * The provider seam: a small, provider-neutral chat/embeddings interface that every consumer
 * (chat route, `agent-loop.ts` loops, agents) codes against. Adapters in `client.ts` map it onto
 * the Anthropic Messages API (`anthropic`, `anthropic_compatible`) and OpenAI chat completions
 * (`openai`, `openai_compatible`). Content is block-shaped — text, image, tool_use, tool_result —
 * because that is what a tool loop needs to round-trip; a plain string is accepted as shorthand.
 */
import type { TokenUsage } from '@rocketflare/kit-contracts/ai/chat'
import type {
  AiProvider,
  ModelCallOptions,
  ModelPrivacy,
  ReasoningLevel,
  ThinkingSetting,
} from '@rocketflare/kit-contracts/ai/config'

export type { ModelCallOptions, ModelPrivacy }

export type ContentBlock =
  | { type: 'text'; text: string }
  | ImageBlock
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; content: string; isError?: boolean }
  | ReasoningBlock

/** The image types every adapter accepts (`IMAGE_MEDIA_TYPES`); anything else is refused. */
export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

/**
 * An image a person's turn carries, for a model that reads images: a document photo, a receipt.
 * In a `user` message only. Either the bytes, base64 (no `data:` prefix), with their media type,
 * or an `https://` URL the PROVIDER fetches — the kit never fetches it, so a URL cannot reach this
 * deployment's own network. Before any request the client checks the media type, the size
 * (`AI_IMAGE_MAX_BYTES`, 5 MB by default) and whether the model reads images at all, and refuses
 * with an `AiError` `invalid_request` otherwise. Workers AI takes the bytes only. A trace records
 * an image's type and size, never its bytes or URL.
 */
export type ImageBlock =
  | { type: 'image'; mediaType: ImageMediaType; data: string }
  | { type: 'image'; url: string }

/**
 * A provider's reasoning, carried OPAQUE through a tool loop: Anthropic's `thinking` /
 * `redacted_thinking` blocks, OpenAI's `reasoning` items. Both vendors want them sent back,
 * byte-for-byte, with the tool results that follow — Claude 5.x and the GPT reasoning models lose
 * the reasoning (and the cache) otherwise. Only the adapter that produced one reads `data`; every
 * other adapter drops it. It is never shown, persisted to chat history or counted as text.
 */
interface ReasoningBlock {
  type: 'reasoning'
  provider: AiProvider
  data: unknown
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string | ContentBlock[]
}

/**
 * A system prompt, optionally split at the prompt-cache breakpoint: `stable` is cached, `volatile`
 * (per-turn context) is appended AFTER the breakpoint so one byte of drift never invalidates the
 * cached prefix. A plain string is entirely stable. Only Anthropic honours the split; the OpenAI
 * adapter concatenates.
 */
export type SystemPrompt = string | { stable: string; volatile?: string }

export interface ToolDefinition {
  name: string
  description: string
  /** JSON Schema (object) for the tool input — `z.toJSONSchema` in `agent-loop.ts` builds it from zod. */
  inputSchema: Record<string, unknown>
}

type ToolChoice =
  | { type: 'auto' }
  | { type: 'none' }
  | { type: 'any' }
  | { type: 'tool'; name: string }

export interface ChatParams {
  model: string
  system?: SystemPrompt
  messages: ChatMessage[]
  maxTokens: number
  tools?: ToolDefinition[]
  toolChoice?: ToolChoice
  /** What a tool loop counted of its tools, for the call's span. No adapter reads it. */
  toolNumbers?: { held: number; definitionTokens: number; cardTokens: number }
  temperature?: number
  /**
   * How hard the model reasons for this call, over the config's setting (`ModelCallOptions`): each
   * adapter maps it onto the model's own control (`reasoningControl`).
   */
  reasoning?: 'off' | ReasoningLevel
  /**
   * `strict`: the adapter adds the provider's no-retention / no-training / no-rerouting flags
   * where it has them, Workers AI refuses the call, and the trace wrapper records no content for
   * it (`ModelCallOptions`). Absent = `standard`.
   */
  privacy?: ModelPrivacy
  /**
   * Refuse the call unless the client was resolved from a model the organisation configured — a
   * client `resolveChat` built enforces it; a client built by hand has no source, and ignores it.
   */
  requireConfigured?: boolean
  signal?: AbortSignal
  /** Anthropic prompt caching breakpoints on system + last two messages (default true). */
  cache?: boolean
}

export type StopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'stop_sequence' | 'unknown'

export interface ChatResult {
  content: ContentBlock[]
  stopReason: StopReason
  usage: TokenUsage
  model: string
}

/**
 * What `stream()` yields. Tool calls arrive whole once their input JSON is complete. `usage` is the call's
 * so far: some providers say what they were sent before the answer, and all of it comes last.
 */
export type ChatDelta =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'usage'; usage: TokenUsage }
  | { type: 'end'; result: ChatResult }

export interface ChatClient {
  readonly provider: AiProvider
  stream(params: ChatParams): AsyncIterable<ChatDelta>
  complete(params: ChatParams): Promise<ChatResult>
  /** Anthropic only today; absent means "estimate yourself". */
  countTokens?(params: Pick<ChatParams, 'model' | 'system' | 'messages' | 'tools'>): Promise<number>
}

export interface EmbeddingsClient {
  readonly provider: AiProvider
  readonly model: string
  /** Every vector `embed` returns has this many components (1024). */
  readonly dimension: number
  embed(texts: string[]): Promise<number[][]>
  /**
   * `embed` plus what the provider billed: `inputTokens` is the provider's own count when it
   * reports one (OpenAI's `usage.prompt_tokens`), else null. Optional so a client — a test fake —
   * can implement `embed` alone; the meter (`embedCounted`, `usage.ts`) estimates from the text
   * whenever this is absent or answers null.
   */
  embedWithUsage?(texts: string[]): Promise<EmbedResult>
}

export interface EmbedResult {
  vectors: number[][]
  inputTokens: number | null
}

/** Per-tenant request-body defaults injected where the client is BUILT (never at call sites). */
export interface RequestDefaults {
  serviceTier?: string | null
  thinking?: ThinkingSetting
}

/** Sum two usage reports (multi-turn loops report the total). */
export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  const out: TokenUsage = {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
  }
  if (a.cacheReadTokens !== undefined || b.cacheReadTokens !== undefined) {
    out.cacheReadTokens = (a.cacheReadTokens ?? 0) + (b.cacheReadTokens ?? 0)
  }
  if (a.cacheWriteTokens !== undefined || b.cacheWriteTokens !== undefined) {
    out.cacheWriteTokens = (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0)
  }
  return out
}

export const ZERO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0 }

/** The concatenated text blocks of a result. */
export function textOf(content: ContentBlock[]): string {
  return content
    .filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text')
    .map(b => b.text)
    .join('')
}

export function toolUsesOf(content: ContentBlock[]) {
  return content.filter(
    (b): b is Extract<ContentBlock, { type: 'tool_use' }> => b.type === 'tool_use'
  )
}
