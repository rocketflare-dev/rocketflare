/**
 * A tenant's AI providers (`ai_configs`) as a person administers them — everything
 * `routes/ai-config.ts` answers. Each entry point asserts its own CASL action from the
 * `auth.ability` it is handed, before any query: `read AiConfig` (every member: the list shows what
 * will answer them, not how to change it) for the list, the catalog and readiness; `manage
 * AiConfig` (admin+) for the connection test, a save and a delete.
 *
 * **A credential never comes back out.** It is encrypted on the way in, and a row leaves as
 * `toAiConfig` — `hasCredential`, never the key. A save that omits `apiKey` keeps the stored key
 * ONLY while the provider and the normalised endpoint are unchanged (`keepsStoredKey`), decided on
 * the row the save overwrites, read `FOR UPDATE` inside the save's transaction; otherwise a
 * provider that needs a key answers 400 `api_key_required`, and one that needs none drops it.
 * `isDefault` swaps the scope's default inside the same transaction (clear-others-then-set — the
 * partial unique index rejects the reverse order), and the first row in a scope is always made
 * default. A save or delete that changes which EMBEDDINGS model the tenant resolves calls every
 * unit's `onEmbeddingsModelChanged` once it has committed (the knowledge unit's enqueues a
 * `document.reembed`, and the save still succeeds when it cannot); with no such unit registered
 * there is nothing embedded to redo.
 */
import {
  type AiConfig,
  type AiReadiness,
  type AiScope,
  aiReadinessSchema,
  type ChatReadiness,
  chatReadinessSchema,
  sameAiEndpoint,
  type TestAiConfigRequest,
  type UpsertAiConfigRequest,
} from '@rocketflare/kit-contracts/ai/config'
import { reasoningControl, thinkingIssue } from '@rocketflare/kit-contracts/ai/internal/models'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { asAppDatabase, type Database } from '@rocketflare/kit-core/db/client'
import { BadRequestError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import {
  enforceRateLimit,
  RATE_LIMITS_PER_MINUTE,
} from '@rocketflare/kit-core/http/middleware/rate-limit'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import {
  encrypt,
  requireEncryptionKey,
} from '@rocketflare/kit-core/identity/providers/internal/oauth-encryption'
import type { ValidatedJobs } from '@rocketflare/kit-core/jobs/internal/producer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { assertCan, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import type { Platform, RateLimiter } from '@rocketflare/kit-core/platform/types'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { and, eq, ne } from 'drizzle-orm'
import { type AiConfig as KitAiConfig, platformChatModel } from '../config'
import { testConfig } from './connection-test'
import type { AiInferenceDatabase } from './internal/database'
import { forgetAiResolution, readiness, resolveEmbeddingsModel } from './internal/resolve'
import { PROVIDERS, providerInfo, providerSupportsScope } from './providers'
import { type AiConfigRow, aiConfigs } from './tables/ai-configs'

/** Who acts, in which tenant. `tenantId` is the auth context's, never the request's. */
export interface AiConfigScope {
  db: AiInferenceDatabase
  tenantId: string
  /** Only its `ability` (asserted) and, for a write's activity row, `user.id` are read. */
  auth: Pick<AuthContext, 'ability' | 'actor'> & { user: { id: string } }
}

/** A read or probe that resolves through config and `platform.ai`. */
interface AiConfigResolveDeps extends AiConfigScope {
  cfg: KitAiConfig
  platform: Pick<Platform, 'ai'>
}

/**
 * A save or delete: the activity `defer`, the app's units (whose `onEmbeddingsModelChanged` runs
 * after an embeddings change), a logger for a follow-on that could not be enqueued, the queue.
 */
interface AiConfigWriteDeps extends AiConfigResolveDeps {
  defer: Defer
  /** The app's units (`unitsOf(c)`): required, so a caller cannot silently skip their hooks. */
  units: readonly CoreUnit[]
  logger: Pick<Logger, 'warn'>
  jobs: ValidatedJobs | undefined | null
}

/** What a unit's {@link EmbeddingsModelChangeUnit.onEmbeddingsModelChanged} is handed. */
export interface EmbeddingsModelChange {
  /** The caller's handle, as the app's whole database: a unit reads its own tables through it. */
  db: Database
  cfg: KitAiConfig
  platform: Pick<Platform, 'ai'>
  logger: Pick<Logger, 'warn'>
  jobs: ValidatedJobs | undefined | null
  tenantId: string
  /** The embeddings model the tenant resolved before the change (null: none). */
  before: string | null
}

/**
 * A unit that redoes work when a tenant's embeddings model changes (the knowledge unit: the
 * re-embed). Called after the save or delete has committed, in unit order; a throw fails the
 * request, so a hook that may fail on a queue catches and logs, as the re-embed does.
 */
export interface EmbeddingsModelChangeUnit {
  onEmbeddingsModelChanged?(change: EmbeddingsModelChange): Promise<void>
}

/** Every registered unit's {@link EmbeddingsModelChangeUnit.onEmbeddingsModelChanged}, in order. */
async function embeddingsModelChanged(
  units: readonly CoreUnit[],
  change: EmbeddingsModelChange
): Promise<void> {
  for (const unit of units as readonly (CoreUnit & EmbeddingsModelChangeUnit)[]) {
    await unit.onEmbeddingsModelChanged?.(change)
  }
}

/** The row as it may leave the server: `hasCredential`, never the encrypted key. */
function toAiConfig(row: AiConfigRow): AiConfig {
  return {
    id: row.id,
    tenantId: row.tenantId,
    scope: row.scope,
    provider: row.provider,
    label: row.label,
    baseUrl: row.baseUrl,
    model: row.model,
    isDefault: row.isDefault,
    hasCredential: row.apiKeyEnc !== null,
    thinking: row.thinking,
    serviceTier: row.serviceTier,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * A stored credential belongs to the provider and the endpoint it was entered for: it is never sent
 * anywhere the person who entered it did not choose, so changing either needs the key again.
 */
function keepsStoredKey(existing: AiConfigRow | undefined, body: UpsertAiConfigRequest): boolean {
  if (!existing?.apiKeyEnc) return false
  return existing.provider === body.provider && sameAiEndpoint(existing.baseUrl, body.baseUrl)
}

/** Provider × scope × field rules the contract alone cannot express. */
function validateUpsert(body: UpsertAiConfigRequest, existing: AiConfigRow | undefined): void {
  const info = providerInfo(body.provider)
  if (!providerSupportsScope(body.provider, body.scope)) {
    throw new BadRequestError(
      `${info.name} has no ${body.scope} adapter`,
      'provider_scope_unsupported'
    )
  }
  if (info.needsBaseUrl && !body.baseUrl) {
    throw new BadRequestError(`${info.name} requires a base URL`, 'base_url_required')
  }
  // A key is required unless the row already holds one for this provider and endpoint.
  if (info.needsApiKey && !body.apiKey && !keepsStoredKey(existing, body)) {
    throw new BadRequestError(`${info.name} requires an API key`, 'api_key_required')
  }
  // What thinking means is per MODEL (`@rocketflare/kit-contracts/ai/internal/models`): a budget
  // only where the model takes one (Claude ≤ 4.5, compatible vendors); adaptive and effort models
  // take a switch.
  const issue = thinkingIssue(body.provider, body.model, info.supportsThinking, body.thinking)
  if (issue === 'unsupported') {
    throw new BadRequestError(
      `${info.name} · ${body.model} has no thinking control`,
      'thinking_unsupported'
    )
  }
  if (issue === 'level_unavailable') {
    throw new BadRequestError(
      `${body.model} does not offer reasoning level ${body.thinking?.level}`,
      'thinking_level_unavailable'
    )
  }
  if (issue === 'budget_too_large') {
    throw new BadRequestError(
      `${body.model} takes a reasoning budget of at most ${reasoningControl(body.provider, body.model).maxBudget} tokens`,
      'thinking_budget_too_large'
    )
  }
  if (issue === 'budget_required') {
    throw new BadRequestError(
      'Enabling thinking needs a budgetTokens value',
      'thinking_budget_required'
    )
  }
  if (body.serviceTier && !info.supportsServiceTier) {
    throw new BadRequestError(
      `${info.name} does not offer service tiers`,
      'service_tier_unsupported'
    )
  }
}

/** Make `id` the sole default for its scope. Clears the others FIRST (partial unique index). */
async function makeDefault(
  tx: AiInferenceDatabase,
  tenantId: string,
  scope: AiScope,
  id: string
): Promise<void> {
  await tx
    .update(aiConfigs)
    .set({ isDefault: false })
    .where(and(eq(aiConfigs.tenantId, tenantId), eq(aiConfigs.scope, scope), ne(aiConfigs.id, id)))
  await tx
    .update(aiConfigs)
    .set({ isDefault: true })
    .where(and(eq(aiConfigs.tenantId, tenantId), eq(aiConfigs.id, id)))
}

/** The row a save would overwrite, locked until the transaction ends (none yet → undefined). */
async function lockConfig(
  tx: AiInferenceDatabase,
  tenantId: string,
  scope: AiScope,
  label: string
): Promise<AiConfigRow | undefined> {
  const [row] = await tx
    .select()
    .from(aiConfigs)
    .where(
      and(eq(aiConfigs.tenantId, tenantId), eq(aiConfigs.scope, scope), eq(aiConfigs.label, label))
    )
    .for('update')
  return row
}

async function hasDefault(
  tx: AiInferenceDatabase,
  tenantId: string,
  scope: AiScope
): Promise<boolean> {
  const row = await tx.query.aiConfigs.findFirst({
    columns: { id: true },
    where: and(
      eq(aiConfigs.tenantId, tenantId),
      eq(aiConfigs.scope, scope),
      eq(aiConfigs.isDefault, true)
    ),
  })
  return Boolean(row)
}

// ---- reads (read AiConfig) ------------------------------------------------------------------------

/** The tenant's configs by scope then label, keys redacted (`GET /`). `read AiConfig`. */
export async function listAiConfigs(
  scope: AiConfigScope
): Promise<{ items: AiConfig[]; total: number }> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'read', 'AiConfig')
  const rows = await db.query.aiConfigs.findMany({
    where: eq(aiConfigs.tenantId, tenantId),
    orderBy: (t, { asc }) => [asc(t.scope), asc(t.label)],
  })
  return { items: rows.map(toAiConfig), total: rows.length }
}

/**
 * The static catalog for the settings form (`GET /providers`): what each provider needs, presets,
 * suggested models, and the deployment's default output cap. `read AiConfig`.
 */
export function aiProviderCatalog(
  auth: Pick<AuthContext, 'ability'>,
  cfg: Pick<KitAiConfig, 'AGENT_MAX_OUTPUT_TOKENS' | 'AI_PLATFORM_CHAT_MODEL'>
) {
  assertCan(auth.ability, 'read', 'AiConfig')
  // A new Anthropic config is offered the model the platform tier runs (`platformChatModel`).
  const anthropic = platformChatModel(cfg)
  const items = PROVIDERS.map(p => (p.id === 'anthropic' ? { ...p, defaultModel: anthropic } : p))
  return { items, defaultMaxOutputTokens: cfg.AGENT_MAX_OUTPUT_TOKENS }
}

/** What the resolvers WOULD pick (`GET /readiness`) — no client, no decrypt, no 503. `read`. */
export async function aiReadinessFor(deps: AiConfigResolveDeps): Promise<AiReadiness> {
  const { db, cfg, platform, tenantId, auth } = deps
  assertCan(auth.ability, 'read', 'AiConfig')
  return aiReadinessSchema.parse(await readiness(db, cfg, platform, tenantId))
}

/**
 * Whether chat can answer (`GET /readiness/chat`): the chat scope's `ready` alone, for whoever may
 * start a conversation (`create Conversation`) — the chat page's question, which must not need the
 * AI settings' `read AiConfig`.
 */
export async function chatReadinessFor(deps: AiConfigResolveDeps): Promise<ChatReadiness> {
  const { db, cfg, platform, tenantId, auth } = deps
  assertCan(auth.ability, 'create', 'Conversation')
  const { chat } = await readiness(db, cfg, platform, tenantId)
  return chatReadinessSchema.parse({ ready: chat.ready })
}

// ---- writes (manage AiConfig) ---------------------------------------------------------------------

/** `POST /test`'s budget: 10 probes a minute per client IP, bucket `rl:ai-test:<ip>`. */
export const AI_CONFIG_TEST_RATE_LIMIT = {
  name: 'ai-test',
  max: RATE_LIMITS_PER_MINUTE.strict,
  windowSeconds: 60,
} as const

/** A probe: the resolve deps, plus the limiter and the client it counts against. */
interface AiConfigTestDeps extends AiConfigResolveDeps {
  /** `platform.rateLimiter` — required, so a route cannot drop the limit by leaving it out. */
  rateLimiter: RateLimiter | null
  /** The caller's address (`clientIp` in `middleware/rate-limit.ts`): the limit's key. */
  clientIp: string
}

/**
 * Probe a saved config or an inline candidate (`POST /test`) — it spends money at the provider,
 * so the per-IP limit comes FIRST (429 `rate_limited` with `Retry-After`, before the 403, as when
 * it was route middleware), then `manage AiConfig`. Never throws a provider failure: that IS the
 * verdict.
 */
export async function testAiConfigAs(deps: AiConfigTestDeps, request: TestAiConfigRequest) {
  const { db, cfg, platform, tenantId, auth } = deps
  const { name, ...limit } = AI_CONFIG_TEST_RATE_LIMIT
  await enforceRateLimit(deps.rateLimiter, `rl:${name}:${deps.clientIp}`, limit)
  assertCan(auth.ability, 'manage', 'AiConfig')
  return testConfig(db, cfg, platform, tenantId, request)
}

/**
 * Upsert on `(tenant, scope, label)` (`POST /`): `manage AiConfig`, then — inside ONE transaction
 * — lock the row this save overwrites, validate against it (400s), write, keep / replace / drop the
 * stored key, and make it the scope's default when asked or when the scope has none. After the
 * commit an embeddings save may enqueue a re-embed. One `ai_config.created` / `.updated` row
 * through `defer`. `created` tells the route 201 from 200.
 */
export async function saveAiConfig(
  deps: AiConfigWriteDeps,
  body: UpsertAiConfigRequest
): Promise<{ config: AiConfig; created: boolean }> {
  const { db, cfg, platform, tenantId, auth, defer, logger, jobs } = deps
  assertCan(auth.ability, 'manage', 'AiConfig')
  const embeddingsBefore =
    body.scope === 'embeddings' ? await resolveEmbeddingsModel(db, cfg, platform, tenantId) : null
  const apiKeyEnc = body.apiKey ? await encrypt(body.apiKey, requireEncryptionKey(cfg)) : undefined
  const fields = {
    tenantId,
    scope: body.scope,
    provider: body.provider,
    label: body.label,
    baseUrl: body.baseUrl ?? null,
    model: body.model,
    thinking: body.thinking ?? { enabled: false },
    serviceTier: body.serviceTier ? body.serviceTier : null,
  }

  // Whether the stored key stays is decided on the row this save overwrites, read under a row
  // lock: a concurrent save to the same (tenant, scope, label) waits, then decides on what the
  // first one wrote — so a key never ends up beside an endpoint it was not saved with.
  const { saved, existing } = await db.transaction(async tx => {
    let existing = await lockConfig(tx, tenantId, body.scope, body.label)
    let row: AiConfigRow | undefined
    if (!existing) {
      validateUpsert(body, undefined)
      // `isDefault` is deliberately NOT in the values: it is a cross-row invariant applied by
      // `makeDefault` after the row exists. A concurrent first save makes this a no-op; that
      // row is then locked and decided on below like any other.
      ;[row] = await tx
        .insert(aiConfigs)
        .values({ ...fields, ...(apiKeyEnc !== undefined && { apiKeyEnc }) })
        .onConflictDoNothing({ target: [aiConfigs.tenantId, aiConfigs.scope, aiConfigs.label] })
        .returning()
      if (!row) existing = await lockConfig(tx, tenantId, body.scope, body.label)
    }
    if (existing) {
      validateUpsert(body, existing)
      // A provider or endpoint change without a new key must not carry the old credential along.
      const keyChange =
        apiKeyEnc !== undefined
          ? { apiKeyEnc }
          : keepsStoredKey(existing, body)
            ? {}
            : { apiKeyEnc: null }
      ;[row] = await tx
        .update(aiConfigs)
        .set({ ...fields, ...keyChange, updatedAt: new Date() })
        .where(and(eq(aiConfigs.tenantId, tenantId), eq(aiConfigs.id, existing.id)))
        .returning()
    }
    if (!row) throw new Error('ai_configs: upsert returned no row')
    if (body.isDefault || !(await hasDefault(tx, tenantId, body.scope))) {
      await makeDefault(tx, tenantId, body.scope, row.id)
      return { saved: { ...row, isDefault: true }, existing }
    }
    return { saved: row, existing }
  })
  // A plain transaction does not share the invocation's memo: forget on `db` once it committed.
  forgetAiResolution(db, tenantId)
  // After the commit: a re-embed job must never see the old default.
  if (body.scope === 'embeddings') {
    await embeddingsModelChanged(deps.units, {
      db: asAppDatabase(db),
      cfg,
      platform,
      logger,
      jobs,
      tenantId,
      before: embeddingsBefore,
    })
  }

  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: existing ? 'ai_config.updated' : 'ai_config.created',
        subjectType: 'AiConfig',
        subjectId: saved.id,
        metadata: {
          scope: saved.scope,
          provider: saved.provider,
          label: saved.label,
          model: saved.model,
        },
      },
      auth.actor
    )
  )
  return { config: toAiConfig(saved), created: !existing }
}

/**
 * Delete one of the tenant's configs (`DELETE /:id`): `manage AiConfig`, the id's shape (404),
 * then a tenant-scoped delete — another tenant's id is the same 404 `AI config not found`. An
 * embeddings row may enqueue a re-embed after it; one `ai_config.deleted` row through `defer`.
 */
export async function deleteAiConfig(
  deps: AiConfigWriteDeps,
  configId: string | undefined
): Promise<void> {
  const { db, cfg, platform, tenantId, auth, defer, logger, jobs } = deps
  assertCan(auth.ability, 'manage', 'AiConfig')
  const id = requireUuid(configId, 'id')
  const embeddingsBefore = await resolveEmbeddingsModel(db, cfg, platform, tenantId)
  const [row] = await db
    .delete(aiConfigs)
    .where(and(eq(aiConfigs.id, id), eq(aiConfigs.tenantId, tenantId)))
    .returning()
  forgetAiResolution(db, tenantId)
  if (!row) throw new NotFoundError('AI config not found')
  if (row.scope === 'embeddings') {
    await embeddingsModelChanged(deps.units, {
      db: asAppDatabase(db),
      cfg,
      platform,
      logger,
      jobs,
      tenantId,
      before: embeddingsBefore,
    })
  }
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'ai_config.deleted',
        subjectType: 'AiConfig',
        subjectId: row.id,
        metadata: { scope: row.scope, provider: row.provider, label: row.label },
      },
      auth.actor
    )
  )
}
