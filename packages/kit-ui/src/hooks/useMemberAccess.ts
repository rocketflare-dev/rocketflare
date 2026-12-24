/**
 * The member rules (`components/permissions/member-access.ts`) bound to the signed-in person: what
 * People, Invite and General may offer. One place decides; a screen asks.
 */
import type { Member, TenantRole } from '@rocketflare/kit-contracts/org/tenants'
import { isExternalRoleIn } from '@rocketflare/kit-contracts/registry/roles'
import { useMemo } from 'react'
import {
  assignableRolesFor,
  canDeleteTenant,
  canEditTenantSlug,
  canManageOwners,
  canRemoveMember,
  type MemberActor,
  memberRoleLocked,
  offeredRoles,
} from '../components/permissions/member-access'
import { useContracts } from '../kit-ui'
import { useAuth } from './useAuth'
import { usePermissions } from './usePermissions'

type Row = Pick<Member, 'userId' | 'role' | 'source'>

export interface MemberAccess {
  actor: MemberActor
  /** `manage TenantMember`: change roles, remove, invite. */
  canManageMembers: boolean
  /** `manage Group`: edit a member's groups. */
  canManageGroups: boolean
  /** Touch owner rows and give the owner role. */
  canManageOwners: boolean
  /** The roles this person may give: the app's, highest first. */
  assignableRoles: TenantRole[]
  /** Every role the app lets anyone give (a global admin's approval offers these). */
  offeredRoles: TenantRole[]
  roleLocked: (m: Row) => boolean
  canRemove: (m: Row) => boolean
  /** An outside person (an `external` role): never in a group, never given a staff role from a list. */
  isExternal: (m: Pick<Row, 'role'>) => boolean
  /** The organisation's slug is editable. */
  canEditSlug: boolean
  /** The organisation may be deleted from here. */
  canDeleteTenant: boolean
}

export function useMemberAccess(): MemberAccess {
  const { user, tenant, isGlobalAdmin, tenancyMode } = useAuth()
  const { can } = usePermissions()
  const canManageMembers = can('manage', 'TenantMember')
  const canManageGroups = can('manage', 'Group')
  const { roles } = useContracts()
  return useMemo(() => {
    const actor: MemberActor = {
      userId: user?.id ?? null,
      tenantRole: tenant?.role ?? null,
      isGlobalAdmin,
      canManageMembers,
    }
    return {
      actor,
      canManageMembers,
      canManageGroups,
      canManageOwners: canManageOwners(actor),
      assignableRoles: assignableRolesFor(actor, roles),
      offeredRoles: offeredRoles(roles),
      roleLocked: m => memberRoleLocked(actor, m, roles),
      canRemove: m => canRemoveMember(actor, m, roles),
      isExternal: m => isExternalRoleIn(roles, m.role),
      canEditSlug: canEditTenantSlug(actor, tenancyMode),
      canDeleteTenant: canDeleteTenant(actor, tenancyMode),
    }
  }, [user?.id, tenant?.role, isGlobalAdmin, canManageMembers, canManageGroups, tenancyMode, roles])
}
