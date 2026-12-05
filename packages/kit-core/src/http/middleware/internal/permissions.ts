/**
 * Route-level authorisation helpers over the request's CASL ability. Everything reads
 * `c.get('auth')` — set by `authMiddleware` — and THROWS typed errors so `error-handler.ts` renders
 * the shared envelope; nothing here builds a Response. Owner-only decisions use `isOwnerLevel`
 * (explicit role), never `can('manage', 'Tenant')`, which `support` and global admins also hold.
 * What a role IS beyond its rules (sees every row, the platform's role) is read from the matrix's
 * role properties (`seesAllRows`, `rolePropertiesOf`), never from its name.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import type {
  Actions,
  CoreSubject,
  Subjects,
} from '@rocketflare/kit-contracts/registry/permissions'
import { abilityRoles } from '../../../permissions/internal/abilities'
import { assertCan } from '../../../permissions/internal/assert-can'
import { type DomainRoles, unitRoleOf } from '../../../permissions/internal/domains'
import {
  kitRoles,
  type RoleMatrix,
  type RoleProperties,
  roleHolds,
  roleProperties,
} from '../../../permissions/roles'
import { ForbiddenError, UnauthorizedError } from '../../errors'
import type { AppContext, AuthContext } from '../../types'

/** The auth context or a 401 — for helpers that must not run unauthenticated. */
export function requireAuth(c: AppContext): AuthContext {
  const auth = c.get('auth')
  if (!auth) throw new UnauthorizedError()
  return auth
}

/**
 * The refusal for a session with no organisation on a route that needs one: 403
 * `pending_approval` while its access request waits, else 403 `no_tenant`. `withAuthAndDb` and
 * `requireFeature` answer the same.
 */
export function noTenantError(auth: AuthContext): ForbiddenError {
  return auth.accessRequestStatus === 'pending'
    ? new ForbiddenError('Your access request is awaiting approval', ERROR_CODES.pendingApproval)
    : new ForbiddenError('No organisation selected', ERROR_CODES.noTenant)
}

/** `true` when the request may `action` the `subject`; `false` when unauthenticated. */
export function can(c: AppContext, action: Actions, subject: Subjects): boolean {
  return c.get('auth')?.ability.can(action, subject) ?? false
}

/**
 * Throw 401 without auth, 403 `forbidden` without the permission; otherwise return the auth
 * context so a handler can chain: `const { tenantId } = guardPermission(c, 'manage', 'ApiKey')`.
 */
export function guardPermission(c: AppContext, action: Actions, subject: Subjects): AuthContext {
  const auth = requireAuth(c)
  assertCan(auth.ability, action, subject)
  return auth
}

/** The subset of `AuthContext` the role helpers need — so tests and services can pass a literal. */
export interface RoleView {
  isGlobalAdmin: boolean
  tenantUser: { role: MembershipRole } | null
  /** Per-unit roles raised by domain grants (`AuthContext.domainRoles`); read only with a unit. */
  domainRoles?: DomainRoles
  /**
   * The request's ability (`AuthContext.ability`). The role's PROPERTIES are read from the matrix
   * it was compiled from (`abilityRoles`), so they always agree with its rules. A view without
   * one — a hand-built test context, the empty ability — is read against the kit's default.
   */
  ability?: object
  /**
   * The app's matrix, for a site that decides before the ability exists (the open units and read
   * scope in `middleware/auth.ts`, a run's requester): `roleMatrixOf(units)`. Wins over `ability`.
   */
  roles?: RoleMatrix<string>
}

/** `users.isGlobalAdmin` — the platform flag, independent of any tenant role. */
export function isGlobalAdmin(session: RoleView): boolean {
  return session.isGlobalAdmin === true
}

/** Irreversible tenant actions: explicit `owner` (or global admin), NOT `manage Tenant`. */
export function isOwnerLevel(session: RoleView): boolean {
  return isGlobalAdmin(session) || session.tenantUser?.role === 'owner'
}

/** The view's matrix (`roles`, else its ability's); the kit's default for a view with neither. */
export function rolesOf(session: Pick<RoleView, 'ability' | 'roles'>): RoleMatrix<string> {
  return session.roles ?? abilityRoles(session.ability) ?? kitRoles
}

/**
 * The role this person acts with: in `unit` (a domain grant may raise it there), else the tenant
 * role; null without a membership.
 */
export function roleIn(session: RoleView, unit?: string): MembershipRole | null {
  return unitRoleOf(session.tenantUser?.role ?? null, session.domainRoles, unit)
}

/**
 * The properties of the role this person acts with (in `unit`, else the tenant). A global admin
 * holds none through a role: ask {@link seesAllRows}, which counts the platform flag.
 */
export function rolePropertiesOf(session: RoleView, unit?: string): RoleProperties {
  return roleProperties(rolesOf(session), roleIn(session, unit))
}

/**
 * Row visibility does not narrow this person (in `unit`, else the tenant): a global admin, or a
 * role with `seesAllRows` (owner, admin and support in the kit's matrix). The bypass of every
 * visibility predicate (`accessScopeOf`), the opener of units restricted to groups, and who sees a
 * unit's `groups`-stamped prompts.
 */
export function seesAllRows(session: RoleView, unit?: string): boolean {
  return isGlobalAdmin(session) || rolePropertiesOf(session, unit).seesAllRows
}

/**
 * The role this person acts with in `unit` (else the tenant) holds `action` on every record of
 * `subject` in the matrix (`roleHolds`), or they are a global admin. How a decision about a UNIT is
 * asked of the matrix: the request's ability is compiled on the tenant role, and a domain grant
 * raises the role inside one unit only.
 */
export function holdsIn(
  session: RoleView,
  unit: string | undefined,
  action: Actions,
  subject: CoreSubject
): boolean {
  return (
    isGlobalAdmin(session) || roleHolds(rolesOf(session), roleIn(session, unit), action, subject)
  )
}

/**
 * @deprecated Use `seesAllRows(session, unit)` for row visibility, or ask the ability what is being
 * decided (`ability.can('manage', 'TenantMember')`).
 *
 * The same set that bypasses row visibility: a global admin, or a role with `seesAllRows` (owner,
 * admin and support in the kit's matrix), in `unit` when one is named (a domain grant may raise a
 * member to admin there; `'core'` and an id no grant names answer as the tenant does).
 */
export function isAdminLevel(session: RoleView, unit?: string): boolean {
  return seesAllRows(session, unit)
}

/** Throw 403 unless `isOwnerLevel` — the explicit check the matrix defers to routes. */
export function guardOwner(c: AppContext): AuthContext {
  const auth = requireAuth(c)
  if (!isOwnerLevel(auth)) throw new ForbiddenError('Only the organisation owner can do this')
  return auth
}
