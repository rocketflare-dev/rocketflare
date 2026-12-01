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
 * `contractsOf(c)` on a request, `ctx.contracts` in a job), as it takes `units`.
 *
 * Writes are global-admin only (`globalAdminMiddleware` in `api/index.ts` is the gate; there is no
 * CASL condition here, as everywhere in the app). Flag KEYS are never written — they come from the
 * shared registry, so these functions upsert state onto a known key and nothing can invent one.
 *
 * `listFlagOverrides` reads across tenants ON PURPOSE: "which organisations override this flag" is
 * the question the admin detail page asks, and it is reachable only behind `globalAdminMiddleware`.
 * It is the one query in this file that does not name a tenant.
 */
import type { KitContractsSlice } from '@rocketflare/shared/kit/contracts'
import type {
  FeatureFlag,
  FeatureFlagEvaluationBase,
  FeatureName,
  TenantFeatureOverride,
  UpdateFeatureFlagRequest,
} from '@rocketflare/shared/kit/features'
import { and, eq, sql } from 'drizzle-orm'
import type { KitDatabase } from '../../db/client'
import { featureFlags, tenantFeatureOverrides, tenants } from '../../db/schema/pkg/core'
import type { CoreConfig } from '../../kit-config/core'
import { deploymentFeatures, resolveFeatures } from '../../permissions/features'
import type { CoreUnit } from '../units'

/** Is this key permitted in this deployment at all? */
export function availableInEnvironment(
  contracts: KitContractsSlice<'features'>,
  deployed: readonly string[],
  key: FeatureName
): boolean {
  return !contracts.features.FEATURE_FLAGS[key].environmentGated || deployed.includes(key)
}

/**
 * The rollout state for one tenant, in the shape `resolveFeatures` evaluates. Mirrors the LATERAL
 * in `auth/sessions.ts` — if you change one, change both; `feature-flags.test.ts` asserts the two
 * paths agree for the same tenant. Every stored row: one whose key has left the registry is inert,
 * because evaluation iterates the registry, not the rows.
 */
export async function listFeatureFlagRows(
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
  units: readonly CoreUnit[],
  contracts: KitContractsSlice<'features'>,
  tenantId: string
): Promise<FeatureName[]> {
  const rows = await listFeatureFlagRows(db, tenantId)
  // `units` is the list the job, the event, the tool or the plugin context was handed, so a
  // unit's own `deploymentFeatures` counts here as it does on a request.
  return resolveFeatures(cfg, units, contracts, rows, { tenantId, userId: null })
}

/**
 * The features a brand-new organisation has, for its `onTenantCreated` hooks: the deployment's
 * features resolved for THAT tenant, once its row has committed. A new tenant has no overrides, so
 * this is the platform state and the environment layer, with a flag mid-rollout bucketed on the
 * new tenant's id exactly as its first request will be. Never the creator's selected
 * organisation's features, and never the empty list a tenant-less resolve answers.
 *
 * `units` is the list the creation was handed (`kit.units`), so a unit's own
 * `deploymentFeatures` counts here as it does on every request.
 */
export async function newTenantFeatures(
  db: KitDatabase,
  cfg: CoreConfig,
  units: readonly CoreUnit[],
  contracts: KitContractsSlice<'features'>,
  tenantId: string
): Promise<FeatureName[]> {
  const rows = await listFeatureFlagRows(db, tenantId)
  return resolveFeatures(cfg, units, contracts, rows, { tenantId, userId: null })
}

/** The admin list: every registry entry, its saved state (if any) and its override count. */
export async function listFeatureFlags(
  db: KitDatabase,
  cfg: CoreConfig,
  units: readonly CoreUnit[],
  contracts: KitContractsSlice<'features'>
): Promise<FeatureFlag[]> {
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
  const deployed = deploymentFeatures(cfg, units)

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
      availableInEnvironment: availableInEnvironment(contracts, deployed, key),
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
  units: readonly CoreUnit[],
  contracts: KitContractsSlice<'features'>,
  key: FeatureName,
  patch: UpdateFeatureFlagRequest,
  updatedByUserId: string
): Promise<FeatureFlag> {
  const definition = contracts.features.FEATURE_FLAGS[key]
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
  const [flag] = (await listFeatureFlags(db, cfg, units, contracts)).filter(f => f.key === key)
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
  const definition = contracts.features.FEATURE_FLAGS[key]
  await db
    .insert(featureFlags)
    .values({
      key,
      state: definition.defaultState,
      rolloutUnit: definition.defaultRolloutUnit,
    })
    .onConflictDoNothing()
  await db
    .insert(tenantFeatureOverrides)
    .values({ tenantId, flagKey: key, enabled, setByUserId })
    .onConflictDoUpdate({
      target: [tenantFeatureOverrides.tenantId, tenantFeatureOverrides.flagKey],
      set: { enabled, setByUserId, updatedAt: new Date() },
    })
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
}
