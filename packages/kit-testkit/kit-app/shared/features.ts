// The test kit's fixture app: a snapshot of the kit's `packages/shared/src/features.ts`. Do not edit: it is written from the kit's own file.
/**
 * Feature flags, composed for THIS app: the merged registry, the contracts that embed its keys,
 * and `evaluateFlag` / `evaluateFeatures` bound to it — the ONE implementation of "is this feature
 * on for this request" (the precedence is explained at `evaluateFlagIn`, `./kit/features.ts`).
 *
 * What a flag is, the kit's own flags, the bucket, the evaluator and the builders are generic
 * (`./kit/features.ts`); this module publishes `contracts.features`, which `buildFeatureContracts` built from the
 * app's unit tuple (`./units.ts`).
 *
 * **A flag is configuration, not a permission.** Nothing here touches CASL, and no gate may ask the
 * ability: `manage all` and `access all` are wildcards that cover every `Feature:` subject, so an
 * ability check hands platform staff a surface the deployment does not ship. See `permissions.ts`.
 */
import type { z } from 'zod'
import { contracts } from './units'

export {
  CORE_FEATURE_FLAGS,
  FEATURE_FLAG_STATES,
  FEATURE_ROLLOUT_UNITS,
  type FeatureDefinition,
  type FeatureEvaluationContext,
  type FeatureFlagState,
  type FeatureRolloutUnit,
  featureBucket,
  featureFlagStateSchema,
  featureRolloutUnitSchema,
  type SetTenantOverrideRequest,
  setTenantOverrideRequestSchema,
  type UpdateFeatureFlagRequest,
  updateFeatureFlagRequestSchema,
} from '@rocketflare/kit-contracts/registry/features'

/**
 * Core flags plus every unit's (`FEATURE_FLAGS`), their keys, `isFeatureName`, and
 * `featureNameSchema` — a key the running deployment actually has, as a refined `z.string()`
 * rather than a `z.enum`, because the list may legitimately be empty in a copy — then every
 * contract that embeds it, and the evaluator over this registry.
 */
export const {
  FEATURE_FLAGS,
  FEATURE_KEYS,
  isFeatureName,
  featureNameSchema,
  featureFlagEvaluationSchema,
  evaluateFlag,
  evaluateFeatures,
  featureFlagSchema,
  featureFlagListResponseSchema,
  tenantFeatureOverrideSchema,
  tenantFeatureOverrideListResponseSchema,
  effectiveFeatureSchema,
  effectiveFeaturesResponseSchema,
} = contracts.features

export type FeatureFlagEvaluation = z.infer<typeof featureFlagEvaluationSchema>
export type FeatureFlag = z.infer<typeof featureFlagSchema>
export type FeatureFlagListResponse = z.infer<typeof featureFlagListResponseSchema>
export type TenantFeatureOverride = z.infer<typeof tenantFeatureOverrideSchema>
export type TenantFeatureOverrideListResponse = z.infer<
  typeof tenantFeatureOverrideListResponseSchema
>
export type EffectiveFeature = z.infer<typeof effectiveFeatureSchema>
export type EffectiveFeaturesResponse = z.infer<typeof effectiveFeaturesResponseSchema>
