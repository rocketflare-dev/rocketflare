/**
 * Feature flags — the ONE place the stored half is read and written.
 *
 * Two readers with different shapes, deliberately:
 *
 *   - `listFeatureFlagRows(db, tenantId)` is the AUTH path's read: the raw rollout state plus this
 *     tenant's override, which `resolveFeatures` then evaluates. The cookie path gets the same rows
 *     out of `resolveSession`'s LATERAL instead, so this one serves Bearer requests and jobs.
 *   - `listFeatureFlags(db, cfg)` is the ADMIN view: the code registry joined to whatever has been
 *     saved, plus how many tenants override each flag.
 *
 * The flag registry is the app's: every function that reads it takes `contracts` (`kit.contracts`,
 * `contractsOf(c)` on a request, `ctx.contracts` in a job); one that also reads the units takes
 * both as one `host` (`HostSlice<'features'>`: `kit`, `hostOf(c)`, a job's `ctx`).
 *
 * Writes are global-admin only, but for `setOrganisationFeature` (`globalAdminMiddleware` in `api/index.ts` is the gate; there is no
 * CASL condition here). Flag KEYS are never written — they come from the
 * shared registry, so these functions upsert state onto a known key and nothing can invent one.
 *
 * `listFlagOverrides` reads across tenants ON PURPOSE: "which organisations override this flag" is
 * the question the admin detail page asks, and it is reachable only behind `globalAdminMiddleware`.
 * It is the one query in this file that does not name a tenant.
 */
import type { KitContractsSlice } from '@rocketflare/kit-contracts/registry/contracts'
import {
  evaluateFlagIn,
  type FeatureDefinition,
  type FeatureFlag,
  type FeatureFlagEvaluationBase,
  type FeatureName,
  type TenantFeatureOverride,
  type UpdateFeatureFlagRequest,
} from '@rocketflare/kit-contracts/registry/features'
import { and, eq, sql } from 'drizzle-orm'
import type { CoreConfig } from '../../config'
import type { KitDatabase } from '../../db/client'
import {
  forgetForRequest,
  invocationKey,
  primeForRequest,
  rememberForRequest,
} from '../../db/internal/request-memo'
import type { HostSlice } from '../../platform/host'
import { featureFlags, tenantFeatureOverrides, tenants } from '../../schema'
import { deploymentFeatures, optedOutFeatures, resolveFeatures, shipsFeature } from './resolve'

/** Is this key permitted in this deployment at all (`shipsFeature` over the app's registry)? */
export function availableInEnvironment(
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  key: FeatureName
): boolean {
  return shipsFeature(cfg, host.contracts.features.FEATURE_FLAGS, host.units, key)
}

/** The invocation-memo key of one organisation's flag rows (`db/internal/request-memo.ts`). */
const flagRowsKey = (tenantId: string) => invocationKey(tenantId, 'feature-flags')

/**
 * The rollout state for one tenant, in the shape `resolveFeatures` evaluates. Mirrors the LATERAL
 * in `identity/sessions/internal/sessions.ts` — if you change one, change both;
 * `feature-flags.test.ts` asserts the two paths agree for the same tenant. Every stored row: one
 * whose key has left the registry is inert, because evaluation iterates the registry, not the rows.
 * Read once per invocation for a tenant (the invocation memo); every flag and override write
 * forgets it (`updateFeatureFlag`, `setTenantOverride`, `clearTenantOverride`).
 */
export async function listFeatureFlagRows(
  db: KitDatabase,
  tenantId: string | null
): Promise<FeatureFlagEvaluationBase[]> {
  if (!tenantId) return readFeatureFlagRows(db, null)
  return rememberForRequest(db, flagRowsKey(tenantId), () => readFeatureFlagRows(db, tenantId))
}

/** The flag rows a wider read already answered (the session's one query). */
export function primeFeatureFlagRows(
  db: object,
  tenantId: string,
  rows: readonly FeatureFlagEvaluationBase[]
): void {
  primeForRequest(db, flagRowsKey(tenantId), rows)
}

async function readFeatureFlagRows(
  db: KitDatabase,
  tenantId: string | null
): Promise<FeatureFlagEvaluationBase[]> {
  const rows = await db
    .select({
      key: featureFlags.key,
      state: featureFlags.state,
      rolloutPercent: featureFlags.rolloutPercent,
      rolloutUnit: featureFlags.rolloutUnit,
      override: tenantFeatureOverrides.enabled,
      overrideSource: tenantFeatureOverrides.source,
    })
    .from(featureFlags)
    .leftJoin(
      tenantFeatureOverrides,
      and(
        eq(tenantFeatureOverrides.flagKey, featureFlags.key),
        // A session with no membership has no overrides to find; the platform state still applies.
        tenantId ? eq(tenantFeatureOverrides.tenantId, tenantId) : sql`false`
      )
    )
    .orderBy(featureFlags.key)
  return rows
}

/**
 * The features one organisation has with no request in hand — a queue job, a cron task or a public
 * webhook. No user, so a flag rolled out by USER buckets resolves on the tenant's
 * override and platform state alone; that is the honest answer for background work, which acts on
 * behalf of the organisation rather than of any one member.
 */
export async function tenantFeatures(
  db: KitDatabase,
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  tenantId: string
): Promise<FeatureName[]> {
  const rows = await listFeatureFlagRows(db, tenantId)
  // `host` is what the job, the event, the tool or the plugin context was handed, so a unit's own
  // `deploymentFeatures` counts here as it does on a request.
  return resolveFeatures(cfg, host, rows, { tenantId, userId: null })
}

/**
 * The features a brand-new organisation has, for its `onTenantCreated` hooks: the deployment's
 * features resolved for THAT tenant, once its row has committed. A new tenant has no overrides, so
 * this is the platform state and the environment layer, with a flag mid-rollout bucketed on the
 * new tenant's id exactly as its first request will be. Never the creator's selected
 * organisation's features, and never the empty list a tenant-less resolve answers.
 *
 * `host` is what the creation was handed (`kit`), so a unit's own `deploymentFeatures` counts
 * here as it does on every request.
 */
export async function newTenantFeatures(
  db: KitDatabase,
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  tenantId: string
): Promise<FeatureName[]> {
  const rows = await listFeatureFlagRows(db, tenantId)
  return resolveFeatures(cfg, host, rows, { tenantId, userId: null })
}

/**
 * Where one flag stands for background work over many organisations (a cron task's `feature`):
 * `shipped: false` when this deployment does not ship it at all (`FEATURES_DISABLED` names it, an
 * `environmentGated` flag not in `FEATURES_ENABLED`, or a key the registry does not have), else
 * `off`, the organisations among `tenantIds` where it resolves off. No user, as `tenantFeatures`: a flag rolled out by
 * user buckets is off here. Two queries, whatever the number of organisations.
 */
export async function featureOffTenants(
  db: KitDatabase,
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  key: string,
  tenantIds: readonly string[]
): Promise<{ shipped: boolean; off: ReadonlySet<string> }> {
  const flags = host.contracts.features.FEATURE_FLAGS as Readonly<Record<string, FeatureDefinition>>
  if (!shipsFeature(cfg, flags, host.units, key)) return { shipped: false, off: new Set() }
  const environmentEnabled = deploymentFeatures(cfg, host.units)
  const [flag] = await db
    .select({
      state: featureFlags.state,
      rolloutPercent: featureFlags.rolloutPercent,
      rolloutUnit: featureFlags.rolloutUnit,
    })
    .from(featureFlags)
    .where(eq(featureFlags.key, key))
  // Across organisations on purpose: the one flag's overrides, for the cron task that asked.
  const overrides = await db
    .select({ tenantId: tenantFeatureOverrides.tenantId, enabled: tenantFeatureOverrides.enabled })
    .from(tenantFeatureOverrides)
    .where(eq(tenantFeatureOverrides.flagKey, key))
  const overrideOf = new Map(overrides.map(o => [o.tenantId, o.enabled]))
  const off = new Set<string>()
  for (const tenantId of tenantIds) {
    // As `listFeatureFlagRows` reads it: no saved flag row, no row at all (the registry default),
    // since the request path's LATERAL starts from `feature_flags`.
    const row = flag ? { key, ...flag, override: overrideOf.get(tenantId) ?? null } : null
    if (!evaluateFlagIn(flags, key, row, { tenantId, userId: null, environmentEnabled })) {
      off.add(tenantId)
    }
  }
  return { shipped: true, off }
}

/** The admin list: every registry entry, its saved state (if any) and its override count. */
export async function listFeatureFlags(
  db: KitDatabase,
  cfg: CoreConfig,
  host: HostSlice<'features'>
): Promise<FeatureFlag[]> {
  const { contracts } = host
  const { FEATURE_FLAGS, FEATURE_KEYS } = contracts.features
  const saved = await db
    .select({
      key: featureFlags.key,
      state: featureFlags.state,
      rolloutPercent: featureFlags.rolloutPercent,
      rolloutUnit: featureFlags.rolloutUnit,
      updatedAt: featureFlags.updatedAt,
      overrideCount: sql<number>`(
        select count(*)::int from tenant_feature_overrides o where o.flag_key = ${featureFlags.key}
      )`,
    })
    .from(featureFlags)
  const byKey = new Map(saved.map(row => [row.key, row]))

  return FEATURE_KEYS.map(key => {
    const definition = FEATURE_FLAGS[key]
    const row = byKey.get(key)
    return {
      key,
      label: definition.label,
      description: definition.description,
      state: row?.state ?? definition.defaultState,
      rolloutPercent: row?.rolloutPercent ?? 0,
      rolloutUnit: row?.rolloutUnit ?? definition.defaultRolloutUnit,
      environmentGated: definition.environmentGated,
      availableInEnvironment: availableInEnvironment(cfg, host, key),
      overrideCount: Number(row?.overrideCount ?? 0),
      updatedAt: row?.updatedAt ?? null,
    }
  })
}

/**
 * Upsert the platform state of one flag. The row may not exist yet — a flag is evaluated from its
 * registry default until somebody moves it — so this is an insert with an update on conflict.
 */
export async function updateFeatureFlag(
  db: KitDatabase,
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  key: FeatureName,
  patch: UpdateFeatureFlagRequest,
  updatedByUserId: string
): Promise<FeatureFlag> {
  const definition = host.contracts.features.FEATURE_FLAGS[key]
  const current = await db.query.featureFlags.findFirst({ where: eq(featureFlags.key, key) })
  const next = {
    state: patch.state ?? current?.state ?? definition.defaultState,
    rolloutPercent: patch.rolloutPercent ?? current?.rolloutPercent ?? 0,
    rolloutUnit: patch.rolloutUnit ?? current?.rolloutUnit ?? definition.defaultRolloutUnit,
  }
  await db
    .insert(featureFlags)
    .values({ key, ...next, updatedByUserId })
    .onConflictDoUpdate({
      target: featureFlags.key,
      set: { ...next, updatedByUserId, updatedAt: new Date() },
    })
  // A platform flag reaches every organisation: forget everything this invocation remembered.
  forgetForRequest(db, '')
  const [flag] = (await listFeatureFlags(db, cfg, host)).filter(f => f.key === key)
  if (!flag) throw new Error(`updateFeatureFlag: ${key} vanished from the registry`)
  return flag
}

/** Every override on one flag, across tenants — the admin detail page's table. */
export async function listFlagOverrides(
  db: KitDatabase,
  key: FeatureName
): Promise<TenantFeatureOverride[]> {
  const rows = await db
    .select({
      tenantId: tenantFeatureOverrides.tenantId,
      tenantName: tenants.name,
      flagKey: tenantFeatureOverrides.flagKey,
      enabled: tenantFeatureOverrides.enabled,
      source: tenantFeatureOverrides.source,
      updatedAt: tenantFeatureOverrides.updatedAt,
    })
    .from(tenantFeatureOverrides)
    .innerJoin(tenants, eq(tenants.id, tenantFeatureOverrides.tenantId))
    .where(eq(tenantFeatureOverrides.flagKey, key))
    .orderBy(tenants.name)
  return rows as TenantFeatureOverride[]
}

/**
 * Force a flag on or off for one tenant. The flag row is created first when it does not exist yet,
 * because the override carries a foreign key to it — an override on a flag nobody has configured is
 * a perfectly ordinary thing to want (ship it dark, then let one design partner in).
 */
export async function setTenantOverride(
  db: KitDatabase,
  contracts: KitContractsSlice<'features'>,
  key: FeatureName,
  tenantId: string,
  enabled: boolean,
  setByUserId: string
): Promise<void> {
  await ensureFlagRow(db, contracts, key)
  await db
    .insert(tenantFeatureOverrides)
    .values({ tenantId, flagKey: key, enabled, setByUserId, source: 'platform' })
    .onConflictDoUpdate({
      target: [tenantFeatureOverrides.tenantId, tenantFeatureOverrides.flagKey],
      set: { enabled, setByUserId, source: 'platform', updatedAt: new Date() },
    })
  forgetForRequest(db, flagRowsKey(tenantId))
}

/** The flag's row, which an override's foreign key needs, from its registry default. */
async function ensureFlagRow(
  db: KitDatabase,
  contracts: KitContractsSlice<'features'>,
  key: FeatureName
): Promise<void> {
  const definition = contracts.features.FEATURE_FLAGS[key]
  await db
    .insert(featureFlags)
    .values({ key, state: definition.defaultState, rolloutUnit: definition.defaultRolloutUnit })
    .onConflictDoNothing()
}

/**
 * Where a flag stands for one organisation. `offered`: the platform has it on for them, whether or
 * not they turned it off. `decidedBy`: `organisation` when turning it off, and on again, is theirs;
 * `platform` when it is not (it is not offered, a global admin set it for them, or the flag has no
 * such choice).
 */
export async function featureStandingFor(
  db: KitDatabase,
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  key: FeatureName,
  tenantId: string
): Promise<{ offered: boolean; decidedBy: 'organisation' | 'platform' }> {
  const rows = await listFeatureFlagRows(db, tenantId)
  const subject = { tenantId, userId: null }
  const [on, optedOut] = await Promise.all([
    resolveFeatures(cfg, host, rows, subject),
    optedOutFeatures(cfg, host, rows, subject),
  ])
  const offered = on.includes(key) || optedOut.includes(key)
  const forced = rows.some(
    row => row.key === key && row.override !== null && row.overrideSource === 'platform'
  )
  const theirs =
    offered && !forced && !!host.contracts.features.FEATURE_FLAGS[key].organisationMayOptOut
  return { offered, decidedBy: theirs ? 'organisation' : 'platform' }
}

/**
 * An organisation turns a flag with `organisationMayOptOut` off for itself, or on again. Only its
 * "off" is stored: on is the platform's state, so nothing it wrote can outlast that. False, and
 * nothing written, when it is not theirs to decide. A global admin's override is refused in the write
 * itself, so one set at the same moment stands. The caller asserts the ability.
 */
export async function setOrganisationFeature(
  db: KitDatabase,
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  key: FeatureName,
  tenantId: string,
  enabled: boolean,
  setByUserId: string
): Promise<boolean> {
  const { decidedBy } = await featureStandingFor(db, cfg, host, key, tenantId)
  if (decidedBy !== 'organisation') return false
  if (enabled) {
    await db
      .delete(tenantFeatureOverrides)
      .where(
        and(
          eq(tenantFeatureOverrides.tenantId, tenantId),
          eq(tenantFeatureOverrides.flagKey, key),
          eq(tenantFeatureOverrides.source, 'organisation')
        )
      )
    forgetForRequest(db, flagRowsKey(tenantId))
    return true
  }
  await ensureFlagRow(db, host.contracts, key)
  const written = await db
    .insert(tenantFeatureOverrides)
    .values({ tenantId, flagKey: key, enabled: false, setByUserId, source: 'organisation' })
    .onConflictDoUpdate({
      target: [tenantFeatureOverrides.tenantId, tenantFeatureOverrides.flagKey],
      set: { setByUserId, updatedAt: new Date() },
      setWhere: eq(tenantFeatureOverrides.source, 'organisation'),
    })
    .returning({ key: tenantFeatureOverrides.flagKey })
  forgetForRequest(db, flagRowsKey(tenantId))
  return written.length > 0
}

/** Remove an override, so this tenant follows the platform state again. */
export async function clearTenantOverride(
  db: KitDatabase,
  key: FeatureName,
  tenantId: string
): Promise<void> {
  await db
    .delete(tenantFeatureOverrides)
    .where(
      and(eq(tenantFeatureOverrides.tenantId, tenantId), eq(tenantFeatureOverrides.flagKey, key))
    )
  forgetForRequest(db, flagRowsKey(tenantId))
}
