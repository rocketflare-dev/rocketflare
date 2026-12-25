/**
 * The member rules on their own (`lib/member-access.ts`, `hooks/useMemberAccess.ts`): what the
 * screen-level matrix (`members-access.test.tsx`) cannot tell apart because the page hides a
 * whole column, or because every built-in role holds both abilities.
 */

import { contracts } from '@kit-app/shared/units'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { makeSession, renderWithProviders } from '@rocketflare/kit-testkit/integration'
import { describe, expect, it } from 'vitest'
import {
  canRemoveMember,
  type MemberActor,
  memberRoleLocked,
} from '../../src/components/permissions/member-access'
import { useMemberAccess } from '../../src/hooks/useMemberAccess'

const actor = (over: Partial<MemberActor> = {}): MemberActor => ({
  userId: 'me',
  tenantRole: 'owner',
  isGlobalAdmin: false,
  canManageMembers: true,
  ...over,
})
const row = { userId: 'other', role: 'member', source: 'manual' } as const

describe('member rules without the page', () => {
  it('offer nothing on a row to someone who cannot manage members, even an owner', () => {
    const viewer = actor({ canManageMembers: false })
    expect(canRemoveMember(viewer, row, contracts.roles)).toBe(false)
    expect(memberRoleLocked(viewer, row, contracts.roles)).toBe(true)
    expect(canRemoveMember(actor(), row, contracts.roles)).toBe(true)
    expect(memberRoleLocked(actor(), row, contracts.roles)).toBe(false)
  })

  it('keep an external user external: the role is locked, removal is offered', () => {
    const roles = buildRoleContracts({
      partner: { label: 'Partner', rank: 50, like: 'member', external: true },
    })
    const partner = { ...row, role: 'partner' as never }
    expect(memberRoleLocked(actor(), partner, roles)).toBe(true)
    expect(canRemoveMember(actor(), partner, roles)).toBe(true)
    expect(memberRoleLocked(actor(), row, roles)).toBe(false)
  })

  it('read Edit groups from `manage Group`, not from `manage TenantMember`', () => {
    let access: ReturnType<typeof useMemberAccess> | undefined
    function Probe() {
      access = useMemberAccess()
      return null
    }
    renderWithProviders(<Probe />, {
      session: makeSession({ permissions: [['manage', 'TenantMember']] }),
    })
    expect(access?.canManageMembers).toBe(true)
    expect(access?.canManageGroups).toBe(false)
    renderWithProviders(<Probe />, { session: makeSession({ permissions: [['manage', 'Group']] }) })
    expect(access?.canManageMembers).toBe(false)
    expect(access?.canManageGroups).toBe(true)
  })
})
