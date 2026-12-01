/**
 * The role → ability matrix as CASL rules. Pure: no logger, no DB, no Hono — the
 * same function runs in the auth middleware (server) and, via `packRules`/`unpackRules`, in the
 * UI's `AbilityProvider`. Owner-ONLY actions (delete tenant, transfer ownership) are NOT here:
 * routes check `role === 'owner'` explicitly (`isOwnerLevel`), because `manage Tenant` is also
 * granted to `support` and to global admins.
 */
import { AbilityBuilder, createMongoAbility, type RawRuleOf } from '@casl/ability'
import { packRules as caslPackRules, unpackRules as caslUnpackRules } from '@casl/ability/extra'
import {
  type AppAbility,
  type EffectiveRole,
  featureSubject,
  type PackedRule,
  type PackedRules,
  type Role,
  type Subjects,
} from '@rocketflare/shared/kit/permissions'
import { type CoreUnit, ownerUnitId } from '../api/units'
import { type DomainRoles, unitRoleOf } from './domains'

type Can = AbilityBuilder<AppAbility>['can']
type Cannot = AbilityBuilder<AppAbility>['cannot']

/** What the matrix may vary on. `features` are resolved by the app (tenant flag, KV, env). */
export interface AbilityContext {
  role: Role | null
  isGlobalAdmin: boolean
  features: readonly string[]
  /**
   * Per-unit roles raised by domain grants (`./domains.ts`). Read ONLY for a unit's own `grants`;
   * the core matrix always runs on `role`. Absent or `{}`: every unit runs on `role`, as before.
   */
  domainRoles?: DomainRoles
}

export type RoleGrant = (can: Can, cannot: Cannot, ctx: AbilityContext) => void

/** Subjects an admin-level role manages; owner adds `Tenant` on top. */
export const ADMIN_MANAGED: readonly Subjects[] = [
  'TenantMember',
  'Invitation',
  'ApiKey',
  'ActivityEvent',
  'File',
  'AiConfig',
  'Prompt',
  'Document',
  'Group',
  'KnowledgeFact',
]

/** What every member may at least read. */
export const MEMBER_READABLE: readonly Subjects[] = ['Tenant', ...ADMIN_MANAGED]

const grantAdmin: RoleGrant = can => {
  can('read', 'Tenant')
  can('manage', [...ADMIN_MANAGED])
  can('manage', 'Notification')
  can('manage', 'Conversation')
  can('manage', 'AgentRun')
  // Traces are written by the platform and only read; nobody manages one.
  can('read', 'Trace')
  // Rating answers, and reading everyone's ratings (the promotion queue).
  can('create', 'Feedback')
  can('read', 'Feedback')
}

/**
 * `AccessRequest` and `User` are platform subjects: only `manage all` reaches them.
 *
 * | Subject        | globalAdmin | owner  | admin  | support | member |
 * |----------------|-------------|--------|--------|---------|--------|
 * | all            | manage      | –      | –      | –       | –      |
 * | Tenant         | manage      | manage | read   | manage  | read   |
 * | TenantMember   | manage      | manage | manage | manage  | read   |
 * | Invitation     | manage      | manage | manage | manage  | read   |
 * | ApiKey         | manage      | manage | manage | manage  | read   |
 * | ActivityEvent  | manage      | manage | manage | manage  | read   |
 * | Notification   | manage      | manage | manage | manage  | manage |
 * | File           | manage      | manage | manage | manage  | create+read (own; delete is the route's owner check) |
 * | AiConfig       | manage      | manage | manage | manage  | read   |
 * | Prompt         | manage      | manage | manage | manage  | read   |
 * | Conversation   | manage      | manage | manage | manage  | manage (own only — the route filters by userId) |
 * | AgentRun       | manage      | manage | manage | manage  | manage (own only — admin+ see every run) |
 * | Document       | manage      | manage | manage | manage  | create+read (own-document delete is the route's owner check) |
 * | Group          | manage      | manage | manage | manage  | read (routes narrow a member's reads to their OWN groups) |
 * | Trace          | manage      | read   | read   | read    | –      (spans hold other people's prompts) |
 * | Feedback       | manage      | create+read | create+read | create+read | create (on answers they can read) |
 * | KnowledgeFact  | manage      | manage | manage | manage  | read+update (own review items — the route's `reviewerUserId` check) |
 * | McpSettings    | manage      | manage | manage | –       | –      (a member's own connections are a route predicate) |
 * | Feature:<f>    | access all  | by ctx | by ctx | access all | by ctx |
 */
export const rolePermissions: Record<EffectiveRole, RoleGrant> = {
  globalAdmin: can => {
    can('manage', 'all')
  },
  owner: (can, cannot, ctx) => {
    grantAdmin(can, cannot, ctx)
    can('manage', 'Tenant')
    can('manage', 'McpSettings')
  },
  admin: (can, cannot, ctx) => {
    grantAdmin(can, cannot, ctx)
    // Not in `grantAdmin`, which `support` shares: who may connect an AI client, and what it may
    // call, is the organisation's own decision — a visiting support role neither makes nor sees it.
    can('manage', 'McpSettings')
  },
  /** A global admin visiting from /admin: admin grants + `manage Tenant` + every feature. */
  support: (can, cannot, ctx) => {
    grantAdmin(can, cannot, ctx)
    can('manage', 'Tenant')
    can('access', 'all')
  },
  member: can => {
    can('read', [...MEMBER_READABLE])
    can('manage', 'Notification')
    // Anyone may upload; deleting someone else's file needs `delete File` (admin+). The
    // "own file" delete is an explicit `ownerUserId === user.id` check in services/ai/files.ts.
    can('create', 'File')
    // Chat is for everyone; ownership is the route's `userId` filter (others' chats are 404).
    can('manage', 'Conversation')
    // Anyone may start the example agent; members list/cancel their OWN runs (route filter),
    // admin+ (`isAdminLevel`) see and cancel every run in the tenant.
    can('manage', 'AgentRun')
    // Anyone may ingest text and search; deleting someone else's document needs `delete
    // Document` (admin+). The own-document delete is an explicit `ownerUserId` check in the route.
    can('create', 'Document')
    // Anyone may rate an answer they can read (the service checks the target); reading the
    // ratings is admin+.
    can('create', 'Feedback')
    // Anyone may settle a knowledge review item addressed to them (`reviewerUserId`, a route
    // predicate); settling anyone's, and merging into another's entity, is `manage` (admin+).
    can('update', 'KnowledgeFact')
  },
}

/** `features: ['reports']` → `can('access', 'Feature:reports')`. Additive only. */
export function applyFeatureFlags(can: Can, features: readonly string[]): void {
  for (const feature of features) can('access', featureSubject(feature))
}

/** `isGlobalAdmin` wins; otherwise the membership role; null → an ability that permits nothing. */
export function getEffectiveRole(session: {
  isGlobalAdmin?: boolean | null
  tenantUser?: { role: Role } | null
  role?: Role | null
}): EffectiveRole | null {
  if (session.isGlobalAdmin) return 'globalAdmin'
  return session.tenantUser?.role ?? session.role ?? null
}

/**
 * The ability for one person in one tenant: the core matrix, then each unit's `grants` in `units`
 * order (the app's `kit.units`, the kit's own first). Pure over what it is handed.
 */
export function buildAbility(ctx: AbilityContext, units: readonly CoreUnit[]): AppAbility {
  const { can, cannot, build } = new AbilityBuilder<AppAbility>(createMongoAbility)
  const effective = getEffectiveRole(ctx)
  if (effective) {
    rolePermissions[effective](can, cannot, ctx)
    // A unit's rules run AFTER core's, over its OWN subjects. Additive only: CASL has
    // no way to take a rule back except `cannot`, and a unit that revoked a core grant would
    // change what every role may do by being installed. Each governed unit runs on the person's
    // role IN THAT UNIT — a domain grant may raise it there — so a grant reaches that unit's
    // subjects and nothing else; the core matrix above never sees it. A kit unit is nobody's to
    // grant (`ownerUnitId` answers undefined), so its rules always run on the tenant role.
    for (const unit of units) {
      const unitRole = ctx.isGlobalAdmin
        ? ctx.role
        : unitRoleOf(ctx.role, ctx.domainRoles, ownerUnitId(unit))
      if (unitRole === ctx.role) {
        unit.grants?.[effective]?.(can, cannot, ctx)
      } else if (unitRole) {
        unit.grants?.[unitRole]?.(can, cannot, { ...ctx, role: unitRole })
      }
    }
  }
  applyFeatureFlags(can, ctx.features)
  return build()
}

/** An ability with no rules — what an unauthenticated request carries. */
export function emptyAbility(): AppAbility {
  return createMongoAbility<AppAbility>([])
}

/** Wire format for `/auth/session.permissions`. */
export function packRules(ability: AppAbility): PackedRule[] {
  return caslPackRules(ability.rules as RawRuleOf<AppAbility>[])
}

/** Client side: `createMongoAbility(unpackRules(session.permissions))`. */
export function unpackRules(rules: PackedRules): RawRuleOf<AppAbility>[] {
  return caslUnpackRules<RawRuleOf<AppAbility>>(rules as PackedRule[])
}

/** Rebuild an ability from packed rules (UI `AbilityProvider`, tests). */
export function abilityFromPackedRules(rules: PackedRules): AppAbility {
  return createMongoAbility<AppAbility>(unpackRules(rules))
}
