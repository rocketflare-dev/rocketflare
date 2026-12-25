/**
 * Who is asking, and what they may do.
 *
 * Three different questions live here and the host keeps them apart on purpose. Conflating any two
 * of them is the bug this file exists to make hard:
 *
 * 1. **May this ROLE do this KIND of thing?** — `guard` / `can`, over CASL. A plugin declares its
 *    subject in `SharedPlugin.subjects` and grants it in `ServerPlugin.grants`.
 * 2. **Is this ROW theirs?** — never CASL. It is the route's own `ownerUserId` check, or a SQL
 *    predicate (`./access.ts`). A plugin's grants carry no CASL conditions.
 * 3. **Does this deployment SHIP this surface?** — a feature flag, and it is configuration rather
 *    than a permission. `hasFeature(...)`, never `can('access', 'Feature:x')`: `globalAdmin` is
 *    `manage all`, which in CASL covers `access` on every `Feature:` subject, so the ability form
 *    answers "on" for platform staff whatever the deployment ships. That disagreement — an ability
 *    saying yes while the array said no — is a real incident, recorded in `docs/CONCEPTS.md` §15.
 */

import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import type { Actions, Subjects } from '@rocketflare/kit-contracts/registry/permissions'
import { isExternalRoleIn, type RoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { requireFeature } from '@rocketflare/kit-core/http/middleware/feature'
import {
  isGlobalAdmin,
  isOwnerLevel,
  seesAllRows,
} from '@rocketflare/kit-core/http/middleware/internal/permissions'
import { roleMatrixIfAny } from '@rocketflare/kit-core/permissions/internal/abilities'
import { staffRoles } from '@rocketflare/kit-core/permissions/roles'
import { tenantUsers, type User } from '@rocketflare/kit-core/schema'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { type AnyColumn, inArray, type SQL, sql } from 'drizzle-orm'

export type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
export type { Actions, Subjects } from '@rocketflare/kit-contracts/registry/permissions'
/**
 * The kill switch on a function a unit publishes to OTHER units. `definePublic(MY_ID, fn)` wraps
 * every function a domain's `public.ts` exports (the boundary check fails one that is not), and
 * is what a plugin's published entry should use too. A call from another unit is not gated by
 * this unit's grants — the caller's own door decided — but a unit an admin turned OFF for the
 * organisation runs no code, whoever calls it: 404 `domain_unavailable`. One primary-key read.
 * `requireUnitOn(caller, MY_ID)` is the same check as a statement, for code that is not a
 * published function (a public mount's handler once it has proved the tenant). Both throw
 * `DomainUnavailableError` (an `ApiError`, 404 `domain_unavailable`), which a caller that can go
 * on without the other unit catches with `instanceof`; uncaught, a route answers the 404.
 *
 * A pure SQL builder on a unit's public door (`(…) => SQL`, a fragment the caller puts in its own
 * query) is `definePublicSql(MY_ID, fn)`: it runs nothing and stays sync, so the kill switch has
 * nothing to refuse, and the tag tells the publish check whose it is. Every other function of a
 * door is `definePublic`.
 */
export {
  DomainUnavailableError,
  definePublic,
  definePublicSql,
  type PublicCaller,
  requireUnitOn,
} from '@rocketflare/kit-core/org/internal/domain-switch'
export type { User } from '@rocketflare/kit-core/schema'

/**
 * Where the app's roles are read from: any plugin or request context (its `units`), or the app's
 * contracts (`contracts` of `@rocketflare/shared/contracts`), which a domain's service that is handed
 * only `(db, actor)` imports.
 */
export type RoleSource =
  | { readonly units: readonly CoreUnit[] }
  | { readonly roles: Pick<RoleContracts, 'keys' | 'definitions'> }

/** The roles whose holders are the organisation's own people, or null when no unit declares any. */
function staffRolesOf(from: RoleSource): readonly string[] | null {
  // `roles` first: the app's contracts have `units` too, the contract units, which hold no matrix.
  if ('roles' in from) return from.roles.keys.filter(role => !isExternalRoleIn(from.roles, role))
  const matrix = roleMatrixIfAny(from.units)
  return matrix ? staffRoles(matrix) : null
}

/**
 * Whether `role` (a membership's, as stored) is an outside person's (`external: true` in the app's
 * `APP_ROLES`) rather than staff's. Ask it before giving a member work, telling them something or
 * listing them: an external user holds a row in `tenant_users` like everybody else, and
 * `GET /api/members?kind=staff` is the list without them. True as well for a role the app no longer
 * declares, whose holder may have been one. `from` is a {@link RoleSource}.
 */
export function isExternalRole(from: RoleSource, role: string | null | undefined): boolean {
  const staff = staffRolesOf(from)
  return Boolean(role && staff && !staff.includes(role))
}

/**
 * The same question as a predicate over `tenant_users`, for a query that lists the organisation's
 * own people: a picker, an assignee, a mention, a count.
 *
 *     .from(tenantUsers)
 *     .innerJoin(users, eq(users.id, tenantUsers.userId))
 *     .where(and(eq(tenantUsers.tenantId, ctx.tenantId), staffOnly(ctx)))
 *
 * A service with no context at hand passes the app's contracts instead: `staffOnly(contracts)`, with
 * `import { contracts } from '@rocketflare/shared/contracts'`.
 *
 * It says nothing about the organisation, so the tenant predicate stays. `role` is the column to
 * read when the query names the table by an alias. In an app with no external role it leaves out
 * only a role the app no longer declares.
 */
export function staffOnly(from: RoleSource, role: AnyColumn = tenantUsers.role): SQL {
  const staff = staffRolesOf(from)
  return staff ? inArray(role, [...staff]) : sql`true`
}
/**
 * The gate a plugin puts on its MOUNT, never on each route.
 *
 * One middleware beneath the whole prefix means a surface that ships dark is dark as a whole,
 * declared once like auth. It answers **404 `feature_disabled`, not 403**: a 403 confirms the
 * feature exists, which is exactly what an unreleased surface must not do.
 */
/**
 * Role predicates, for the handful of decisions CASL deliberately does not express.
 *
 * `isOwnerLevel` is the one to reach for when an action is irreversible (deleting the tenant,
 * transferring ownership): `manage Tenant` is held by `support` and by every global admin, so it is
 * the wrong question. `seesAllRows(auth, unit?)` is row visibility: a global admin, or a role the
 * app's matrix gives `seesAllRows` (owner, admin and support in the kit's), in the unit if named.
 * For a power, ask the ability (`ctx.can`) instead.
 */
export { isGlobalAdmin, isOwnerLevel, requireFeature, seesAllRows }

/**
 * Who is asking, flattened — the half of the auth context a plugin has any business reading.
 *
 * Deliberately NOT the core `AuthContext`: that carries `ability`, `session` and
 * `accessRequestStatus`, none of which a plugin should be reasoning about, and all of which are
 * things core wants to be free to change. What is here is what the measurement found plugins
 * actually using.
 */
export interface PluginAuth {
  user: User
  userId: string
  /**
   * The API key that authenticated this request (its `api_keys.id`), or `null` for anything else: a
   * browser session, and an AI client over MCP. `actor.via` tells those apart. Never the secret. What a per-client limit or an audit line keys on: `userId` is the
   * key's CREATOR, so every key one person made shares it.
   */
  apiKeyId: string | null
  /** The active organisation — the ONLY tenant id a query may filter by. */
  tenantId: string
  /** The TENANT role. Unchanged by any domain grant. */
  role: MembershipRole | null
  /**
   * Admin-level in the TENANT: owner, admin, support or a global admin. A domain grant never
   * changes it, so code that decides unit-level power on it keeps its meaning when grants appear.
   */
  isAdmin: boolean
  /**
   * The role inside the unit whose mount is answering — `role`, raised by a domain grant when
   * one of the person's groups holds a higher one in this unit. `role` on a core route.
   */
  unitRole: MembershipRole | null
  /**
   * Admin-level inside this unit (`seesAllRows(auth, unitId)`): `isAdmin`, or a group granted
   * `admin` here. Switch a unit-level power check from `isAdmin` to this when grants should count.
   * Inside ANOTHER unit's public function it still names the CALLER's unit: the callee decides
   * its own powers with `ctx.can` on its own subjects, which already follow the callee's grant.
   */
  isUnitAdmin: boolean
  isOwner: boolean
  isGlobalAdmin: boolean
  /** Flags on for this organisation. Read with `hasFeature`, never through the ability. */
  features: readonly string[]
}

/** `true` when this deployment ships the surface AND this organisation has it yet: kit-core's one check. */
export { hasFeature } from '@rocketflare/kit-core/features/internal/flags'

/** The two-argument ability check, as a plugin's own helper takes it. */
export type AbilityCheck = (action: Actions, subject: Subjects) => boolean
