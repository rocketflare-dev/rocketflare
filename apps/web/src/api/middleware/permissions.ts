/**
 * Route-level authorisation helpers over the request's CASL ability. Everything reads
 * `c.get('auth')` — set by `authMiddleware` — and THROWS typed errors so `error-handler.ts` renders
 * the shared envelope; nothing here builds a Response. Owner-only decisions use `isOwnerLevel`
 * (explicit role), never `can('manage', 'Tenant')`, which `support` and global admins also hold.
 */
import type { Actions, Subjects } from '@rocketflare/shared/permissions'
import type { MembershipRole } from '@rocketflare/shared/tenants'
import { type DomainRoles, unitRoleOf } from '../../permissions/domains'
import type { AppContext, AuthContext } from '../types'
import { ForbiddenError, UnauthorizedError } from '../utils/core/errors'

/** The auth context or a 401 — for helpers that must not run unauthenticated. */
export function requireAuth(c: AppContext): AuthContext {
  const auth = c.get('auth')
  if (!auth) throw new UnauthorizedError()
  return auth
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
  if (!auth.ability.can(action, subject)) {
    throw new ForbiddenError(`You do not have permission to ${action} ${subject}`)
  }
  return auth
}

/** The subset of `AuthContext` the role helpers need — so tests and services can pass a literal. */
export interface RoleView {
  isGlobalAdmin: boolean
  tenantUser: { role: MembershipRole } | null
  /** Per-unit roles raised by domain grants (`AuthContext.domainRoles`); read only with a unit. */
  domainRoles?: DomainRoles
}

/** `users.isGlobalAdmin` — the platform flag, independent of any tenant role. */
export function isGlobalAdmin(session: RoleView): boolean {
  return session.isGlobalAdmin === true
}

/** Irreversible tenant actions: explicit `owner` (or global admin), NOT `manage Tenant`. */
export function isOwnerLevel(session: RoleView): boolean {
  return isGlobalAdmin(session) || session.tenantUser?.role === 'owner'
}

/**
 * May administer members / invitations / keys: owner, admin, support, or global admin.
 *
 * With no `unit` this is the TENANT answer, and every existing caller keeps that meaning. With a
 * unit id (an app domain or a plugin) it is the answer inside that unit: a domain grant may raise
 * a member to admin there. `'core'` and an id no grant names answer as the tenant does.
 */
export function isAdminLevel(session: RoleView, unit?: string): boolean {
  if (isGlobalAdmin(session)) return true
  const role = unitRoleOf(session.tenantUser?.role ?? null, session.domainRoles, unit)
  return role === 'owner' || role === 'admin' || role === 'support'
}

/** Throw 403 unless `isOwnerLevel` — the explicit check the matrix defers to routes. */
export function guardOwner(c: AppContext): AuthContext {
  const auth = requireAuth(c)
  if (!isOwnerLevel(auth)) throw new ForbiddenError('Only the organisation owner can do this')
  return auth
}
