/**
 * kit-ai's config slice: the model and tool-loop limits, the chat, knowledge and agent spend caps
 * per tenant and person, retrieval's reranking knobs, chat's history and tools, and the platform's
 * provider keys.
 *
 * The app composes it in its `src/config.ts`. `AiConfig` is this slice's keys and those of the
 * packages below it: what a kit-ai function reads.
 */

import { DEFAULT_MODELS } from '@rocketflare/kit-contracts/ai/config'
import { priceFor } from '@rocketflare/kit-contracts/ai/pricing'
import type { CoreConfig } from '@rocketflare/kit-core/config'
import { configSlice, type SliceConfig } from '@rocketflare/kit-core/config/build'
import {
  blankAsUnset,
  optionalBoolean,
  optionalCap,
  optionalPositiveInt,
  optionalString,
} from '@rocketflare/kit-core/config/internal/vars'
import { z } from 'zod'

export const aiConfig = configSlice({
  /** Per-call `max_tokens` when a tenant config sets none; and the tool-loop turn cap. */
  AGENT_MAX_OUTPUT_TOKENS: optionalPositiveInt(16384),
  AGENT_MAX_TURNS: optionalPositiveInt(30),
  /**
   * What one tenant's agent runs may spend per UTC day, in USD. Unset = no cap. Checked at
   * enqueue (429 `ai_budget_exceeded`) and before every metered call of a run already going.
   */
  AGENT_TENANT_DAILY_COST_USD: optionalCap('number'),
  /**
   * What the kit's chat may spend per UTC day, in USD — per tenant, and per person in a tenant.
   * Unset = no cap. Checked before a turn starts (429 `ai_budget_exceeded`, scope `chat` /
   * `chat_user`); a unit's `streamChat` counts against its own domain instead, and agent runs
   * never count here.
   */
  CHAT_TENANT_DAILY_COST_USD: optionalCap('number'),
  CHAT_USER_DAILY_COST_USD: optionalCap('number'),
  /**
   * What one tenant's KNOWLEDGE work — document and query embeddings, reranking and (phase 2)
   * fact extraction — may spend per UTC day, in USD. Unset = no cap. Only extraction pauses at it
   * (`knowledgeExtractionAllowed`); indexing and search never do, because search must keep working.
   */
  KNOWLEDGE_TENANT_DAILY_COST_USD: optionalCap('number'),
  /**
   * Drop a reranked search hit whose reranker score (0–1, every reranker on that scale) is below
   * this. Unset = off: the reranker reorders and nothing is dropped. No effect without a reranker.
   */
  /**
   * How many fused candidates go to the reranker (5–100; unset = 20). The reranker's latency grows
   * with it — on the kit fixture, qwen3-reranker-8b took a median 810 ms for 50 chunks and 465 ms
   * for 20, at the same recall — and a corpus whose answers sit deeper in the fused order may want
   * more; set it from `RERANK_CANDIDATES=… pnpm eval retrieval --rerank …` (.claude/skills/rf-evals/reference.md).
   */
  RERANK_CANDIDATES: z.preprocess(
    value =>
      value === undefined || value === null || String(value).trim() === '' ? undefined : value,
    z.coerce.number().int().min(5).max(100).optional()
  ),
  RERANK_MIN_SCORE: z.preprocess(
    value =>
      value === undefined || value === null || String(value).trim() === '' ? undefined : value,
    z.coerce.number().min(0).max(1).optional()
  ),
  /**
   * Give the chat box its tools: every tool offered on the `chat` surface (`toolsFor('chat', …)`),
   * the knowledge tools (`search_knowledge`, `get_document`, `list_documents`…) AND every domain's
   * and plugin's chat tools. The name is historical: `false` turns off ALL of them, not only the
   * knowledge ones. Tools cost more tokens per turn and, on Workers AI — which has no tool-call
   * event stream — the reply stops arriving token by token. `false` is the operator's way back to a
   * tool-free chat; agent runs and the MCP server keep their tools either way.
   */
  CHAT_KNOWLEDGE_TOOLS: optionalBoolean(true),
  /**
   * Characters of stored history a chat turn may replay. The real constraint is the model's
   * context window and the tenant picks the model, so this is the knob rather than a message count
   * — 24 000 chars is roughly 6 000 tokens, which leaves room on the 24k-token Workers AI floor.
   * Raise it for a long-context provider. Anything older is trimmed and folded into the thread's
   * rolling summary by the `chat.compact` job.
   */
  CHAT_HISTORY_MAX_CHARS: optionalPositiveInt(24_000),
  /**
   * Output tokens one kit chat reply may ask for. Unset = off: a turn asks for
   * `AGENT_MAX_OUTPUT_TOKENS`, as an agent does. Set, the turn asks for the smaller of the two, so
   * agents keep their ceiling. A small-window provider a tenant may configure refuses a request
   * that reserves 16 384 tokens for output once the knowledge tools' passages are in the input
   * (Workers AI's 24k-token llama answers `maximum context length`); 4096 is a fair cap there.
   */
  CHAT_MAX_OUTPUT_TOKENS: optionalCap('int'),
  /**
   * Seconds a person has to answer a chat approval (a tool call that asks first, shown as a card
   * with Approve and Cancel) before it expires and the model must ask again. 600 by default.
   */
  CHAT_APPROVAL_TTL_SECONDS: optionalPositiveInt(600),
  /**
   * Decoded bytes one image content block may hold (a document photo, a receipt), checked by every
   * chat client before the call (`models/internal/images.ts`). 5 000 000 is Anthropic's own limit;
   * lower it to keep large uploads off the model, never raise it past what the provider takes.
   */
  AI_IMAGE_MAX_BYTES: optionalPositiveInt(5_000_000),
  /**
   * Decoded bytes all of one call's images may hold together, beside the per-image cap: twenty
   * images at 5 MB are not sent, nor checkpointed, as one call. 20 000 000 by default.
   */
  AI_IMAGE_MAX_TOTAL_BYTES: optionalPositiveInt(20_000_000),
  ANTHROPIC_API_KEY: optionalString,
  /**
   * The Anthropic model the PLATFORM tier answers with (the operator's `ANTHROPIC_API_KEY`): chat
   * and every agent of an organisation with no AI config of its own, and what Settings → AI offers
   * first for a new Anthropic config. Unset (or blank, as `wrangler dev` passes a `KEY=` line) =
   * `DEFAULT_MODELS.anthropic`. A value must be a Claude model id the kit prices
   * (`MODEL_PRICES`), so a typo fails config loading, not the first chat, and the platform's spend
   * is never recorded at zero. Read through `platformChatModel(cfg)`.
   */
  AI_PLATFORM_CHAT_MODEL: blankAsUnset(
    z
      .string()
      .trim()
      .refine(id => /^claude-[a-z0-9][a-z0-9.-]*$/.test(id) && priceFor('anthropic', id) !== null, {
        message:
          'must be a Claude model id the kit prices (MODEL_PRICES.anthropic), e.g. claude-sonnet-5-5',
      })
  ),
  EMBEDDINGS_API_KEY: optionalString,
  /** Platform TypeSafe (Jev) key for `ctx.decide`; tenants may set their own in Settings → AI. */
  TYPESAFE_API_KEY: optionalString,
  /**
   * What answers a decision when no TypeSafe key does: `clef` (the default), Cloudflare's decision
   * model on the Workers AI binding, or `chat`, the chat model's own estimate. Without the binding it
   * is always the chat model.
   */
  PLATFORM_DECISIONS_ENGINE: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.enum(['clef', 'chat']).default('clef')
  ),
})

/** This slice's keys alone, as they parse. */
export type AiSliceConfig = SliceConfig<typeof aiConfig>

/** What a kit-ai function reads: this slice and the slices of the packages below it. */
export type AiConfig = CoreConfig & AiSliceConfig

/**
 * The Anthropic model the platform tier answers with: `AI_PLATFORM_CHAT_MODEL`, else the kit's
 * `DEFAULT_MODELS.anthropic`. The one reader, so the platform's chat, readiness, the agent-models
 * list and the provider catalogue can never name different models.
 */
export function platformChatModel(cfg: Pick<AiSliceConfig, 'AI_PLATFORM_CHAT_MODEL'>): string {
  return cfg.AI_PLATFORM_CHAT_MODEL ?? DEFAULT_MODELS.anthropic
}
