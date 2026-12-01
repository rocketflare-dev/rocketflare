/**
 * Who may change which member, and who may touch the organisation's owner-only settings — the
 * rules the People, Invite and General screens show. Pure: the screens get them bound to the
 * signed-in person through `useMemberAccess()` (`hooks/useMemberAccess.ts`). All cosmetic: the
 * server enforces every one of them; this keeps the screens from offering what it would refuse.
 *
 * - `manage TenantMember` (owner, admin, support, global admin) changes roles, removes, invites.
 * - Owner rows, and the owner role itself, need the explicit `owner` role or a global admin:
 *   `manage Tenant` is also held by support and global admins, so an ability cannot say it.
 * - Nobody changes or removes their own row; `support` is not an assignable role, so its rows are
 *   read-only; an owner is never removed from here; an IdP-managed row (`source: 'idp'`) belongs
 *   to the identity provider.
 * - The slug and deleting the organisation are owner-only and exist only under multi-tenancy (a
 *   global admin may also change the slug).
 */
import type { TenancyMode } from '@rocketflare/shared/auth'
import { type Member, type TenantRole, tenantRoleSchema } from '@rocketflare/shared/tenants'

/** The signed-in person, as far as the member rules need them. */
export interface MemberActor {
  userId: string | null
  /** Their role in the active organisation (`support` included), or null with none. */
  tenantRole: string | null
  isGlobalAdmin: boolean
  /** `can('manage', 'TenantMember')`. */
  canManageMembers: boolean
}

/** The roles an invitation or a role change can give: never `support`. */
export const ASSIGNABLE_ROLES: readonly TenantRole[] = tenantRoleSchema.options

const isAssignable = (role: string): role is TenantRole =>
  (ASSIGNABLE_ROLES as readonly string[]).includes(role)

/** May touch owner rows and give the owner role. */
export function canManageOwners(actor: MemberActor): boolean {
  return actor.tenantRole === 'owner' || actor.isGlobalAdmin
}

/** The roles this person may give, in the contract's order. */
export function assignableRolesFor(actor: MemberActor): TenantRole[] {
  return ASSIGNABLE_ROLES.filter(r => r !== 'owner' || canManageOwners(actor))
}

/** The row shows a badge, not a role select. */
export function memberRoleLocked(
  actor: MemberActor,
  m: Pick<Member, 'userId' | 'role' | 'source'>
) {
  return (
    !actor.canManageMembers ||
    m.userId === actor.userId ||
    (m.role === 'owner' && !canManageOwners(actor)) ||
    m.source === 'idp' ||
    !isAssignable(m.role)
  )
}

/** The row offers Remove. */
export function canRemoveMember(actor: MemberActor, m: Pick<Member, 'userId' | 'role' | 'source'>) {
  return (
    actor.canManageMembers &&
    m.userId !== actor.userId &&
    m.role !== 'owner' &&
    m.role !== 'support' &&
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
