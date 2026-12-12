/**
 * `rolesThatCan(ctx, action, subject)`: the roles a plugin derives a SQL role list from. It reads
 * the app's matrix AND every unit's grants, so a plugin subject the core matrix never names is
 * answered, and a role the app adds moves the answer.
 *
 * Under the kit's cells with the app's own roles added (`kitDefaultRoleMatrix`): the built-in
 * roles' answers are exact, and each role the app adds answers as the role it is `like` (a core
 * subject) or receives grants as (`unitGrantsAs`, a plugin's). The kit's matrix alone, exactly, is
 * `apps/web/tests/kit-only/roles-that-can-kit.test.ts`.
 */
import {
  buildRoleContracts,
  type RoleContract,
  type RoleContracts,
} from '@rocketflare/kit-contracts/registry/roles'
import { BUILT_IN_ROLES, kitRoles, withAppRoles } from '@rocketflare/kit-core/permissions/roles'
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

const BUILT_IN: readonly string[] = BUILT_IN_ROLES
const builtIn = (roles: readonly string[]) => roles.filter(r => BUILT_IN.includes(r))
/** The roles the app adds, with their contracts: none in the kit, the app's `APP_ROLES` in a copy. */
const addedRoles = (): [string, RoleContract][] =>
  Object.entries(
    (kitDefaultRoleMatrix().contracts as RoleContracts | undefined)?.definitions ?? {}
  ).filter(([role]) => !BUILT_IN.includes(role))

describe('rolesThatCan', () => {
  it("answers a plugin's own subject from its grants, in the matrix's order", () => {
    const ctx = unitsWith(kitDefaultRoleMatrix())
    const manage = rolesThatCan(ctx, 'manage', SITE)
    const read = rolesThatCan(ctx, 'read', SITE)
    expect(builtIn(manage)).toEqual(['owner', 'admin'])
    expect(builtIn(read)).toEqual(['owner', 'admin', 'member'])
    for (const [role, contract] of addedRoles()) {
      const as = contract.unitGrantsAs
      expect(manage.includes(role), role).toBe(as !== null && builtIn(manage).includes(as))
      expect(read.includes(role), role).toBe(as !== null && builtIn(read).includes(as))
    }
    expect(rolesThatCan(ctx, 'delete', 'Trace' as Subjects)).toEqual([])
  })

  it('answers a core subject from the matrix', () => {
    const ctx = unitsWith(kitDefaultRoleMatrix())
    const manage = rolesThatCan(ctx, 'manage', 'TenantMember')
    expect(builtIn(manage)).toEqual(['owner', 'admin'])
    for (const [role, contract] of addedRoles())
      expect(manage.includes(role), role).toBe(
        contract.like !== null && builtIn(manage).includes(contract.like)
      )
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
