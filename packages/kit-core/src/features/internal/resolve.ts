/**
 * Where a feature flag comes from.
 *
 * There are two sources, and they answer different questions:
 *
 *   1. `[vars]` (`FEATURES_ENABLED`) — does this surface exist in this deployment at all? Config,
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
  evaluateFeaturesIn,
  type FeatureFlagEvaluationBase,
  type FeatureName,
} from '@rocketflare/kit-contracts/registry/features'
import type { CoreConfig } from '../../config'
import { asAppConfig } from '../../config/registry'
import type { HostSlice } from '../../platform/host'
import type { CoreUnit } from '../../units/units'

/**
 * The array form of `../flags.ts`'s `hasFeature`, kept only while kit-ai's two callers still pass
 * `auth.features`; it goes when they call `hasFeature(auth, name)`. Read that module's note on why
 * a flag is never read through CASL.
 */
export function hasFeature(features: readonly string[], name: FeatureName): boolean {
  return features.includes(name)
}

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

/** Who the flags are being resolved for. Either id may be absent (a session with no membership). */
export interface FeatureSubjectContext {
  tenantId: string | null
  userId: string | null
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
  })
}
