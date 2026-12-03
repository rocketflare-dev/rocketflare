/**
 * `resolveDomainRoles` — how held domain grants fold into per-unit roles. Grants only raise, only
 * member → admin, and nothing at all without a membership.
 */

import { resolveDomainRoles, unitRoleOf } from '@rocketflare/kit-core/permissions/internal'
import { describe, expect, it } from 'vitest'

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

  it('gives nothing without a membership', () => {
    expect(resolveDomainRoles(null, [{ domain: 'hr', role: 'admin' }])).toEqual({})
    expect(unitRoleOf(null, { hr: 'admin' }, 'hr')).toBeNull()
  })
})
