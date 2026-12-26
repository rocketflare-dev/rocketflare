/**
 * Provider catalog — DATA only, no SDK imports. What each provider can do, what a config row
 * for it must carry, and its presets. `scopes` is the "an adapter exists" gate: a provider is only
 * offered for a scope `client.ts` can build a client for, so a saveable-but-unusable row can never
 * be created. Read by `models/configs.ts` (validation) and served to the settings form.
 */
import {
  type AiProvider,
  type AiScope,
  DEFAULT_MODELS,
  type ProviderPreset,
  presetsFor,
  WORKERS_AI_CHAT_MODEL,
  WORKERS_AI_RERANK_MODEL,
} from '@rocketflare/kit-contracts/ai/config'

export interface ProviderInfo {
  id: AiProvider
  name: string
  /** Scopes an adapter exists for. */
  scopes: readonly AiScope[]
  needsApiKey: boolean
  needsBaseUrl: boolean
  /**
   * Has a thinking control the config's switch maps onto — Anthropic's `thinking`, OpenAI's
   * `reasoning.effort`. What each model accepts is `@rocketflare/kit-contracts/ai/internal/models`.
   */
  supportsThinking: boolean
  /** Accepts `service_tier`. */
  supportsServiceTier: boolean
  defaultModel: string
  presets: readonly ProviderPreset[]
  /**
   * Models offered in the picker, BY SCOPE. Keyed by scope because a flat list offers an embeddings
   * model on a chat config and vice versa, which reads as a bug the first time someone picks one.
   */
  suggestedModels: Readonly<Record<AiScope, readonly string[]>>
  /**
   * `true` when the list above IS the catalog, so the form offers those ids and no free text
   * (Workers AI). Everywhere else a model id is whatever the endpoint calls it, so the picker keeps
   * an "other" escape. It is a form affordance, never a validation rule: a stored row naming a
   * model that has since left the list is still shown and still saveable, because the alternative
   * is a config silently rewritten to a model its owner did not choose.
   */
  modelsFixed?: boolean
}

/**
 * Every Workers AI text-generation model that declares BOTH `function_calling` (catalog property)
 * and `tool_choice` (input schema), cheapest first.
 *
 * **One list, two jobs**: the models `client.ts` may send a real `tool_choice` to
 * (`workersAiSupportsToolChoice`), and the models it may stream tools to (`workersAiStreamsTools`).
 * The settings picker offers a subset (`WORKERS_AI_PICKER_MODELS`), never a model outside it — a
 * model without `tool_choice` falls back to asking in the prompt and unwrapping prose JSON, which
 * is a failure mode rather than a choice worth offering.
 *
 * A model absent from it is still usable: a stored config naming one works, stays editable and
 * stays priced. The picker is an affordance, never a validation rule.
 *
 * Hand-kept, because nothing here may depend on a network call. To re-derive: take
 * `wrangler ai models list --json` filtered on the `function_calling` property, keep those whose
 * `wrangler ai models schema <model>` declares `tool_choice` under `input.oneOf[].properties`,
 * drive each through a two-turn tool loop to confirm it streams (nothing documents the stream
 * shape), and price it in `@rocketflare/kit-contracts/ai/pricing` from the catalog's own `price`
 * property — an unpriced model shows on the Usage page as an `unpricedCall`.
 */
export const WORKERS_AI_TOOL_CHOICE_MODELS = [
  WORKERS_AI_CHAT_MODEL,
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/zai-org/glm-5.3-flash',
  '@cf/deepseek-ai/deepseek-v4-flash-0731',
  '@cf/qwen/qwen3.8-27b',
  '@cf/nvidia/nemotron-3-120b-a12b',
  '@cf/moonshotai/kimi-k2.6',
  '@cf/moonshotai/kimi-k2.7-code',
  '@cf/deepseek-ai/deepseek-v4-pro-0813',
  '@cf/zai-org/glm-5.2',
  '@cf/zai-org/glm-5.3',
] as const

/**
 * What the Workers AI picker offers: the floor a fresh workspace runs on, then only frontier-class
 * models from the list above. Every one takes a real `tool_choice`, so the picker never recommends
 * a model the runtime can only ask; the smaller ones stay in the capability list, so a stored config
 * naming one still gets a real `tool_choice`.
 */
const WORKERS_AI_PICKER_MODELS: readonly string[] = [
  WORKERS_AI_CHAT_MODEL,
  '@cf/deepseek-ai/deepseek-v4-flash-0731',
  '@cf/moonshotai/kimi-k2.6',
  '@cf/moonshotai/kimi-k2.7-code',
  '@cf/deepseek-ai/deepseek-v4-pro-0813',
  '@cf/zai-org/glm-5.2',
  '@cf/zai-org/glm-5.3',
]

export const PROVIDERS: readonly ProviderInfo[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    scopes: ['chat'],
    needsApiKey: true,
    needsBaseUrl: false,
    supportsThinking: true,
    supportsServiceTier: true,
    defaultModel: DEFAULT_MODELS.anthropic,
    presets: [],
    suggestedModels: {
      // Cheapest first; checked 2026-12-19.
      chat: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2'],
      embeddings: [],
      decisions: [],
      rerank: [],
    },
  },
  {
    id: 'anthropic_compatible',
    name: 'Anthropic-compatible (Fireworks, Moonshot, …)',
    scopes: ['chat'],
    needsApiKey: true,
    needsBaseUrl: true,
    // Fireworks' GLM/Kimi models reason unless told not to — the disabled default is real money.
    supportsThinking: true,
    supportsServiceTier: true,
    defaultModel: DEFAULT_MODELS.anthropic_compatible,
    presets: presetsFor('anthropic_compatible'),
    suggestedModels: {
      // Fireworks serverless, frontier-class only, cheapest first; checked 2026-12-19 (each passed
      // a live tool loop). Availability varies by account, so the id stays editable.
      chat: [
        'accounts/fireworks/models/deepseek-v4p1-flash',
        'accounts/fireworks/models/kimi-k3',
        'accounts/fireworks/models/qwen4-max',
        'accounts/fireworks/models/kimi-k3p1-pro',
      ],
      embeddings: [],
      decisions: [],
      rerank: [],
    },
  },
  {
    id: 'openai',
    name: 'OpenAI',
    scopes: ['chat', 'embeddings'],
    needsApiKey: true,
    needsBaseUrl: false,
    // Off = the model's lowest `reasoning.effort`; on = its default. Older models take neither.
    supportsThinking: true,
    supportsServiceTier: false,
    defaultModel: DEFAULT_MODELS.openai,
    presets: [],
    suggestedModels: {
      // Served through the Responses API (`client.ts`): Chat Completions cannot call tools on
      // GPT-6 Astra / Sol, nor on Luna while it reasons. Cheapest first; checked 2026-12-19.
      chat: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra'],
      embeddings: ['text-embedding-3-small', 'text-embedding-3-large'],
      decisions: [],
      rerank: [],
    },
  },
  {
    // Also the provider of a RERANK row: any Cohere-style `POST {base}/rerank` behind a bearer key
    // (`rerank.ts` reads the request dialect — Cohere, Voyage, Fireworks — from the host).
    id: 'openai_compatible',
    name: 'OpenAI-compatible endpoint',
    scopes: ['chat', 'embeddings', 'rerank'],
    needsApiKey: true,
    needsBaseUrl: true,
    // Where the model has a control (Gemini on Google's endpoint, `reasoningControl`); any other
    // model has none, and the form offers no reasoning setting for it.
    supportsThinking: true,
    supportsServiceTier: false,
    defaultModel: DEFAULT_MODELS.openai_compatible,
    presets: presetsFor('openai_compatible'),
    suggestedModels: {
      chat: [],
      embeddings: [],
      decisions: [],
      // A Cohere-style `/rerank` endpoint (`presetsFor(…, 'rerank')`: Fireworks, Cohere, Voyage).
      rerank: ['fireworks/qwen3-reranker-8b', 'rerank-v3.5', 'rerank-2.5-lite'],
    },
  },
  {
    id: 'workers_ai',
    name: 'Cloudflare Workers AI',
    scopes: ['chat', 'embeddings', 'rerank'],
    needsApiKey: false,
    needsBaseUrl: false,
    // GLM 5.3 and its Flash alone (`reasoningControl`); any other model offers no reasoning setting.
    supportsThinking: true,
    supportsServiceTier: false,
    defaultModel: DEFAULT_MODELS.workers_ai,
    presets: [],
    // Workers AI ids are a closed catalog, so the picker offers the list and nothing else — unlike
    // a vendor endpoint, there is no "the id my account was given" case to leave room for.
    modelsFixed: true,
    suggestedModels: {
      // A subset of the capability list — see WORKERS_AI_PICKER_MODELS above.
      chat: WORKERS_AI_PICKER_MODELS,
      embeddings: ['@cf/baai/bge-m3', '@cf/baai/bge-large-en-v1.5'],
      decisions: [],
      rerank: [WORKERS_AI_RERANK_MODEL],
    },
  },
  {
    // Typed judgments with probabilities, never text — so `decisions` is its ONLY scope, and
    // `decisions` has no other provider (the chat-model fallback is implicit, not a row).
    id: 'typesafe',
    name: 'TypeSafe (Jev)',
    scopes: ['decisions'],
    needsApiKey: true,
    needsBaseUrl: false,
    supportsThinking: false,
    supportsServiceTier: false,
    defaultModel: DEFAULT_MODELS.typesafe,
    presets: [],
    suggestedModels: { chat: [], embeddings: [], decisions: ['jev-latest'], rerank: [] },
  },
]

export function providerInfo(id: AiProvider): ProviderInfo {
  const info = PROVIDERS.find(p => p.id === id)
  if (!info) throw new Error(`Unknown AI provider: ${id}`)
  return info
}

export const providersForScope = (scope: AiScope): ProviderInfo[] =>
  PROVIDERS.filter(p => p.scopes.includes(scope))

export const providerSupportsScope = (id: AiProvider, scope: AiScope): boolean =>
  providerInfo(id).scopes.includes(scope)

/** Default endpoint for providers that have one; `*_compatible` rows must carry their own. */
export const DEFAULT_BASE_URLS: Partial<Record<AiProvider, string>> = {
  openai: 'https://api.openai.com/v1',
}
