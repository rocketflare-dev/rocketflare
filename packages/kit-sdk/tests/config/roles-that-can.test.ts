/**
 * `rolesThatCan(ctx, action, subject)`: the roles a plugin derives a SQL role list from. It reads
 * the app's matrix AND every unit's grants, so a plugin subject the core matrix never names is
 * answered, and a role the app adds moves the answer.
 */
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { kitRoles, withAppRoles } from '@rocketflare/kit-core/permissions/roles'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { rolesThatCan } from '@rocketflare/kit-sdk/access'
import type { Subjects } from '@rocketflare/kit-sdk/auth'
import { kitDefaultRoleMatrix } from '@rocketflare/kit-testkit/fixtures/roles'
import { describe, expect, it } from 'vitest'

const SITE = 'Site' as Subjects

const sitesFixture: CoreUnit = {
  id: 'sites-fixture',
  kind: 'plugin',
  grants: {
    owner: can => can('manage', SITE),
    admin: can => can('manage', SITE),
    member: can => can('read', SITE),
  },
}

const unitsWith = (matrix: Parameters<typeof createKitCoreUnit>[0]) => ({
  units: [createKitCoreUnit(matrix), sitesFixture] as const,
})

describe('rolesThatCan', () => {
  it("answers a plugin's own subject from its grants, in the matrix's order", () => {
    const ctx = unitsWith(kitDefaultRoleMatrix())
    expect(rolesThatCan(ctx, 'manage', SITE)).toEqual(['owner', 'admin'])
    expect(rolesThatCan(ctx, 'read', SITE)).toEqual(['owner', 'admin', 'member'])
    expect(rolesThatCan(ctx, 'delete', 'Trace' as Subjects)).toEqual([])
  })

  it('answers a core subject from the matrix', () => {
    const ctx = unitsWith(kitDefaultRoleMatrix())
    expect(rolesThatCan(ctx, 'manage', 'TenantMember')).toEqual(['owner', 'admin'])
  })

  it('leaves the platform role out unless asked', () => {
    const ctx = unitsWith(kitDefaultRoleMatrix())
    const all = rolesThatCan(ctx, 'manage', 'TenantMember', { platform: true })
    expect(all).toEqual(expect.arrayContaining(['owner', 'admin']))
    expect(all.length).toBeGreaterThanOrEqual(rolesThatCan(ctx, 'manage', 'TenantMember').length)
  })

  it('moves with a role the app adds: it takes the grants of the role it is like', () => {
    const reviewer = { label: 'Reviewer', rank: 150, like: 'member' } as const
    const ctx = unitsWith(withAppRoles(kitRoles, buildRoleContracts({ reviewer })))
    expect(rolesThatCan(ctx, 'read', SITE)).toContain('reviewer')
    expect(rolesThatCan(ctx, 'manage', SITE)).not.toContain('reviewer')
  })
})
