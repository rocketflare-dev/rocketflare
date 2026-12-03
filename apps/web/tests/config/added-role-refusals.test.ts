/**
 * What an app's added role may not be, refused where it is declared (`buildRoleContracts`) or
 * where the matrix is checked (`checkMatrix`): a built-in's name, the platform's role, a rank at or
 * above owner's, a cell governing the organisation, a definition without its three properties.
 */
import { buildRoleContracts, RoleDeclarationError } from '@rocketflare/kit-contracts/registry/roles'
import { describe, expect, it } from 'vitest'
import {
  checkMatrix,
  kitRoles,
  type RoleMatrix,
  RoleMatrixInvariantError,
  withAppRoles,
  withCells,
} from '@rocketflare/kit-core/permissions/internal'

const REVIEWER = { label: 'Reviewer', rank: 150, like: 'member' } as const
const added = () => withAppRoles(kitRoles, buildRoleContracts({ reviewer: REVIEWER }))

const refused = (m: RoleMatrix<string>): string[] => {
  try {
    checkMatrix(m)
  } catch (err) {
    if (err instanceof RoleMatrixInvariantError) return [...err.violations]
    throw err
  }
  return []
}

describe('an added role is refused', () => {
  it('when it takes a built-in name, or the platform flag', () => {
    for (const name of ['owner', 'admin', 'member', 'support', 'globalAdmin']) {
      expect(() => buildRoleContracts({ [name]: REVIEWER })).toThrow(RoleDeclarationError)
    }
  })

  it('when its rank is not below owner’s', () => {
    expect(() => buildRoleContracts({ boss: { ...REVIEWER, rank: 300 } })).toThrow(/rank/)
    expect(() => buildRoleContracts({ boss: { ...REVIEWER, rank: 999 } })).toThrow(/rank/)
  })

  it('when the matrix makes it the platform’s role', () => {
    const m = added()
    const platform = {
      ...m,
      roles: { ...m.roles, reviewer: { ...m.roles.reviewer, platform: true } },
    } as RoleMatrix<string>
    expect(refused(platform)).toEqual([
      expect.stringMatching(/^reviewer: only the kit.s support is the platform.s role/),
    ])
  })

  it('when its cells govern the organisation (the owner’s)', () => {
    expect(refused(withCells(added(), 'reviewer', { Tenant: ['manage'] }))).toEqual([
      expect.stringMatching(/^reviewer on Tenant: an added role reads the organisation at most/),
    ])
    expect(refused(withCells(added(), 'reviewer', { Tenant: ['read'] }))).toEqual([])
  })

  it('when a definition lacks one of its three properties', () => {
    const m = added()
    const { countsAsMember: _dropped, ...rest } = m.roles.reviewer as unknown as Record<
      string,
      unknown
    >
    const missing = { ...m, roles: { ...m.roles, reviewer: rest } } as unknown as RoleMatrix<string>
    expect(refused(missing)).toEqual(['reviewer: "countsAsMember" is true or false'])
  })

  it('when the matrix holds a role nobody declared, or a declared one it lacks', () => {
    const m = added()
    const guest = { ...m, roles: { ...m.roles, guest: m.roles.member } } as RoleMatrix<string>
    expect(refused(guest)).toEqual([
      expect.stringMatching(/"guest" is not a built-in role and the app does not declare it/),
    ])
    const { reviewer: _gone, ...rest } = m.roles as Record<string, unknown>
    expect(refused({ ...m, roles: rest } as unknown as RoleMatrix<string>)).toEqual([
      'role "reviewer" is declared (APP_ROLES) but not in the matrix (withAppRoles)',
    ])
  })

  it('and a declared one, with none of that, is accepted', () => {
    expect(refused(added())).toEqual([])
  })
})
