/**
 * The single read seam for "which AI client does this tenant get". Resolution order:
 *   chat:       tenant default `ai_configs(scope='chat')` → platform `ANTHROPIC_API_KEY` →
 *               `workers_ai` (`WORKERS_AI_CHAT_MODEL`) if `platform.ai` → 503
 *   embeddings: tenant default `ai_configs(scope='embeddings')` → `workers_ai` if `platform.ai` →
 *               `EMBEDDINGS_API_KEY` (OpenAI) → 503
 *   decisions:  tenant default `ai_configs(scope='decisions')` (TypeSafe) → platform
 *               `TYPESAFE_API_KEY` → Clef if `platform.ai` (`clefAnswers`) → the chat model on
 *               prompt key `agent-decide` (the uncalibrated `llm_self_report` fallback) → 503 from
 *               `resolveChat`
 *   rerank:     tenant default `ai_configs(scope='rerank')` (a Cohere-style `/rerank` endpoint
 *               as `openai_compatible`, or `workers_ai`) → `workers_ai` bge-reranker-base if
 *               `platform.ai` → null = no reranking (never a 503: search answers in fused order)
 * Credentials are decrypted here and nowhere else. `readiness()` mirrors both orders WITHOUT
 * building a client or throwing (the Home checklist must not turn a page load into a 503).
 * Feature code never queries `ai_configs`; the chat route, connection test and agents
 * all come through here — and tests mock this module (`vi.mock('@/api/services/ai/resolve')`).
 *
 * `promptKey` consults `agent_models` FIRST: an assignment for `(tenant, promptKey)`
 * names a specific chat config (`aiConfigId`, else the tenant default) and/or a model override; the
 * chain is then assignment → tenant default → platform → 503. Only chat is assignable — embeddings
 * feed a different client shape and no agent runs on them.
 */
import type {
  AiProvider,
  AiReadiness,
  AiScope,
  AiScopeReadiness,
} from '@rocketflare/kit-contracts/ai/config'
import {
  DEFAULT_MODELS,
  WORKERS_AI_CHAT_MODEL,
  WORKERS_AI_DECISION_MODEL,
  WORKERS_AI_RERANK_MODEL,
} from '@rocketflare/kit-contracts/ai/config'
import type { DecisionMethod } from '@rocketflare/kit-contracts/ai/internal/decisions'
import { priceFor } from '@rocketflare/kit-contracts/ai/pricing'
import type { PromptKey } from '@rocketflare/kit-contracts/ai/prompts'
import {
  forgetForRequest,
  invocationKey,
  rememberForRequest,
} from '@rocketflare/kit-core/db/internal/request-memo'
import {
  decrypt,
  requireEncryptionKey,
} from '@rocketflare/kit-core/identity/providers/internal/oauth-encryption'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import { and, eq } from 'drizzle-orm'
import { type AiConfig, platformChatModel } from '../../config'
import { createClefClient } from '../../decisions/clef'
import { createLlmDecisionClient } from '../../decisions/internal/llm'
import type { DecisionClient } from '../../decisions/types'
import { createTypesafeClient } from '../../decisions/typesafe'
import { type AgentModelRow, type AiConfigRow, agentModels, aiConfigs } from '../../schema'
import type { ChatClient, ChatParams, EmbeddingsClient, ModelPrivacy, SystemPrompt } from '../types'
import { createChatClient, createEmbeddingsClient, type FetchLike } from './client'
import type { AiInferenceDatabase } from './database'
import { AiNotConfiguredError } from './errors'
import { createRerankClient, createWorkersAiRerankClient, type RerankClient } from './rerank'

export interface ResolvedChat {
  client: ChatClient
  provider: AiProvider
  model: string
  /** `agent` = an `agent_models` assignment for `promptKey` decided the config and/or model. */
  source: 'tenant' | 'platform' | 'agent'
  /** The deployment pays for this call: the platform key, or the Workers AI binding. */
  billedToPlatform: boolean
  /** `cfg.AGENT_MAX_OUTPUT_TOKENS` — the per-call `max_tokens` consumers pass. */
  maxOutputTokens: number
  configId?: string
}

export interface ResolvedEmbeddings {
  client: EmbeddingsClient
  provider: AiProvider
  model: string
  source: 'tenant' | 'platform'
  configId?: string
}

export interface ResolvedDecisions {
  client: DecisionClient
  provider: AiProvider
  model: string
  method: DecisionMethod
  /** `fallback` = no decision model, so the chat model answers (uncalibrated). */
  source: 'tenant' | 'platform' | 'fallback'
  configId?: string
}

export interface ResolvedRerank {
  client: RerankClient
  provider: AiProvider
  model: string
  source: 'tenant' | 'platform'
  configId?: string
}

/** The prompt key the decisions fallback resolves its chat model and system prompt on. */
export const DECISIONS_FALLBACK_PROMPT_KEY = 'agent-decide'

export interface ResolveOptions {
  /** Per-agent config/model lookup keyed on the prompt registry (`agent_models`). Chat only. */
  promptKey?: PromptKey
  /**
   * Chat: the model the prompt's unit chose for the PLATFORM tier (`promptPlatformModel`, F87).
   * Used only when the call falls to the platform's own key, that tier's provider is the one named,
   * and no assignment names a model: a tenant's own row or an assignment always wins.
   */
  platformModel?: { readonly provider: AiProvider; readonly model: string }
  /**
   * Chat and the decisions chain: only a model the organisation configured (an `agent_models`
   * assignment's config or the default `ai_configs` row; for decisions, also its own `decisions`
   * row) — never `ANTHROPIC_API_KEY`, `TYPESAFE_API_KEY` or Workers AI. None → 503
   * `ai_not_configured`, `reason: 'require_configured'`.
   */
  requireConfigured?: boolean
  /**
   * Chat: `strict` refuses a chain that lands on Workers AI (503 `ai_not_configured`, `reason:
   * 'strict_privacy'`) rather than falling past it — the caller sees why before any call is made.
   */
  privacy?: ModelPrivacy
  /**
   * Chat: a cost cap the caller knows covers this call that the deployment's vars do not show (a
   * unit's own daily cap). Either one refuses an unpriced model the deployment pays for
   * ({@link costCapApplies}).
   */
  costCapped?: boolean
  /** Injected for tests. */
  fetch?: FetchLike
}

/**
 * Does a cost cap cover a chat call? Any of the deployment's daily caps (`CHAT_TENANT_DAILY_COST_USD`,
 * `CHAT_USER_DAILY_COST_USD`, `AGENT_TENANT_DAILY_COST_USD`, `KNOWLEDGE_TENANT_DAILY_COST_USD`), or
 * one the caller names (`costCapped`). A cap counts priced rows only, so a model the price table
 * cannot cost would never reach it.
 */
export function costCapApplies(
  cfg: Pick<
    AiConfig,
    | 'CHAT_TENANT_DAILY_COST_USD'
    | 'CHAT_USER_DAILY_COST_USD'
    | 'AGENT_TENANT_DAILY_COST_USD'
    | 'KNOWLEDGE_TENANT_DAILY_COST_USD'
  >,
  costCapped = false
): boolean {
  return (
    costCapped ||
    cfg.CHAT_TENANT_DAILY_COST_USD !== undefined ||
    cfg.CHAT_USER_DAILY_COST_USD !== undefined ||
    cfg.AGENT_TENANT_DAILY_COST_USD !== undefined ||
    cfg.KNOWLEDGE_TENANT_DAILY_COST_USD !== undefined
  )
}

/**
 * 503 `ai_not_configured`, `reason: 'unpriced_model'`, when the deployment pays for `model`, a
 * cost cap applies, and the price table cannot cost it. The chat twin of the agent meter's
 * `assertPriced`; a tenant's own key is its own spend and is never refused here.
 */
export function assertChatPriced(
  cfg: AiConfig,
  call: { provider: AiProvider; model: string; billedToPlatform: boolean },
  costCapped?: boolean
): void {
  if (unpricedUnderCap(cfg, call, costCapped)) {
    throw new AiNotConfiguredError('chat', 'unpriced_model')
  }
}

/** The test {@link assertChatPriced} throws on, for a caller that answers it its own way. */
export function unpricedUnderCap(
  cfg: AiConfig,
  call: { provider: AiProvider; model: string; billedToPlatform: boolean },
  costCapped?: boolean
): boolean {
  return (
    call.billedToPlatform &&
    costCapApplies(cfg, costCapped) &&
    priceFor(call.provider, call.model) === null
  )
}

/**
 * The invocation-memo key of one of the organisation's AI rows (`ai_configs`, `agent_models`).
 * Every read below is remembered for the invocation (`db/internal/request-memo.ts` in kit-core),
 * and every write to either table forgets the organisation's (`forgetAiResolution`).
 */
const aiKey = (tenantId: string, fact: string) => invocationKey(tenantId, `ai:${fact}`)

/** Forget what this invocation remembered of the organisation's AI rows: every save and delete. */
export function forgetAiResolution(db: object, tenantId: string): void {
  forgetForRequest(db, aiKey(tenantId, ''))
}

/**
 * The tenant's default row for a scope (the partial unique index guarantees at most one). Every
 * scope's is read in one statement, served by that index: one piece of work usually asks for several.
 */
export async function findDefaultConfig(
  db: AiInferenceDatabase,
  tenantId: string,
  scope: AiScope
): Promise<AiConfigRow | undefined> {
  const defaults = await rememberForRequest(db, aiKey(tenantId, 'defaults'), () =>
    db.query.aiConfigs.findMany({
      where: and(eq(aiConfigs.tenantId, tenantId), eq(aiConfigs.isDefault, true)),
    })
  )
  return defaults.find(row => row.scope === scope)
}

/** The `agent_models` assignment for a prompt key, or null (= tenant default). */
export async function findAgentModel(
  db: AiInferenceDatabase,
  tenantId: string,
  promptKey: PromptKey
): Promise<AgentModelRow | null> {
  return rememberForRequest(db, aiKey(tenantId, `agent-model:${promptKey}`), async () => {
    const row = await db.query.agentModels.findFirst({
      where: and(eq(agentModels.tenantId, tenantId), eq(agentModels.promptKey, promptKey)),
    })
    return row ?? null
  })
}

/** A tenant's chat config by id — tenant-scoped so a foreign id reads as "not found". */
export async function findChatConfigById(
  db: AiInferenceDatabase,
  tenantId: string,
  id: string
): Promise<AiConfigRow | undefined> {
  return rememberForRequest(db, aiKey(tenantId, `config:${id}`), () =>
    db.query.aiConfigs.findFirst({
      where: and(
        eq(aiConfigs.tenantId, tenantId),
        eq(aiConfigs.id, id),
        eq(aiConfigs.scope, 'chat')
      ),
    })
  )
}

/**
 * What `resolveChat` will use for a prompt key, BEFORE building a client: the assignment (if any),
 * the config row it lands on (tenant default when the assignment names none) and the model.
 * `config: undefined` means the platform key is next in line. Shared by `resolveChat` and the
 * agent-models settings list so the two can never disagree. The assignment and the default are
 * read together; a pinned config is the one read after them.
 */
export async function planChat(
  db: AiInferenceDatabase,
  tenantId: string,
  promptKey?: PromptKey
): Promise<{ assignment: AgentModelRow | null; config: AiConfigRow | undefined; model?: string }> {
  const [assignment, defaultConfig] = await Promise.all([
    promptKey ? findAgentModel(db, tenantId, promptKey) : null,
    findDefaultConfig(db, tenantId, 'chat'),
  ])
  const config = assignment?.aiConfigId
    ? await findChatConfigById(db, tenantId, assignment.aiConfigId)
    : defaultConfig
  return { assignment, config, model: assignment?.model ?? undefined }
}

/**
 * The provider and model `resolveChat` would use, building no client; null when nothing answers.
 * `platformModel` as in `ResolveOptions`.
 */
export async function plannedChatModel(
  db: AiInferenceDatabase,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  tenantId: string,
  options: Pick<ResolveOptions, 'promptKey' | 'platformModel'>
): Promise<{ provider: AiProvider; model: string } | null> {
  const { config, model } = await planChat(db, tenantId, options.promptKey)
  if (config) return { provider: config.provider, model: model ?? config.model }
  const fallback = platformChat(cfg, platform)
  if (!fallback) return null
  return {
    provider: fallback.provider,
    model: model ?? platformTierModel(fallback, options.platformModel),
  }
}

/** The platform tier's model for one prompt: its own choice on this provider, else the tier's. */
export function platformTierModel(
  tier: Pick<PlatformChat, 'provider' | 'model'>,
  own: ResolveOptions['platformModel']
): string {
  return own?.provider === tier.provider ? own.model : tier.model
}

/** Decrypt a row's credential (null for key-less providers). The ONLY place `apiKeyEnc` is read. */
export async function credentialOf(
  row: Pick<AiConfigRow, 'apiKeyEnc'>,
  cfg: AiConfig
): Promise<string | null> {
  if (!row.apiKeyEnc) return null
  return decrypt(row.apiKeyEnc, requireEncryptionKey(cfg))
}

/** Build a chat client from ONE config row — exported for the connection test, which probes a named row. */
export async function chatClientFromRow(
  row: AiConfigRow,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  fetchImpl?: FetchLike
): Promise<ChatClient> {
  return createChatClient({
    provider: row.provider,
    apiKey: await credentialOf(row, cfg),
    baseUrl: row.baseUrl,
    defaults: { serviceTier: row.serviceTier, thinking: row.thinking },
    ai: platform.ai,
    fetch: fetchImpl,
    imageMaxBytes: cfg.AI_IMAGE_MAX_BYTES,
    imageMaxTotalBytes: cfg.AI_IMAGE_MAX_TOTAL_BYTES,
  })
}

/** The platform chat tier that answers when a tenant has no chat row, or null when none exists. */
export interface PlatformChat {
  provider: AiProvider
  model: string
  build: (fetchImpl?: FetchLike) => ChatClient
}

/**
 * Platform order: the operator's `ANTHROPIC_API_KEY` (a deliberate choice) → `platform.ai`
 * (zero key, billed to the Cloudflare account) → nothing. The ONE definition `resolveChat`,
 * `readiness` and the agent-models list all read, so the three can never disagree.
 */
export function platformChat(cfg: AiConfig, platform: Pick<Platform, 'ai'>): PlatformChat | null {
  if (cfg.ANTHROPIC_API_KEY) {
    const apiKey = cfg.ANTHROPIC_API_KEY
    return {
      provider: 'anthropic',
      model: platformChatModel(cfg),
      build: fetchImpl =>
        createChatClient({
          provider: 'anthropic',
          apiKey,
          fetch: fetchImpl,
          imageMaxBytes: cfg.AI_IMAGE_MAX_BYTES,
          imageMaxTotalBytes: cfg.AI_IMAGE_MAX_TOTAL_BYTES,
        }),
    }
  }
  if (platform.ai) {
    const ai = platform.ai
    return {
      provider: 'workers_ai',
      model: WORKERS_AI_CHAT_MODEL,
      build: () =>
        createChatClient({
          provider: 'workers_ai',
          ai,
          imageMaxBytes: cfg.AI_IMAGE_MAX_BYTES,
          imageMaxTotalBytes: cfg.AI_IMAGE_MAX_TOTAL_BYTES,
        }),
    }
  }
  return null
}

export async function embeddingsClientFromRow(
  row: AiConfigRow,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  fetchImpl?: FetchLike
): Promise<EmbeddingsClient> {
  return createEmbeddingsClient({
    provider: row.provider,
    model: row.model,
    apiKey: await credentialOf(row, cfg),
    baseUrl: row.baseUrl,
    ai: platform.ai,
    fetch: fetchImpl,
  })
}

/**
 * Build a reranker from ONE config row — the connection test probes through it. `workers_ai` is
 * the binding (no key); every other provider is a Cohere-style `POST {base}/rerank` behind the
 * row's bearer key, its dialect read from the base URL's host.
 */
export async function rerankClientFromRow(
  row: AiConfigRow,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  fetchImpl?: FetchLike
): Promise<RerankClient> {
  if (row.provider === 'workers_ai') {
    return createWorkersAiRerankClient({ ai: platform.ai, model: row.model })
  }
  return createRerankClient({
    baseUrl: row.baseUrl,
    model: row.model,
    apiKey: await credentialOf(row, cfg),
    fetch: fetchImpl,
  })
}

/**
 * The reranker knowledge search uses, or null — no reranking, the fused order stands, exactly as
 * before rerank existed. Never throws for "not configured": reranking is an improvement, never a
 * requirement. Order: the tenant's default `rerank` row → Workers AI's bge-reranker-base when the
 * the platform has hosted models (`platform.ai`) → null.
 */
export async function resolveRerank(
  db: AiInferenceDatabase,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  tenantId: string,
  options: Pick<ResolveOptions, 'fetch'> = {}
): Promise<ResolvedRerank | null> {
  const row = await findDefaultConfig(db, tenantId, 'rerank')
  if (row) {
    return {
      client: await rerankClientFromRow(row, cfg, platform, options.fetch),
      provider: row.provider,
      model: row.model,
      source: 'tenant',
      configId: row.id,
    }
  }
  if (platform.ai) {
    return {
      client: createWorkersAiRerankClient({ ai: platform.ai }),
      provider: 'workers_ai',
      model: WORKERS_AI_RERANK_MODEL,
      source: 'platform',
    }
  }
  return null
}

/** Build a decisions client from ONE config row (TypeSafe) — the connection test probes through it. */
export async function decisionsClientFromRow(
  row: AiConfigRow,
  cfg: AiConfig,
  fetchImpl?: FetchLike
): Promise<DecisionClient> {
  const apiKey = await credentialOf(row, cfg)
  if (row.provider !== 'typesafe' || !apiKey) {
    throw new Error(`ai_configs row ${row.id} is not a usable decisions provider`)
  }
  return createTypesafeClient({ apiKey, baseUrl: row.baseUrl, fetch: fetchImpl })
}

/**
 * The client behind `ctx.decide`. `fallbackSystem` is the resolved `agent-decide` prompt —
 * the caller resolves it (prompts are read through `resolvePrompt`, which this module does not
 * import) and it is used only when the chain lands on the chat model.
 */
export async function resolveDecisions(
  db: AiInferenceDatabase,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  tenantId: string,
  options: ResolveDecisionsOptions
): Promise<ResolvedDecisions> {
  if (decisionsOverride) return decisionsOverride(tenantId, options)
  return resolveDecisionsFromConfig(db, cfg, platform, tenantId, options)
}

/** What a test answers `resolveDecisions` with (`overrideResolveDecisionsForTests`). */
export type ResolveDecisionsOverride = (
  tenantId: string,
  options: ResolveDecisionsOptions
) => Promise<ResolvedDecisions>

let decisionsOverride: ResolveDecisionsOverride | null = null

/**
 * **Tests only.** Answers every `resolveDecisions` call from `fn` until it is reset with `null` —
 * the decisions twin of `overrideResolveChatForTests`, reset by `packages/kit-testkit/src/setup/api-setup.ts` after every
 * file. Nothing in `src/` calls it.
 */
export function overrideResolveDecisionsForTests(fn: ResolveDecisionsOverride | null): void {
  decisionsOverride = fn
}

export type ResolveDecisionsOptions = ResolveOptions & {
  fallbackSystem: SystemPrompt
  /**
   * The prompt key the chat fallback resolves its model on (`agent_models` pins apply) —
   * `DECISIONS_FALLBACK_PROMPT_KEY` unless a caller has its own (knowledge facts: `knowledge-decide`).
   */
  fallbackPromptKey?: PromptKey
  /**
   * Wraps the fallback's chat client — the runtime traces and METERS it, so every call is a
   * span and an `ai_usage` row. `chat` is the `agent-decide` resolution: whether THAT model is
   * billed to the deployment, which need not match the agent's own chat model.
   */
  wrapChat?: (
    client: ChatClient,
    chat: { provider: AiProvider; billedToPlatform: boolean }
  ) => ChatClient
}

/**
 * May Clef answer? Never where the call asks for what the platform's Workers AI is not: a model the
 * organisation configured (`requireConfigured`), or strict privacy, which chat refuses it for too.
 */
function clefAnswers(
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  options: Pick<ResolveOptions, 'requireConfigured' | 'privacy'> = {}
): boolean {
  return (
    platform.ai !== null &&
    cfg.PLATFORM_DECISIONS_ENGINE === 'clef' &&
    !options.requireConfigured &&
    options.privacy !== 'strict'
  )
}

async function resolveDecisionsFromConfig(
  db: AiInferenceDatabase,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  tenantId: string,
  options: ResolveDecisionsOptions
): Promise<ResolvedDecisions> {
  const row = await findDefaultConfig(db, tenantId, 'decisions')
  if (row) {
    return {
      client: await decisionsClientFromRow(row, cfg, options.fetch),
      provider: row.provider,
      model: row.model,
      method: 'typesafe',
      source: 'tenant',
      configId: row.id,
    }
  }
  // The platform key is the deployment's, never the organisation's own choice.
  if (cfg.TYPESAFE_API_KEY && !options.requireConfigured) {
    return {
      client: createTypesafeClient({ apiKey: cfg.TYPESAFE_API_KEY, fetch: options.fetch }),
      provider: 'typesafe',
      model: DEFAULT_MODELS.typesafe,
      method: 'typesafe',
      source: 'platform',
    }
  }
  const promptKey = options.fallbackPromptKey ?? DECISIONS_FALLBACK_PROMPT_KEY
  // A model the organisation assigned to this prompt is its own choice, so it beats Clef.
  if (
    platform.ai &&
    clefAnswers(cfg, platform, options) &&
    !(await findAgentModel(db, tenantId, promptKey))
  ) {
    return {
      client: createClefClient({ ai: platform.ai }),
      provider: 'workers_ai',
      model: WORKERS_AI_DECISION_MODEL,
      method: 'clef',
      source: 'platform',
    }
  }
  const chat = await resolveChatFromConfig(db, cfg, platform, tenantId, {
    promptKey,
    fetch: options.fetch,
    requireConfigured: options.requireConfigured,
    privacy: options.privacy,
  })
  return {
    client: createLlmDecisionClient({
      chat: options.wrapChat
        ? options.wrapChat(chat.client, {
            provider: chat.provider,
            billedToPlatform: chat.billedToPlatform,
          })
        : chat.client,
      system: options.fallbackSystem,
    }),
    provider: chat.provider,
    model: chat.model,
    method: 'llm_self_report',
    source: 'fallback',
    configId: chat.configId,
  }
}

/** What a test answers `resolveChat` with (`overrideResolveChatForTests`). */
export type ResolveChatOverride = (
  tenantId: string,
  options: ResolveOptions
) => Promise<ResolvedChat>

let chatOverride: ResolveChatOverride | null = null

/**
 * **Tests only.** Answers every `resolveChat` call from `fn` until it is reset with `null`, so a
 * test can hand the code under test a fake chat client without `vi.mock`, and its file can share
 * the `api` project's module registry. `packages/kit-testkit/src/setup/api-setup.ts` resets it after every file. Calls
 * inside this module (the decisions fallback) still resolve for real, as they did under a mock.
 * Nothing in `src/` calls it.
 */
export function overrideResolveChatForTests(fn: ResolveChatOverride | null): void {
  chatOverride = fn
}

export async function resolveChat(
  db: AiInferenceDatabase,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  tenantId: string,
  options: ResolveOptions = {}
): Promise<ResolvedChat> {
  if (chatOverride) return chatOverride(tenantId, options)
  return resolveChatFromConfig(db, cfg, platform, tenantId, options)
}

async function resolveChatFromConfig(
  db: AiInferenceDatabase,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  tenantId: string,
  options: ResolveOptions
): Promise<ResolvedChat> {
  const {
    assignment,
    config: row,
    model: override,
  } = await planChat(db, tenantId, options.promptKey)
  const source = assignment ? 'agent' : 'tenant'
  if (row) {
    if (options.privacy === 'strict' && row.provider === 'workers_ai') {
      throw new AiNotConfiguredError('chat', 'strict_privacy')
    }
    const model = override ?? row.model
    const billedToPlatform = row.provider === 'workers_ai'
    assertChatPriced(cfg, { provider: row.provider, model, billedToPlatform }, options.costCapped)
    return {
      client: guardModelCalls(await chatClientFromRow(row, cfg, platform, options.fetch), true),
      provider: row.provider,
      model,
      source,
      billedToPlatform,
      maxOutputTokens: cfg.AGENT_MAX_OUTPUT_TOKENS,
      configId: row.id,
    }
  }
  const fallback = platformChat(cfg, platform)
  if (fallback && options.requireConfigured) {
    throw new AiNotConfiguredError('chat', 'require_configured')
  }
  if (fallback) {
    if (options.privacy === 'strict' && fallback.provider === 'workers_ai') {
      throw new AiNotConfiguredError('chat', 'strict_privacy')
    }
    const model = override ?? platformTierModel(fallback, options.platformModel)
    assertChatPriced(
      cfg,
      { provider: fallback.provider, model, billedToPlatform: true },
      options.costCapped
    )
    return {
      client: guardModelCalls(fallback.build(options.fetch), false),
      provider: fallback.provider,
      model,
      source: assignment ? 'agent' : 'platform',
      billedToPlatform: true,
      maxOutputTokens: cfg.AGENT_MAX_OUTPUT_TOKENS,
    }
  }
  throw new AiNotConfiguredError('chat')
}

/**
 * The client `resolveChat` hands out: each call's `requireConfigured` is checked against where the
 * client came from (`configured`: an organisation's row, not the platform tier), so a loop or a
 * structured call that asks for it on an already-resolved client is refused the same way the
 * resolver refuses — 503 `ai_not_configured`, `reason: 'require_configured'`, before any request.
 */
function guardModelCalls(client: ChatClient, configured: boolean): ChatClient {
  if (configured) return client
  const check = (params: ChatParams) => {
    if (params.requireConfigured) throw new AiNotConfiguredError('chat', 'require_configured')
  }
  return {
    provider: client.provider,
    ...(client.countTokens && { countTokens: client.countTokens.bind(client) }),
    complete: async params => {
      check(params)
      return client.complete(params)
    },
    async *stream(params) {
      check(params)
      yield* client.stream(params)
    },
  }
}

export async function resolveEmbeddings(
  db: AiInferenceDatabase,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  tenantId: string,
  options: ResolveOptions = {}
): Promise<ResolvedEmbeddings> {
  const row = await findDefaultConfig(db, tenantId, 'embeddings')
  if (row) {
    return {
      client: await embeddingsClientFromRow(row, cfg, platform, options.fetch),
      provider: row.provider,
      model: row.model,
      source: 'tenant',
      configId: row.id,
    }
  }
  if (platform.ai) {
    const model = DEFAULT_MODELS.workers_ai
    return {
      client: createEmbeddingsClient({ provider: 'workers_ai', model, ai: platform.ai }),
      provider: 'workers_ai',
      model,
      source: 'platform',
    }
  }
  if (cfg.EMBEDDINGS_API_KEY) {
    const model = DEFAULT_MODELS.openai
    return {
      client: createEmbeddingsClient({
        provider: 'openai',
        model,
        apiKey: cfg.EMBEDDINGS_API_KEY,
        fetch: options.fetch,
      }),
      provider: 'openai',
      model,
      source: 'platform',
    }
  }
  throw new AiNotConfiguredError('embeddings')
}

/** The platform embedder — never a tenant's row. */
export interface ResolvedPlatformEmbeddings extends ResolvedEmbeddings {
  source: 'platform'
}

/**
 * The PLATFORM embeddings tier alone, never a tenant's row — for the tenant-less PLATFORM corpus
 * (`documents.tenant_id` null: a plugin's user guide), whose vectors must come from ONE model
 * whichever tenant writes or asks, or a query embedded by tenant A's provider is compared with
 * passages embedded by another. Order: the operator's `EMBEDDINGS_API_KEY` (a deliberate choice)
 * → `platform.ai` (Workers AI, zero key) → null. Null means platform documents can be neither
 * written (`ingestPlatformDocument` refuses) nor searched semantically (`semantic: 'unavailable'`).
 *
 * The order is the reverse of `resolveEmbeddings`' platform fallback (binding first) on purpose:
 * that one is a tenant's free floor, this one is an operator's corpus, and an operator who set a
 * key meant it.
 */
export function resolvePlatformEmbeddings(
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  options: Pick<ResolveOptions, 'fetch'> = {}
): ResolvedPlatformEmbeddings | null {
  if (cfg.EMBEDDINGS_API_KEY) {
    const model = DEFAULT_MODELS.openai
    return {
      client: createEmbeddingsClient({
        provider: 'openai',
        model,
        apiKey: cfg.EMBEDDINGS_API_KEY,
        fetch: options.fetch,
      }),
      provider: 'openai',
      model,
      source: 'platform',
    }
  }
  if (platform.ai) {
    const model = DEFAULT_MODELS.workers_ai
    return {
      client: createEmbeddingsClient({ provider: 'workers_ai', model, ai: platform.ai }),
      provider: 'workers_ai',
      model,
      source: 'platform',
    }
  }
  return null
}

/** What `resolveEmbeddings` would pick for a tenant whose default row is `row` — no client, no throw. */
function embeddingsReadiness(
  row: AiConfigRow | undefined,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>
): AiScopeReadiness {
  if (row) return { ready: true, source: 'tenant', provider: row.provider, model: row.model }
  if (platform.ai) {
    return {
      ready: true,
      source: 'platform',
      provider: 'workers_ai',
      model: DEFAULT_MODELS.workers_ai,
    }
  }
  if (cfg.EMBEDDINGS_API_KEY) {
    return { ready: true, source: 'platform', provider: 'openai', model: DEFAULT_MODELS.openai }
  }
  return { ready: false, source: 'none' }
}

/**
 * The embeddings MODEL a tenant resolves to today, or null when none would — the same chain as
 * `resolveEmbeddings`, without building a client or decrypting a key. What the stale-embeddings
 * count compares chunks against, and what `models/configs.ts` compares before and after a save.
 */
export async function resolveEmbeddingsModel(
  db: AiInferenceDatabase,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  tenantId: string
): Promise<string | null> {
  const row = await findDefaultConfig(db, tenantId, 'embeddings')
  return embeddingsReadiness(row, cfg, platform).model ?? null
}

/** What the four resolvers WOULD pick — no client is built, no credential decrypted, nothing thrown. */
export async function readiness(
  db: AiInferenceDatabase,
  cfg: AiConfig,
  platform: Pick<Platform, 'ai'>,
  tenantId: string
): Promise<AiReadiness> {
  const [chatRow, embRow, decisionsRow, rerankRow] = await Promise.all([
    findDefaultConfig(db, tenantId, 'chat'),
    findDefaultConfig(db, tenantId, 'embeddings'),
    findDefaultConfig(db, tenantId, 'decisions'),
    findDefaultConfig(db, tenantId, 'rerank'),
  ])
  const none: AiScopeReadiness = { ready: false, source: 'none' }
  const fallback = platformChat(cfg, platform)
  const chat: AiScopeReadiness = chatRow
    ? { ready: true, source: 'tenant', provider: chatRow.provider, model: chatRow.model }
    : fallback
      ? { ready: true, source: 'platform', provider: fallback.provider, model: fallback.model }
      : none
  const embeddings = embeddingsReadiness(embRow, cfg, platform)
  const decisions: AiScopeReadiness = decisionsRow
    ? { ready: true, source: 'tenant', provider: decisionsRow.provider, model: decisionsRow.model }
    : cfg.TYPESAFE_API_KEY
      ? { ready: true, source: 'platform', provider: 'typesafe', model: DEFAULT_MODELS.typesafe }
      : clefAnswers(cfg, platform)
        ? {
            ready: true,
            source: 'platform',
            provider: 'workers_ai',
            model: WORKERS_AI_DECISION_MODEL,
          }
        : chat.ready
          ? { ready: true, source: 'fallback', provider: chat.provider, model: chat.model }
          : none
  const rerank: AiScopeReadiness = rerankRow
    ? { ready: true, source: 'tenant', provider: rerankRow.provider, model: rerankRow.model }
    : platform.ai
      ? { ready: true, source: 'platform', provider: 'workers_ai', model: WORKERS_AI_RERANK_MODEL }
      : none
  return { chat, embeddings, decisions, rerank }
}
