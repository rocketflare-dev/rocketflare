// The test kit's fixture app: a snapshot of the kit's `packages/shared/src/permissions.ts`. Do not edit: it is written from the kit's own file.
/**
 * Permission VOCABULARY shared by API and UI, composed for THIS app: actions, subjects, the typed
 * `AppAbility`, and the wire format of rules (`packRules` from `@casl/ability/extra`). The role
 * matrix is the app's `kit.roles` (`apps/web/src/permissions/roles.ts`, `.claude/skills/rf-how-do-i/roles.md`); this
 * file only names the pieces so both bundles agree. Type-only dependency on @casl/ability — nothing here runs CASL.
 *
 * The actions, the kit's subjects and the subject union's shape are generic
 * (`./kit/permissions.ts`), and so are the roles and the packed-rule schemas; the closed `Subjects`
 * here is `SubjectsFrom` over the app's unit tuple.
 */
import type { RawRuleOf } from '@casl/ability'
import type { PackRule } from '@casl/ability/extra'
import type { FeatureNameFrom } from '@rocketflare/kit-contracts/registry/features'
import type {
  AppAbilityFrom,
  SubjectsFrom,
  UnitSubject,
} from '@rocketflare/kit-contracts/registry/permissions'
import { type CONTRACT_UNITS, contracts } from './units'

export { CORE_FEATURES } from '@rocketflare/kit-contracts/registry/features'
export {
  ACTIONS,
  type Actions,
  CORE_SUBJECTS,
  type CoreSubject,
  type EffectiveRole,
  type FeatureSubject,
  featureSubject,
  type PackedRules,
  packedRuleSchema,
  packedRulesSchema,
  type Role,
  roleSchema,
} from '@rocketflare/kit-contracts/registry/permissions'

/**
 * Core feature keys plus every unit's, core first (`FEATURE_FLAGS` in `features.ts` is the same
 * builder's registry over the same units).
 *
 * **It may legitimately be EMPTY** in a copy that deletes its core flags and installs no unit with
 * one. So `FeatureName` can be `never`, `Record<FeatureName, …>` can be `{}`, and
 * `featureNameSchema` cannot be a `z.enum` (which needs a non-empty tuple).
 */
export const { FEATURES } = contracts.features
export type FeatureName = FeatureNameFrom<typeof CONTRACT_UNITS>

/** Subjects a unit adds — its own nouns, granted by `ServerPlugin.grants`. */
export type PluginSubject = UnitSubject<typeof CONTRACT_UNITS>

export type Subjects = SubjectsFrom<typeof CONTRACT_UNITS>

export type AppAbility = AppAbilityFrom<typeof CONTRACT_UNITS>

/** One packed rule, narrowed back by `unpackRules` (`apps/web/src/permissions`). */
export type PackedRule = PackRule<RawRuleOf<AppAbility>>
