/**
 * Who may change which member, and who may touch the organisation's owner-only settings — the
 * rules the People, Invite and General screens show. Pure: the screens get them bound to the
 * signed-in person through `useMemberAccess()` (`hooks/useMemberAccess.ts`). All cosmetic: the
 * server enforces every one of them; this keeps the screens from offering what it would refuse.
 *
 * - `manage TenantMember` (owner, admin, support, global admin) changes roles, removes, invites.
 * - Owner rows, and the owner role itself, need the explicit `owner` role or a global admin:
 *   `manage Tenant` is also held by support and global admins, so an ability cannot say it.
 * - Nobody changes or removes their own row; a platform role (`support`) is not assignable, so its
 *   rows are read-only; an owner is never removed from here; an IdP-managed row (`source: 'idp'`)
 *   belongs to the identity provider.
 * - An external user's role (`external: true`) is a badge, not a select: making an outside person
 *   staff is not one mis-click away. They are in no group; Remove ends their membership.
 * - The roles are the app's (`useContracts().roles`): an added role is offered like the kit's, and
 *   a row holding a role the app no longer declares stays editable, so an owner can repair it.
 * - The slug and deleting the organisation are owner-only and exist only under multi-tenancy (a
 *   global admin may also change the slug).
 */
import type { TenancyMode } from '@rocketflare/kit-contracts/identity/auth'
import {
  type Member,
  type TenantRole,
  tenantRoleSchema,
} from '@rocketflare/kit-contracts/org/tenants'
import {
  isExternalRoleIn,
  type RoleContracts,
  roleIn,
} from '@rocketflare/kit-contracts/registry/roles'

/** The app's roles, as its contracts carry them (`useContracts().roles`). */
export type MemberRoles = Pick<RoleContracts, 'keys' | 'definitions'>

/** The signed-in person, as far as the member rules need them. */
export interface MemberActor {
  userId: string | null
  /** Their role in the active organisation (`support` included), or null with none. */
  tenantRole: string | null
  isGlobalAdmin: boolean
  /** `can('manage', 'TenantMember')`. */
  canManageMembers: boolean
}

/**
 * The kit's roles an invitation or a role change can give: never `support`.
 * @deprecated The app's are `assignableRolesFor(actor, roles)`, over its role contracts.
 */
export const ASSIGNABLE_ROLES: readonly TenantRole[] = tenantRoleSchema.options

/** A role an invitation or a role change can give here: declared, offered, never the platform's. */
const isAssignable = (roles: MemberRoles, role: string): role is TenantRole => {
  const contract = roleIn(roles, role)
  return !!contract && contract.invite && !contract.platform
}

/** May touch owner rows and give the owner role. */
export function canManageOwners(actor: MemberActor): boolean {
  return actor.tenantRole === 'owner' || actor.isGlobalAdmin
}

/** Every role an invitation, a role change or an approval may give here, highest first. */
export function offeredRoles(roles: MemberRoles): TenantRole[] {
  return roles.keys.filter((r): r is TenantRole => isAssignable(roles, r))
}

/** The roles this person may give, highest first (the contracts' order). */
export function assignableRolesFor(actor: MemberActor, roles: MemberRoles): TenantRole[] {
  return offeredRoles(roles).filter(r => r !== 'owner' || canManageOwners(actor))
}

/** The row shows a badge, not a role select. */
export function memberRoleLocked(
  actor: MemberActor,
  m: Pick<Member, 'userId' | 'role' | 'source'>,
  roles: MemberRoles
) {
  return (
    !actor.canManageMembers ||
    m.userId === actor.userId ||
    (m.role === 'owner' && !canManageOwners(actor)) ||
    m.source === 'idp' ||
    isExternalRoleIn(roles, m.role) ||
    // A platform role is read-only; one the app no longer declares is not, so it can be repaired.
    !!roleIn(roles, m.role)?.platform
  )
}

/** The row offers Remove. */
export function canRemoveMember(
  actor: MemberActor,
  m: Pick<Member, 'userId' | 'role' | 'source'>,
  roles: MemberRoles
) {
  return (
    actor.canManageMembers &&
    m.userId !== actor.userId &&
    m.role !== 'owner' &&
    !roleIn(roles, m.role)?.platform &&
    m.source !== 'idp'
  )
}

/** The organisation's URL slug is editable. */
export function canEditTenantSlug(actor: MemberActor, tenancyMode: TenancyMode): boolean {
  return canManageOwners(actor) && tenancyMode === 'multi'
}

/** The danger zone (delete the organisation) shows: the explicit owner, multi-tenancy only. */
export function canDeleteTenant(actor: MemberActor, tenancyMode: TenancyMode): boolean {
  return actor.tenantRole === 'owner' && tenancyMode === 'multi'
}
