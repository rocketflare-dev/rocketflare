/**
 * Where a feature flag comes from.
 *
 * There are two sources, and they answer different questions:
 *
 *   1. `[vars]` (`FEATURES_ENABLED`, `FEATURES_DISABLED`) — does this surface exist in this
 *      deployment at all? Config,
 *      because a surface that ships dark has to be dark on the FIRST request of a new deploy,
 *      before any row exists, and config is the only source with no bootstrap problem.
 *   2. `feature_flags` + `tenant_feature_overrides` — among deployments where it exists, which
 *      tenants have it yet? A global admin drives that from `/admin` with no redeploy.
 *
 * `resolveFeatures` is the ONE place they combine, and every consumer downstream — `requireFeature`,
 * `cubesFor`, `listTemplates`, the nav — reads the array it returns. A third source (a per-plan
 * entitlement, say) would be unioned in here and nothing else would change.
 */

import {
  CORE_FEATURE_FLAGS,
  type CoreFeatureName,
  evaluateFeaturesIn,
  type FeatureDefinition,
  type FeatureFlagEvaluationBase,
  type FeatureName,
} from '@rocketflare/kit-contracts/registry/features'
import type { CoreConfig } from '../../config'
import { asAppConfig } from '../../config/registry'
import type { HostSlice } from '../../platform/host'
import type { CoreUnit } from '../../units/units'

/**
 * The keys this deployment ships: `FEATURES_ENABLED` plus what each unit's own config switches on
 * (`deploymentFeatures` on a unit of `units`, the app's `kit.units`). Pure over what it is handed.
 */
export function deploymentFeatures(cfg: CoreConfig, units: readonly CoreUnit[]): readonly string[] {
  return [
    ...cfg.FEATURES_ENABLED,
    ...units.flatMap(u => u.deploymentFeatures?.(asAppConfig(cfg)) ?? []),
  ]
}

/**
 * Does this deployment ship `key` at all, before any rollout: not in `FEATURES_DISABLED`, and, for
 * an `environmentGated` flag, in `deploymentFeatures`. A key `flags` does not have is never shipped.
 */
export function shipsFeature(
  cfg: CoreConfig,
  flags: Readonly<Record<string, FeatureDefinition>>,
  units: readonly CoreUnit[],
  key: string
): boolean {
  const definition = Object.hasOwn(flags, key) ? flags[key] : undefined
  if (!definition || cfg.FEATURES_DISABLED.includes(key)) return false
  return !definition.environmentGated || deploymentFeatures(cfg, units).includes(key)
}

/** `shipsFeature` for one of the kit's own flags, where only the config and the units are at hand. */
export function shipsCoreFeature(
  cfg: CoreConfig,
  units: readonly CoreUnit[],
  key: CoreFeatureName
): boolean {
  return shipsFeature(cfg, CORE_FEATURE_FLAGS, units, key)
}

/** Who the flags are being resolved for. Either id may be absent (a session with no membership). */
export interface FeatureSubjectContext {
  tenantId: string | null
  userId: string | null
  /**
   * The person's membership role runs ahead of rollout (`runsAheadOfRolloutIn` over the app's
   * role contracts). Only a member's request sets it; an organisation-wide read never does.
   */
  aheadOfRollout?: boolean
}

/**
 * The features this request may use. `rows` is the stored rollout state for the active tenant, as
 * the auth path read it; an empty array is correct rather than an error — a flag with no row falls
 * back to its registry default, so a fresh database is simply every flag at its default. A row
 * whose key has left the registry is inert: evaluation iterates the registry, not the rows.
 *
 * The registry and the units are the app's, handed in as one `host` (`kit`, `hostOf(c)`).
 * Order is stable (`FEATURE_KEYS`) so tests can compare arrays.
 */
export async function resolveFeatures(
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  rows: readonly FeatureFlagEvaluationBase[],
  subject: FeatureSubjectContext
): Promise<FeatureName[]> {
  // No organisation, no answer. Every gated surface is tenant-scoped, so a session that has not
  // chosen one has nothing a feature could be on FOR — and this keeps "no membership means no
  // permissions" literally true, which `auth-session` asserts on the packed rules.
  if (!subject.tenantId) return []
  return evaluateFeaturesIn(host.contracts.features.FEATURE_FLAGS, rows, {
    tenantId: subject.tenantId,
    userId: subject.userId,
    environmentEnabled: deploymentFeatures(cfg, host.units),
    environmentDisabled: cfg.FEATURES_DISABLED,
    aheadOfRollout: subject.aheadOfRollout === true,
  })
}

/**
 * The features the platform has on for this organisation and its own admins turned off: what
 * Settings must still show, so they can turn it on again. Pure over the same rows.
 */
export async function optedOutFeatures(
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  rows: readonly FeatureFlagEvaluationBase[],
  subject: FeatureSubjectContext
): Promise<FeatureName[]> {
  const own = rows.filter(row => row.override === false && row.overrideSource === 'organisation')
  if (own.length === 0) return []
  const offered = await resolveFeatures(
    cfg,
    host,
    own.map(row => ({ ...row, override: null })),
    subject
  )
  return offered.filter(key => own.some(row => row.key === key))
}
