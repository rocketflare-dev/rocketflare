/**
 * Permission VOCABULARY shared by API and UI, composed for THIS app: actions, subjects, the typed
 * `AppAbility`, and the wire format of rules (`packRules` from `@casl/ability/extra`). The role →
 * grant matrix lives in `src/permissions/abilities.ts`; this file only names the pieces so both
 * bundles agree. Type-only dependency on @casl/ability — nothing here runs CASL.
 *
 * The actions, the kit's subjects and the subject union's shape are generic
 * (`./kit/permissions.ts`); the closed `Subjects` here is `SubjectsFrom` over the app's unit tuple.
 */
import type { RawRuleOf } from '@casl/ability'
import type { PackRule } from '@casl/ability/extra'
import { z } from 'zod'
import { buildFeatures, type FeatureNameFrom } from './kit/features'
import type { AppAbilityFrom, SubjectsFrom, UnitSubject } from './kit/permissions'
import { type MembershipRole, membershipRoleSchema } from './tenants'
import { CONTRACT_UNITS } from './units'

export { CORE_FEATURES } from './kit/features'
export {
  ACTIONS,
  type Actions,
  CORE_SUBJECTS,
  type CoreSubject,
  type FeatureSubject,
  featureSubject,
} from './kit/permissions'

/**
 * Core feature keys plus every unit's, core first (`FEATURE_FLAGS` in `features.ts` is the same
 * builder's registry over the same units).
 *
 * **It may legitimately be EMPTY** in a copy that deletes its core flags and installs no unit with
 * one. So `FeatureName` can be `never`, `Record<FeatureName, …>` can be `{}`, and
 * `featureNameSchema` cannot be a `z.enum` (which needs a non-empty tuple).
 */
export const { FEATURES } = buildFeatures(CONTRACT_UNITS)
export type FeatureName = FeatureNameFrom<typeof CONTRACT_UNITS>

/** Subjects a unit adds — its own nouns, granted by `ServerPlugin.grants`. */
export type PluginSubject = UnitSubject<typeof CONTRACT_UNITS>

export type Subjects = SubjectsFrom<typeof CONTRACT_UNITS>

export type AppAbility = AppAbilityFrom<typeof CONTRACT_UNITS>

/** The roles the ability matrix knows; `globalAdmin` is the `users.isGlobalAdmin` flag, not a role. */
export const roleSchema = membershipRoleSchema
export type Role = MembershipRole
export type EffectiveRole = Role | 'globalAdmin'

/**
 * One rule as `packRules` emits it: `[actions, subjects, conditions?, inverted?, fields?, reason?]`
 * with actions/subjects comma-joined. Validated loosely on the wire (the tail varies by rule);
 * `unpackRules` in src/permissions narrows it back to `PackedRule`.
 */
export const packedRuleSchema = z.tuple([z.string(), z.string()]).rest(z.unknown())
export const packedRulesSchema = z.array(packedRuleSchema)
export type PackedRules = z.infer<typeof packedRulesSchema>
export type PackedRule = PackRule<RawRuleOf<AppAbility>>
