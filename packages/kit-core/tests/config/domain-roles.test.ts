/**
 * `resolveDomainRoles` — how held domain grants fold into per-unit roles. Grants only raise, only
 * member → admin, and nothing at all without a membership.
 */

import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { describe, expect, it } from 'vitest'
import { resolveDomainRoles, unitRoleOf } from '../../src/permissions/internal'

describe('resolveDomainRoles', () => {
  it('is empty with no grants, so every unit runs on the tenant role', () => {
    expect(resolveDomainRoles('member', [])).toEqual({})
    expect(unitRoleOf('member', {}, 'hr')).toBe('member')
  })

  it('raises a member to the best grant per unit, and leaves other units alone', () => {
    const roles = resolveDomainRoles('member', [
      { domain: 'hr', role: 'member' },
      { domain: 'hr', role: 'admin' },
      { domain: 'sales', role: 'member' },
    ])
    expect(roles).toEqual({ hr: 'admin' })
    expect(unitRoleOf('member', roles, 'hr')).toBe('admin')
    expect(unitRoleOf('member', roles, 'sales')).toBe('member')
    expect(unitRoleOf('member', roles, undefined)).toBe('member')
  })

  it('never changes an admin, an owner or a support visitor', () => {
    for (const role of ['admin', 'owner', 'support'] as const) {
      expect(resolveDomainRoles(role, [{ domain: 'hr', role: 'admin' }])).toEqual({})
    }
  })

  it('never raises a confined role (an outside party), while another added role is raised', () => {
    const roles = buildRoleContracts({
      outsider: { label: 'Outsider', rank: 50, like: 'member', confinedTo: ['/api/x'] },
      helper: { label: 'Helper', rank: 50, like: 'member' },
    })
    const grants = [
      { domain: 'hr', role: 'admin' as const },
      { domain: 'sales', role: 'member' as const },
    ]
    // The kit's registry declares no added role, so these keys are cast to the role type.
    expect(resolveDomainRoles('outsider' as never, grants, roles)).toEqual({})
    expect(resolveDomainRoles('helper' as never, grants, roles)).toEqual({
      hr: 'admin',
      sales: 'member',
    })
  })

  it('gives nothing without a membership', () => {
    expect(resolveDomainRoles(null, [{ domain: 'hr', role: 'admin' }])).toEqual({})
    expect(unitRoleOf(null, { hr: 'admin' }, 'hr')).toBeNull()
  })
})
