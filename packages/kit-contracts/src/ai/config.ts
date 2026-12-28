/**
 * Tenant AI configuration contracts: the provider enum, the sanitised `ai_configs` row the
 * API returns (`hasCredential`, never the key), the write-only upsert body, the connection test
 * and the readiness summary the Home checklist / settings page render. `PROVIDER_PRESETS` and
 * `DEFAULT_MODELS` are data both the settings form and `packages/kit-ai/src/models/providers.ts`
 * read, so the form cannot offer a base URL or default model the server does not know.
 */
import { z } from 'zod'

/**
 * v1 provider set. `anthropic_compatible` = Anthropic wire format behind a bearer token
 * (Fireworks, Moonshot presets); `openai_compatible` = `/v1/chat/completions` + `/v1/embeddings`
 * behind a bearer token (any vLLM/Ollama/proxy). `workers_ai` is the zero-key binding — embeddings
 * AND chat, the floor every workspace can fall back to. `typesafe` is TypeSafe's Jev: typed
 * judgments with probabilities, never text — it serves the `decisions` scope and nothing else.
 * Append values LAST — a Postgres enum cannot use a value in the migration that adds it.
 */
const AI_PROVIDERS = [
  'anthropic',
  'anthropic_compatible',
  'openai',
  'openai_compatible',
  'workers_ai',
  'typesafe',
] as const
export const aiProviderSchema = z.enum(AI_PROVIDERS)
export type AiProvider = z.infer<typeof aiProviderSchema>

/**
 * Which client a config feeds: the chat/completion client, the embeddings client, the
 * decisions client behind `ctx.decide` (typed questions answered with probabilities), or the
 * reranker knowledge search reorders its fused candidates with (a Cohere-style `POST /rerank`
 * endpoint, or Workers AI's `bge-reranker-base`). Append values LAST.
 */
const AI_SCOPES = ['chat', 'embeddings', 'decisions', 'rerank'] as const
const aiScopeSchema = z.enum(AI_SCOPES)
export type AiScope = z.infer<typeof aiScopeSchema>

/**
 * How private one model call is. `standard` (the default) is the call as the kit always made it.
 * `strict` asks the provider not to keep, train on or reroute the request where the provider
 * takes a request flag for it (`strictPrivacyFields` in kit-ai's `models/internal/client.ts`),
 * refuses Workers AI (a shared platform model, `ai_not_configured`, `details.reason`
 * `strict_privacy`), and keeps the call's prompt and completion out of every trace sink even when
 * `OBSERVABILITY_CAPTURE_CONTENT` is on. Explicit only: nothing else turns it on.
 */
export type ModelPrivacy = 'standard' | 'strict'

/**
 * Per-call model options, accepted by the tool loop, a structured call, `ctx.decide`, an agent's
 * `meta.modelCall` and a unit's `ctx.ai.structured`. Every field is optional, and a call that sets
 * none is the call as it always was.
 *
 * - `privacy`: see {@link ModelPrivacy}.
 * - `requireConfigured`: only a model the organisation configured answers (an `agent_models`
 *   assignment or its default `ai_configs` row); never the platform key or Workers AI. Nothing
 *   configured is the zero-key 503 `ai_not_configured` (`details.reason` `require_configured`).
 * - `temperature`: passed to the provider where the model takes one; dropped where the model's
 *   request rules refuse it (the Claude API, a reasoning OpenAI model), never an error.
 * - `reasoning`: how hard the model reasons for this call, `'off'` or a {@link ReasoningLevel},
 *   over the config's own setting. Each model maps it onto its own control (a token budget,
 *   OpenAI's or Claude's effort, Gemini's level; `reasoningControl` in `./internal/models`); a
 *   level the model lacks becomes its nearest, and a model with no control ignores it.
 */
export interface ModelCallOptions {
  privacy?: ModelPrivacy
  requireConfigured?: boolean
  temperature?: number
  reasoning?: 'off' | ReasoningLevel
}

/**
 * How hard a model reasons, in the kit's own words, lowest first. One setting for every model:
 * each maps the levels onto its own control (`reasoningControl` in `./internal/models`).
 */
export const REASONING_LEVELS = ['light', 'standard', 'deep', 'max'] as const
export type ReasoningLevel = (typeof REASONING_LEVELS)[number]
export const reasoningLevelSchema = z.enum(REASONING_LEVELS)

/** Provider floor for `thinking.budget_tokens`; below it the vendor answers 400. */
export const THINKING_MIN_BUDGET = 1024
/**
 * The most a budget may be on any model: Anthropic's own advice is batch processing above 32k,
 * because a live call that thinks longer "can hit system timeouts and open-connection limits"
 * (extended-thinking guide). A model whose output limit is lower has a lower ceiling
 * (`reasoningControl` in `./internal/models`).
 */
export const THINKING_MAX_BUDGET = 32_000
/** Output room that must remain ABOVE the thinking budget, or every reply truncates to nothing. */
export const THINKING_ANSWER_HEADROOM = 512
/**
 * Floor on `max_tokens` while a model thinks adaptively: the thinking is billed against the same
 * cap as the answer, so a cap sized for a short answer would end the call mid-thought. Output is
 * billed on tokens produced, so a floor that is never reached costs nothing.
 */
export const ADAPTIVE_THINKING_MIN_MAX_TOKENS = 4096

/**
 * Thinking, per chat config. OFF by default and sent explicitly where the model takes it — a
 * reasoning model left to its own devices bills for thinking the chat surface then discards.
 * Turning it on is an operator's deliberate cost decision. What "off" and "on" become on the wire
 * is per MODEL (`./internal/models.ts`): a budget for Claude 4.5 and earlier, adaptive thinking for
 * 4.6+, the lowest `reasoning.effort` for an OpenAI reasoning model — and some models (Opus 5.5,
 * Fable) cannot be told not to think at all. `budgetTokens` is read only where the model takes a
 * budget.
 */
const thinkingSchema = z.object({
  enabled: z.boolean(),
  /**
   * The reasoning level while `enabled` (Settings → AI's "Reasoning"). Absent on a row saved
   * before levels: the model's own default depth, or `budgetTokens` where it takes a budget.
   */
  level: reasoningLevelSchema.optional(),
  budgetTokens: z.number().int().min(THINKING_MIN_BUDGET).max(THINKING_MAX_BUDGET).optional(),
})
export type ThinkingSetting = z.infer<typeof thinkingSchema>
export const THINKING_DISABLED: ThinkingSetting = { enabled: false }

/**
 * Provider service tier, sent verbatim as `service_tier`. Free text because the vocabulary is
 * per-provider (Anthropic `auto|standard_only`, Fireworks `default|flex|priority`); null = omit
 * the field and let the provider decide.
 */
const serviceTierSchema = z.string().min(1).max(32)

/** Sanitised config row — credentials NEVER leave the server, only `hasCredential`. */
export const aiConfigSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid().optional(),
  scope: aiScopeSchema,
  provider: aiProviderSchema,
  /** Human label, unique per (tenant, scope); the upsert key. */
  label: z.string(),
  baseUrl: z.string().nullable(),
  model: z.string(),
  /** The row every consumer in this scope resolves to; exactly one per (tenant, scope). */
  isDefault: z.boolean(),
  hasCredential: z.boolean(),
  thinking: thinkingSchema,
  serviceTier: serviceTierSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})
export type AiConfig = z.infer<typeof aiConfigSchema>

export const aiConfigListResponseSchema = z.object({ items: z.array(aiConfigSchema) })

/**
 * `POST /api/ai/config` — upsert on (tenant, scope, label). `apiKey` is write-only: omitted on
 * a re-save keeps the stored credential; present replaces it. `isDefault: true` makes this row the
 * scope's default (the previous default is cleared in the same transaction); the first row in a
 * scope is always made default.
 */
/** The endpoint a base URL names: host case and trailing slashes aside, absent stays absent. */
function normalizedBaseUrl(baseUrl: string | null | undefined): string | null {
  if (!baseUrl) return null
  if (!URL.canParse(baseUrl)) return baseUrl
  const url = new URL(baseUrl)
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}${url.search}`
}

/** Do two base URLs name the same endpoint? A stored key is kept only while this holds. */
export function sameAiEndpoint(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  return normalizedBaseUrl(a) === normalizedBaseUrl(b)
}

export const upsertAiConfigRequestSchema = z.object({
  scope: aiScopeSchema.default('chat'),
  label: z.string().trim().min(1).max(80),
  provider: aiProviderSchema,
  baseUrl: z.string().url().max(500).optional(),
  model: z.string().trim().min(1).max(255),
  apiKey: z.string().min(1).max(4000).optional(),
  isDefault: z.boolean().optional(),
  thinking: thinkingSchema.optional(),
  /** Empty string clears the tier (a `<select>` needs a way to say "none"). */
  serviceTier: z.union([serviceTierSchema, z.literal('')]).optional(),
})
export type UpsertAiConfigRequest = z.infer<typeof upsertAiConfigRequestSchema>

/**
 * `POST /api/ai/config/test` — either a saved row (`configId`) or an inline candidate the admin
 * has not saved yet (so a wrong key is caught while they are still looking at the field).
 */
export const testAiConfigRequestSchema = z.union([
  z.object({ configId: z.string().uuid() }),
  z.object({
    scope: aiScopeSchema.default('chat'),
    provider: aiProviderSchema,
    baseUrl: z.string().url().max(500).optional(),
    model: z.string().trim().min(1).max(255),
    apiKey: z.string().min(1).max(4000).optional(),
  }),
])
export type TestAiConfigRequest = z.infer<typeof testAiConfigRequestSchema>

/**
 * `GET /api/ai/config/providers` — one provider the form may offer: the scopes an adapter exists
 * for, what it needs, its default and suggested models. Only the fields the form reads;
 * `passthrough` for anything a newer server adds.
 */
export const aiProviderInfoSchema = z
  .object({
    id: aiProviderSchema,
    name: z.string(),
    scopes: z.array(aiScopeSchema),
    needsApiKey: z.boolean(),
    needsBaseUrl: z.boolean(),
    supportsThinking: z.boolean(),
    supportsServiceTier: z.boolean(),
    defaultModel: z.string(),
    suggestedModels: z.record(z.string(), z.array(z.string())).default({}),
    /** The suggested list is the whole catalog — the form offers it and no free text. */
    modelsFixed: z.boolean().default(false),
  })
  .passthrough()
export type AiProviderInfo = z.infer<typeof aiProviderInfoSchema>

/** `GET /api/ai/config/providers` — the catalog, and the output cap a row defaults to. */
export const aiProvidersResponseSchema = z
  .object({
    items: z.array(aiProviderInfoSchema),
    defaultMaxOutputTokens: z.number().int().positive().optional(),
  })
  .passthrough()
export type AiProvidersResponse = z.infer<typeof aiProvidersResponseSchema>

/** `error` is a normalised sentence from the failure's STATUS — never the upstream body. */
export const testAiConfigResponseSchema = z.object({
  ok: z.boolean(),
  latencyMs: z.number().int().nonnegative(),
  model: z.string(),
  provider: aiProviderSchema,
  error: z.string().optional(),
  /** `auth | rate_limit | invalid_request | unavailable | unknown` when `ok` is false. */
  code: z.string().optional(),
})
export type TestAiConfigResponse = z.infer<typeof testAiConfigResponseSchema>

/** `fallback` (decisions only): no decision model, so `ctx.decide` asks the chat model instead. */
const aiReadinessSourceSchema = z.enum(['tenant', 'platform', 'fallback', 'none'])

const aiScopeReadinessSchema = z.object({
  ready: z.boolean(),
  source: aiReadinessSourceSchema,
  provider: aiProviderSchema.optional(),
  model: z.string().optional(),
})
export type AiScopeReadiness = z.infer<typeof aiScopeReadinessSchema>

/** `GET /api/ai/config/readiness` — what each `resolve*` WOULD pick, no 503. */
export const aiReadinessSchema = z.object({
  chat: aiScopeReadinessSchema,
  embeddings: aiScopeReadinessSchema,
  /**
   * `source: 'fallback'` = no decision model (Jev, Clef), so `ctx.decide` asks the chat model for its own
   * probabilities (uncalibrated); provider/model are then the chat model's. Ready iff chat is.
   */
  decisions: aiScopeReadinessSchema,
  /**
   * The reranker knowledge search uses. Optional by design: `ready: false` (`source: 'none'`)
   * means search answers in fused order, exactly as it did before reranking existed.
   */
  rerank: aiScopeReadinessSchema,
})
export type AiReadiness = z.infer<typeof aiReadinessSchema>

/**
 * Whether chat can answer here (`GET /api/ai/config/readiness/chat`): the chat scope's readiness
 * and nothing else — no provider, no model — so it is anyone's who may start a conversation
 * (`create Conversation`), whether or not they may read the AI settings (`read AiConfig`).
 */
export const chatReadinessSchema = z.object({ ready: z.boolean() })
export type ChatReadiness = z.infer<typeof chatReadinessSchema>

/** Default model per provider — what a new config lands on and what the platform fallback uses. */
export const DEFAULT_MODELS: Record<AiProvider, string> = {
  anthropic: 'claude-haiku-5-5',
  anthropic_compatible: 'accounts/fireworks/models/kimi-k3',
  openai: 'text-embedding-3-small',
  openai_compatible: '',
  workers_ai: '@cf/baai/bge-m3',
  typesafe: 'jev-latest',
}

/**
 * The zero-key chat floor: Workers AI's Llama 3.3 70B (fp8, fast) — function calling, `messages`
 * input, 24k context. `resolveChat` lands here when no tenant row and no platform key exist, so a
 * fresh workspace can chat with nothing configured.
 *
 * Why not the smaller Mistral Small 3.1 (the previous default, still in the picker): the floor
 * has to run the AGENTS, not just the chat box, and a 24B model handles a multi-turn tool loop
 * over real documents poorly — it stalls or answers in prose where a tool call was required.
 * The 70B is meaningfully better at that for roughly 4× the output price (still cents), and
 * output is the small half of an agent's token bill. An operator who wants the cheaper floor sets
 * Mistral Small as a tenant chat provider (no key needed) or comments `[ai]` out of both tomls.
 */
export const WORKERS_AI_CHAT_MODEL = '@cf/zai-org/glm-4.7-flash'

/**
 * What reads facts out of documents (`knowledge-extract`) on Workers AI when the organisation chose
 * nothing. The chat floor above often finds none in a document that holds several.
 */
export const WORKERS_AI_FACTS_MODEL = '@cf/deepseek-ai/deepseek-v4.1-flash-1214'

/** Chat defaults for providers whose `DEFAULT_MODELS` entry is an embeddings model. */
const DEFAULT_CHAT_MODELS: Partial<Record<AiProvider, string>> = {
  openai: 'gpt-6-luna',
  workers_ai: WORKERS_AI_CHAT_MODEL,
}

/**
 * The zero-key reranker: Workers AI's BGE cross-encoder. Its raw scores are logits, mapped to
 * [0, 1] by a sigmoid (`@rocketflare/kit-ai/models/internal/rerank`) so every reranker's score
 * reads on one scale.
 */
export const WORKERS_AI_RERANK_MODEL = '@cf/baai/bge-reranker-base'

/**
 * The zero-key decision model behind `ctx.decide` and the facts judge. Clef and not Clef 2: on the
 * kit's own questions (`pnpm eval decisions`) Clef 2 was the less accurate, and confidently wrong.
 */
export const WORKERS_AI_DECISION_MODEL = '@cf/cloudflare/clef'

/** Rerank defaults per provider (an `openai_compatible` rerank row names its vendor's model). */
const DEFAULT_RERANK_MODELS: Partial<Record<AiProvider, string>> = {
  workers_ai: WORKERS_AI_RERANK_MODEL,
  openai_compatible: '',
}

/** What a new config for `(provider, scope)` lands on — `DEFAULT_MODELS` is per provider, not per scope. */
export const defaultModelFor = (provider: AiProvider, scope: AiScope): string =>
  (scope === 'chat'
    ? DEFAULT_CHAT_MODELS[provider]
    : scope === 'rerank'
      ? DEFAULT_RERANK_MODELS[provider]
      : undefined) ?? DEFAULT_MODELS[provider]

/** Embedding dimension every provider is reduced to; `bge-m3` is natively 1024. */
export const EMBEDDING_DIM = 1024

export interface ProviderPreset {
  id: string
  name: string
  provider: AiProvider
  baseUrl: string
  /** Model the preset lands on; `*_compatible` providers accept any id the endpoint serves. */
  defaultModel: string
  /** Anthropic-compatible vendors that spend output tokens reasoning unless `thinking` is disabled. */
  note?: string
  /** Scopes the preset is offered for; absent = every scope its provider serves. */
  scopes?: readonly AiScope[]
}

/**
 * Known endpoints for the `*_compatible` providers. Presets are data, not enum values, so adding
 * a vendor is one entry here and no migration. Fireworks' URL carries no `/v1` (the Anthropic SDK
 * appends `/v1/messages`); OpenAI-compatible base URLs INCLUDE `/v1`.
 */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    provider: 'anthropic_compatible',
    baseUrl: 'https://api.fireworks.ai/inference',
    // Checked against Fireworks serverless 2026-12-19: `gpt-oss-120b` is no longer served on the
    // Anthropic-compatible route. Serverless availability varies by account, which is why the
    // model stays editable in the form.
    defaultModel: 'accounts/fireworks/models/kimi-k3',
    note: 'Model ids are fully qualified: accounts/<account>/models/<name>. Serverless availability varies by account.',
  },
  {
    id: 'moonshot',
    name: 'Moonshot (Kimi)',
    provider: 'anthropic_compatible',
    baseUrl: 'https://api.moonshot.ai/anthropic',
    defaultModel: 'kimi-k2-0905-preview',
    note: 'China region: https://api.moonshot.cn/anthropic',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    provider: 'openai_compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-6-luna',
    note: 'Vision-capable. A strict-privacy call also asks OpenRouter for zero-retention providers with no fallback routing.',
    scopes: ['chat'],
  },
  {
    id: 'openai_compatible',
    name: 'OpenAI-compatible (generic)',
    provider: 'openai_compatible',
    baseUrl: '',
    defaultModel: '',
    note: 'Any /v1/chat/completions + /v1/embeddings endpoint (vLLM, Ollama, a proxy). Include /v1.',
    scopes: ['chat', 'embeddings'],
  },
  // Rerankers: a Cohere-style `POST {base}/rerank` behind a bearer key, so an `openai_compatible`
  // row — the request dialect (Cohere / Voyage / Fireworks) follows the base URL's host.
  {
    id: 'fireworks-rerank',
    name: 'Fireworks AI',
    provider: 'openai_compatible',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    defaultModel: 'fireworks/qwen3-reranker-8b',
    scopes: ['rerank'],
  },
  {
    id: 'cohere-rerank',
    name: 'Cohere',
    provider: 'openai_compatible',
    baseUrl: 'https://api.cohere.com/v2',
    defaultModel: 'rerank-v3.5',
    scopes: ['rerank'],
  },
  {
    id: 'voyage-rerank',
    name: 'Voyage AI',
    provider: 'openai_compatible',
    baseUrl: 'https://api.voyageai.com/v1',
    defaultModel: 'rerank-2.5-lite',
    scopes: ['rerank'],
  },
  {
    id: 'rerank-compatible',
    name: 'Cohere-compatible (generic)',
    provider: 'openai_compatible',
    baseUrl: '',
    defaultModel: '',
    note: 'Any POST {base}/rerank endpoint answering { results | data: [{ index, relevance_score }] }.',
    scopes: ['rerank'],
  },
]

/** The presets for a provider — and, given a scope, only those offered for it. */
export const presetsFor = (provider: AiProvider, scope?: AiScope): ProviderPreset[] =>
  PROVIDER_PRESETS.filter(
    p => p.provider === provider && (!scope || !p.scopes || p.scopes.includes(scope))
  )

/** Display form of a model id: the last path segment (Fireworks ids are long paths). */
export const shortModelName = (model: string): string => model.split('/').pop() || model

/** A model its vendor has retired or announced it will retire, from the vendor's deprecations page. */
export interface ModelRetirement {
  /** ISO date the vendor stops serving it; calls fail from then on. */
  retires: string
  /** The vendor's suggested replacement, where it names one. */
  replacement?: string
}

/**
 * Vendor retirements, by provider, so Settings → AI can warn BEFORE a stored config breaks. Kept
 * current with the prices (checked on `PRICES_UPDATED` in `./pricing`). A key matches the id
 * itself and its dated snapshots (`gpt-4o` → `gpt-4o-2024-08-06`, `claude-opus-4-5` →
 * `claude-opus-4-5-20251101`), never a longer name (`gpt-4o` is not `gpt-4o-mini`). Entries stay
 * after the date: a config still naming one is broken, and the notice says what to move to.
 */
export const MODEL_RETIREMENTS: Partial<Record<AiProvider, Record<string, ModelRetirement>>> = {
  anthropic: {
    'claude-opus-4-5': { retires: '2027-01-22', replacement: 'claude-opus-5-5' },
    'claude-sonnet-4-5': { retires: '2026-11-30', replacement: 'claude-sonnet-5-5' },
    'claude-opus-4-1': { retires: '2026-08-05', replacement: 'claude-opus-5-5' },
    'claude-opus-4': { retires: '2026-06-15', replacement: 'claude-opus-5-5' },
    'claude-sonnet-4': { retires: '2026-06-15', replacement: 'claude-sonnet-5-5' },
  },
  openai: {
    'gpt-4o': { retires: '2027-01-14', replacement: 'gpt-6-luna' },
    'gpt-4o-mini': { retires: '2027-01-14', replacement: 'gpt-6-luna' },
    'gpt-4.1': { retires: '2027-01-14', replacement: 'gpt-6-luna' },
    'gpt-4.1-mini': { retires: '2027-01-14', replacement: 'gpt-6-luna' },
    'gpt-5.1': { retires: '2027-04-01', replacement: 'gpt-6.2-sol' },
    'gpt-5.4-nano': { retires: '2027-04-01', replacement: 'gpt-6-luna' },
    'gpt-5': { retires: '2026-12-11' },
    'gpt-5-mini': { retires: '2026-12-11' },
    'gpt-5-nano': { retires: '2026-12-11' },
    'gpt-5-pro': { retires: '2026-12-11' },
    o3: { retires: '2026-12-11' },
    'o3-pro': { retires: '2026-12-11' },
    'gpt-4.1-nano': { retires: '2026-10-23' },
    'gpt-4-turbo': { retires: '2026-10-23' },
    'gpt-4': { retires: '2026-10-23' },
    'gpt-3.5-turbo': { retires: '2026-10-23' },
    o1: { retires: '2026-10-23' },
    'o1-pro': { retires: '2026-10-23' },
    'o3-mini': { retires: '2026-10-23' },
    'o4-mini': { retires: '2026-10-23' },
  },
  // Cloudflare names no replacement: these are the kit's, the nearest it offers.
  workers_ai: {
    '@cf/zai-org/glm-5.3-flash': { retires: '2026-11-20', replacement: WORKERS_AI_FACTS_MODEL },
    '@cf/deepseek-ai/deepseek-v4-flash-0731': {
      retires: '2026-11-20',
      replacement: WORKERS_AI_FACTS_MODEL,
    },
    '@cf/nvidia/nemotron-3-120b-a12b': {
      retires: '2026-11-20',
      replacement: WORKERS_AI_FACTS_MODEL,
    },
    '@cf/moonshotai/kimi-k2.6': { retires: '2026-11-20', replacement: '@cf/zai-org/glm-5.3' },
    '@cf/moonshotai/kimi-k2.7-code': { retires: '2026-11-20', replacement: '@cf/zai-org/glm-5.3' },
    '@cf/deepseek-ai/deepseek-v4-pro-0813': {
      retires: '2026-11-20',
      replacement: '@cf/zai-org/glm-5.3',
    },
    '@cf/zai-org/glm-5.2': { retires: '2026-11-20', replacement: '@cf/zai-org/glm-5.3' },
    '@cf/deepseek-ai/deepseek-v4.1-flash-1017': {
      retires: '2026-12-28',
      replacement: WORKERS_AI_FACTS_MODEL,
    },
  },
}

/** The retirement entry for a model id, matching its dated snapshots too. */
export function modelRetirement(provider: AiProvider, model: string): ModelRetirement | null {
  const table = MODEL_RETIREMENTS[provider]
  if (!table) return null
  const id = model.trim().toLowerCase()
  const exact = table[id]
  if (exact) return exact
  // A dated snapshot: `<key>-YYYY-MM-DD` (OpenAI) or `<key>-YYYYMMDD` (Anthropic), or OpenAI's
  // older `<key>-MMDD` (`gpt-4-0613`).
  const snapshot = /^(.*?)-(\d{4}-\d{2}-\d{2}|\d{8}|\d{4})$/.exec(id)
  return snapshot?.[1] ? (table[snapshot[1]] ?? null) : null
}

/**
 * What Settings → AI says about a stored config's model, worst first:
 * - `retired`: the vendor stopped serving it; calls fail.
 * - `retiring`: the vendor has announced a date.
 * - `not_offered`: the kit's picker no longer lists it; it still works.
 * Null: nothing to say (a listed model, or an endpoint with no picker: its ids are the vendor's).
 */
export type ModelNotice =
  | { kind: 'retired' | 'retiring'; retires: string; replacement?: string }
  | { kind: 'not_offered' }

export function modelNotice(
  provider: AiProvider,
  model: string,
  offered: readonly string[],
  today: Date = new Date()
): ModelNotice | null {
  if (!model.trim()) return null
  const retirement = modelRetirement(provider, model)
  if (retirement) {
    const retired = today.toISOString().slice(0, 10) >= retirement.retires
    return {
      kind: retired ? 'retired' : 'retiring',
      retires: retirement.retires,
      ...(retirement.replacement ? { replacement: retirement.replacement } : {}),
    }
  }
  if (offered.length > 0 && !offered.includes(model)) return { kind: 'not_offered' }
  return null
}

/** A notice in one sentence, for the settings form and the config list's tooltip. */
export function modelNoticeText(notice: ModelNotice): string {
  const date = new Date(`${notice.kind === 'not_offered' ? '' : notice.retires}T00:00:00Z`)
  const when =
    notice.kind === 'not_offered'
      ? ''
      : date.toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        })
  const move =
    notice.kind !== 'not_offered' && notice.replacement ? ` Move to ${notice.replacement}.` : ''
  switch (notice.kind) {
    case 'retired':
      return `The provider retired this model on ${when}: calls to it fail.${move}`
    case 'retiring':
      return `The provider retires this model on ${when}.${move}`
    default:
      return 'No longer offered in this list. It still works.'
  }
}
