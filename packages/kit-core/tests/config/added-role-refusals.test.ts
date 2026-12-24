/**
 * What an app's added role may not be, refused where it is declared (`buildRoleContracts`) or
 * where the matrix is checked (`checkMatrix`): a built-in's name, the platform's role, a rank at or
 * above owner's, a cell governing the organisation, a definition without its three properties.
 */
import {
  buildRoleContracts,
  CONFINABLE_KIT_PREFIXES,
  isExternalRoleIn,
  RoleDeclarationError,
} from '@rocketflare/kit-contracts/registry/roles'
import { describe, expect, it } from 'vitest'
import { unitsMiddleware } from '../../src/http/middleware/units'
import {
  checkMatrix,
  kitRoles,
  type RoleMatrix,
  RoleMatrixInvariantError,
  withAppRoles,
  withCells,
} from '../../src/permissions/internal'
import { createKitCoreUnit } from '../../src/unit'
import type { CoreUnit } from '../../src/units/units'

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

  it('when a field is misspelt, so it never declares staff by accident', () => {
    const outside = { label: 'Partner', rank: 50, like: 'member' }
    for (const field of ['externl', 'External', 'confinedto', 'permissions']) {
      expect(
        () => buildRoleContracts({ partner: { ...outside, [field]: true } as never }),
        field
      ).toThrow(new RegExp(`partner: "${field}" is not a field of a role`))
    }
    expect(() =>
      buildRoleContracts({
        partner: { ...outside, external: true } as never,
        all: {
          ...REVIEWER,
          tone: 'info',
          invite: true,
          idp: true,
          countsAsMember: true,
          seesAllRows: false,
          unitGrantsAs: null,
          confinedTo: ['/api/x'],
          external: false,
        } as never,
      })
    ).not.toThrow()
  })

  it('when it is confined to nothing, to a path outside /api/, or with an admin’s authority', () => {
    const confined = (extra: Record<string, unknown>) => () =>
      buildRoleContracts({ outsider: { ...REVIEWER, ...extra } as never })
    expect(confined({ confinedTo: [] })).toThrow(/outsider: confinedTo lists at least one/)
    for (const prefix of [
      '/api',
      '/api/',
      '/auth/session',
      '/api/x/',
      '/api/../members',
      'api/x',
    ]) {
      expect(confined({ confinedTo: [prefix] }), prefix).toThrow(/is not a path below \/api\//)
    }
    expect(confined({ like: 'admin', confinedTo: ['/api/x'] })).toThrow(/never an admin/)
    expect(confined({ unitGrantsAs: 'admin', confinedTo: ['/api/x'] })).toThrow(/never an admin/)
    const ok = buildRoleContracts({ outsider: { ...REVIEWER, confinedTo: ['/api/x', '/api/y/z'] } })
    expect(ok.definitions.outsider.confinedTo).toEqual(['/api/x', '/api/y/z'])
    expect(ok.definitions.member.confinedTo).toBeNull()
  })

  it('when confined with an owner’s or admin’s unit grants, or ranked at admin or above', () => {
    const confined = (extra: Record<string, unknown>) => () =>
      buildRoleContracts({ outsider: { ...REVIEWER, confinedTo: ['/api/x'], ...extra } as never })
    expect(confined({ unitGrantsAs: 'owner' })).toThrow(/never an admin/)
    expect(confined({ rank: 200 })).toThrow(/not below admin's \(200\)/)
    expect(confined({ unitGrantsAs: null, rank: 199 })).not.toThrow()
    // An unconfined role never receives an owner's unit grants either.
    expect(() =>
      buildRoleContracts({ boss: { ...REVIEWER, unitGrantsAs: 'owner' } as never })
    ).toThrow(/unitGrantsAs is "admin", "member" or null/)
  })

  it('when confined and the matrix gives it an admin cell, every row or admin unit grants', () => {
    const outsider = () =>
      withAppRoles(
        kitRoles,
        buildRoleContracts({ outsider: { ...REVIEWER, confinedTo: ['/api/x'] } })
      )
    expect(refused(outsider())).toEqual([])
    expect(refused(withCells(outsider(), 'outsider', { ApiKey: ['manage'] }))).toEqual([
      expect.stringMatching(/^outsider on ApiKey: a confined role holds no admin cell/),
    ])
    expect(refused(withCells(outsider(), 'outsider', { TenantMember: ['update'] }))).toEqual([
      expect.stringMatching(/^outsider on TenantMember: a confined role holds no admin cell/),
    ])
    const m = outsider()
    const rows = {
      ...m,
      roles: { ...m.roles, outsider: { ...m.roles.outsider, seesAllRows: true } },
    } as RoleMatrix<string>
    expect(refused(rows)).toEqual([expect.stringMatching(/never sees every row/)])
    const grants = {
      ...m,
      roles: { ...m.roles, outsider: { ...m.roles.outsider, unitGrantsAs: 'admin' } },
    } as RoleMatrix<string>
    expect(refused(grants)).toEqual([expect.stringMatching(/unitGrantsAs is "member" or null/)])
  })

  it('when confined to a prefix no app unit answers: a kit route, or nothing', async () => {
    const units = (confinedTo: string[]) =>
      [
        createKitCoreUnit(
          checkMatrix(
            withAppRoles(kitRoles, buildRoleContracts({ outsider: { ...REVIEWER, confinedTo } }))
          )
        ),
        { id: 'cases', kind: 'plugin' },
        {
          id: 'vendor',
          kind: 'domain',
          outsideMounts: [{ path: '/api/v1/vendor', access: 'authed', reason: 'r' }],
        },
      ] as unknown as CoreUnit[]
    // Checked on the app's first request (the list may be live: nothing is read at import).
    const first = (list: CoreUnit[]) =>
      unitsMiddleware(list)({ set: () => {} } as never, async () => {})
    for (const prefix of [
      '/api/keys',
      '/api/members',
      '/api/admin',
      '/api/chat',
      '/api/agents',
      // Whole segments: a sibling of a confinable kit route is not under it.
      '/api/notificationsx',
      '/api/me-too',
    ]) {
      await expect(first(units([prefix])), prefix).rejects.toThrow(/under no app unit/)
    }
    await expect(first(units(['/api/cases/shared', '/api/v1/vendor/x']))).resolves.toBeUndefined()
  })

  it("except the kit's per-person routes, which answer only the person's own rows", async () => {
    // The kit's list, pinned: a route joins it only when every answer under it is the caller's own.
    expect(CONFINABLE_KIT_PREFIXES).toEqual(['/api/notifications', '/api/me'])
    expect(Object.isFrozen(CONFINABLE_KIT_PREFIXES)).toBe(true)
    const units = (confinedTo: string[]) =>
      [
        createKitCoreUnit(
          checkMatrix(
            withAppRoles(kitRoles, buildRoleContracts({ outsider: { ...REVIEWER, confinedTo } }))
          )
        ),
        { id: 'cases', kind: 'plugin' },
      ] as unknown as CoreUnit[]
    const first = (list: CoreUnit[]) =>
      unitsMiddleware(list)({ set: () => {} } as never, async () => {})
    for (const prefix of [
      '/api/notifications',
      '/api/notifications/unread-count',
      '/api/me',
      '/api/me/preferences',
    ]) {
      await expect(first(units(['/api/cases/shared', prefix])), prefix).resolves.toBeUndefined()
    }
    // Only a kit unit's routes: an app unit named like one claims its own /api/<id>, nothing more.
    await expect(first(units(['/api/notifications', '/api/keys']))).rejects.toThrow(
      /\/api\/keys is under no app unit/
    )
  })

  it('and a declared one, with none of that, is accepted', () => {
    expect(refused(added())).toEqual([])
  })
})

describe('an external role', () => {
  const PARTNER = { label: 'Partner', rank: 50, like: 'member', external: true } as const
  const external = (extra: Record<string, unknown> = {}) =>
    buildRoleContracts({ partner: { ...PARTNER, ...extra } as never })
  const matrixOf = () => withAppRoles(kitRoles, external())
  const changed = (extra: Record<string, unknown>) => {
    const m = matrixOf()
    return {
      ...m,
      roles: { ...m.roles, partner: { ...m.roles.partner, ...extra } },
    } as RoleMatrix<string>
  }

  it('has every property fixed, written or not, and starts from no cell of its like', () => {
    const FIXED = {
      invite: false,
      idp: false,
      countsAsMember: false,
      seesAllRows: false,
      unitGrantsAs: null,
      confinedTo: [],
    }
    for (const c of [external(), external(FIXED)]) {
      expect(c.definitions.partner).toMatchObject({ ...FIXED, external: true })
      expect(c.assignableRoleSchema.safeParse('partner').success).toBe(false)
      expect(c.idpRoleSchema.safeParse('partner').success).toBe(false)
      expect(isExternalRoleIn(c, 'partner')).toBe(true)
      expect(isExternalRoleIn(c, 'member')).toBe(false)
      expect(isExternalRoleIn(c, 'gone')).toBe(false)
      expect(isExternalRoleIn(c, null)).toBe(false)
    }
    const m = matrixOf()
    expect(refused(m)).toEqual([])
    expect(m.roles.partner?.cells).toEqual({ Tenant: ['read'] })
  })

  it('is refused with any other value for one of them', () => {
    for (const [extra, says] of [
      [{ invite: true }, /invite is false/],
      [{ idp: true }, /idp is false/],
      [{ countsAsMember: true }, /countsAsMember is false/],
      [{ seesAllRows: true }, /seesAllRows is false/],
      [{ unitGrantsAs: 'member' }, /unitGrantsAs is null/],
      [{ like: 'admin' }, /like is "member"/],
      [{ confinedTo: ['/api/x'] }, /confinedTo is \[\]/],
      [{ rank: 100 }, /not below member's \(100\)/],
      [{ external: 'yes' }, /external is true or false/],
    ] as const) {
      expect(() => external(extra), JSON.stringify(extra)).toThrow(says)
    }
  })

  it('is refused by the matrix check with a cell or a property an app adds back', () => {
    for (const cells of [
      { Document: ['read'] },
      { TenantMember: ['read'] },
      { Tenant: ['manage'] },
      { ExternalMember: ['read'] },
    ]) {
      const [violation] = refused(withCells(matrixOf(), 'partner', cells as never))
      expect(violation, JSON.stringify(cells)).toMatch(/holds no core cell|reads the organisation/)
    }
    for (const extra of [{ countsAsMember: true }, { seesAllRows: true }]) {
      expect(refused(changed(extra)).join(), JSON.stringify(extra)).toMatch(/is false/)
    }
    expect(refused(changed({ unitGrantsAs: 'member' })).join()).toMatch(/unitGrantsAs is null/)
  })

  it('is refused when hand-built contracts open a path or make it assignable', () => {
    const m = matrixOf() as unknown as { contracts: { definitions: Record<string, object> } }
    for (const extra of [{ confinedTo: null }, { confinedTo: ['/api/x'] }, { invite: true }]) {
      const definitions = {
        ...m.contracts.definitions,
        partner: { ...m.contracts.definitions.partner, ...extra },
      }
      const forged = { ...m, contracts: { ...m.contracts, definitions } }
      expect(refused(forged as never).join(), JSON.stringify(extra)).toMatch(/an external role's/)
    }
  })
})
