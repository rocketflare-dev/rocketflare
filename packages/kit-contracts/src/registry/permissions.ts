/**
 * Permission vocabulary, the generic half: the actions, the kit's own CASL subjects, `Feature:`
 * subjects, `SubjectsFrom<U>` — the closed subject union over a unit tuple — the roles the ability
 * matrix knows, and the wire format of rules (`packRules` from `@casl/ability/extra`).
 *
 * TYPES only where units are concerned: on the wire a packed rule is loose strings
 * (`packedRulesSchema`), so no runtime schema is composed from the units and there is no builder
 * to call. `packages/shared/src/permissions.ts` reads `SubjectsFrom<typeof CONTRACT_UNITS>`;
 * generic code reads `Subjects`, the same function over the registry.
 */
import type { ForcedSubject, MongoAbility, RawRuleOf } from '@casl/ability'
import type { PackRule } from '@casl/ability/extra'
import { z } from 'zod'
import { type MembershipRole, membershipRoleSchema } from '../org/tenants'
import type { RegisteredUnits } from './registry'
import type { ShapedSubjectType, SubjectShapes } from './subjects'
import type { ContractUnit, DeclaredBy } from './units'

export const ACTIONS = ['manage', 'create', 'read', 'update', 'delete', 'access'] as const
export type Actions = (typeof ACTIONS)[number]

/** Core subjects every app has. Apps extend `Subjects` (and the matrix) with their own. */
export const CORE_SUBJECTS = [
  'all',
  'Tenant',
  'TenantMember',
  'Invitation',
  'ApiKey',
  'Notification',
  'AccessRequest',
  'ActivityEvent',
  'User',
  'File',
  'AiConfig',
  'Prompt',
  'Conversation',
  'AgentRun',
  'Document',
  /** Groups: group types, groups and their membership — admin+ `manage`, member `read`. */
  'Group',
  /**
   * Feature flags — ADMINISTERING them, never using a feature. A platform subject like
   * `AccessRequest` and `User`: reachable only through `manage all`, so it is deliberately absent
   * from `ADMIN_MANAGED` and `MEMBER_READABLE`. Using a feature is `AuthContext.features`, which is
   * not a permission at all — see the warning on `FeatureSubject` below.
   */
  'FeatureFlag',
  /**
   * AI traces — the local span store behind `/api/traces`. Admin+ `read` only: a span holds
   * other people's prompts and tool results. Deliberately NOT in `ADMIN_MANAGED`, which would hand
   * every member `read` through `MEMBER_READABLE`.
   */
  'Trace',
  /**
   * Thumbs feedback on AI answers. Every member may `create` it — on an answer they could
   * read, which the service checks — and admin+ `read` it, because the list is how promotion
   * candidates are found and each row points at another member's conversation.
   */
  'Feedback',
  /**
   * Knowledge facts and staging entities. Every member may `read` and `update` — review is
   * "own" by the ROUTE's predicate (the item's `reviewerUserId` is you), as AgentRun is; admin+
   * `manage` settles anyone's. Which facts you may see at all is the source document's visibility,
   * a SQL predicate — never this.
   */
  'KnowledgeFact',
  /**
   * The organisation's MCP server settings — on/off, what is exposed, who may connect, and its
   * connections. Owner and admin `manage`; members and the support role get nothing (a member
   * manages only their OWN connections, which is a route predicate, never this).
   */
  'McpSettings',
  /**
   * An organisation's installation of an integration (`kit:integrations`): on or off, whose app,
   * its policy and settings. Shaped by `integrationId`, so a role may be scoped to one
   * integration (`manage Integration { integrationId: 'xero' }`). Owner and admin `manage`;
   * member and support `read` (status only: no secret is ever returned to anyone).
   */
  'Integration',
  /**
   * One connection (an account with a credential) of an integration. Shaped by `integrationId`,
   * `ownerType` and `ownerUserId`, so a member manages only their own (`ownerType: 'user'`,
   * `ownerUserId` themselves) and a role may be scoped to one integration. Owner and admin
   * `manage`; support `read`.
   */
  'IntegrationConnection',
  /**
   * The organisation's external users: people holding an `external` role (`./roles.ts`). `read`
   * lists them on the roster beside the staff; every other reader's roster leaves them out. Owner
   * and admin hold it; a member and the visiting support role do not. Only `read` means anything.
   */
  'ExternalMember',
] as const
export type CoreSubject = (typeof CORE_SUBJECTS)[number]

/**
 * Feature flags are subjects too: `can('access', 'Feature:analytics')`.
 *
 * **Never gate a surface that ships dark on this.** `globalAdmin` is `can('manage', 'all')` and
 * `support` is granted `access all`; in CASL those are wildcards covering `access` on every
 * `Feature:` subject, so an ability check answers "on" for platform staff no matter what the
 * deployment ships. A feature flag is CONFIGURATION, not a permission: every gate reads the
 * features ARRAY (`hasFeature(auth, name)` on the server, `session.features` in the
 * browser). `applyFeatureFlags` still populates these subjects for an app that genuinely wants
 * permission-style entitlements, and nothing that hides an unreleased surface may use them.
 */
export type FeatureSubject = `Feature:${string}`
export const featureSubject = (feature: string): FeatureSubject => `Feature:${feature}`

/** The subjects the given units declare — their own nouns, granted by their server half's grants. */
export type UnitSubject<U extends readonly ContractUnit[]> = NonNullable<
  DeclaredBy<U[number], 'subjects'>
>[number]

/** The closed CASL subject union for a unit tuple. */
export type SubjectsFrom<U extends readonly ContractUnit[]> =
  | CoreSubject
  | UnitSubject<U>
  | FeatureSubject

/**
 * A record asked about by instance — `subject('Document', documentSubject(row))` — carrying the
 * fields its subject declares (`./subjects.ts`). A check that may meet a conditional rule passes
 * one: a name-only check answers "yes" whenever SOME rule could match.
 */
export type ShapedSubject = {
  [S in ShapedSubjectType]: SubjectShapes[S] & ForcedSubject<S>
}[ShapedSubjectType]

export type AppAbilityFrom<U extends readonly ContractUnit[]> = MongoAbility<
  [Actions, SubjectsFrom<U> | ShapedSubject]
>

/** The roles the ability matrix knows; `globalAdmin` is the `users.isGlobalAdmin` flag, not a role. */
export const roleSchema = membershipRoleSchema
export type Role = MembershipRole
export type EffectiveRole = Role | 'globalAdmin'

/**
 * One rule as `packRules` emits it: `[actions, subjects, conditions?, inverted?, fields?, reason?]`
 * with actions/subjects comma-joined. Validated loosely on the wire (the tail varies by rule);
 * `unpackRules` in `@rocketflare/kit-core/permissions/internal` narrows it back to `PackedRule`.
 */
export const packedRuleSchema = z.tuple([z.string(), z.string()]).rest(z.unknown())
export const packedRulesSchema = z.array(packedRuleSchema)
export type PackedRules = z.infer<typeof packedRulesSchema>

// ---- The registered app's closed set, for generic code -------------------------------------

/** The app's subjects; the core subjects and `Feature:*` only when nothing is registered. */
export type Subjects = SubjectsFrom<RegisteredUnits>
export type AppAbility = AppAbilityFrom<RegisteredUnits>
export type PackedRule = PackRule<RawRuleOf<AppAbility>>
