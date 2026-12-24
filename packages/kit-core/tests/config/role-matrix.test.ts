/**
 * The role matrix as data (`src/permissions/roles.ts`): what no matrix may say, how an app
 * narrows a role without touching a kit file, and where the matrix may live.
 *
 * - `checkMatrix` refuses, naming every violation at once, a matrix that drops a built-in role,
 *   adds one, takes `owner`'s governance away, reaches a platform subject, or changes `support`
 *   beyond removing a cell — and building kit-core's unit runs it, so such a matrix never serves;
 * - the compile emits no inverted, conditional or field rule, for any role;
 * - an app that replaces one cell gets exactly that cell changed, on every surface, and nothing
 *   else (the composition's own matrix is not read: the fixture app builds its own unit list);
 * - the global admin is `manage all` whatever the matrix says;
 * - the matrix rides on kit-core's unit alone, and only a checked matrix compiles;
 * - a unit granting outside its own subjects is reported (confinement), not refused.
 */

import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import { ACTIONS, CORE_SUBJECTS } from '@rocketflare/kit-contracts/registry/permissions'
import type { RegisteredRole } from '@rocketflare/kit-contracts/registry/registry'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { tenantAuthContext } from '../../src/http/middleware/auth'
import { contractsMiddleware } from '../../src/http/middleware/contracts'
import { unitsMiddleware } from '../../src/http/middleware/units'
import { createRouter } from '../../src/http/router'
import {
  type AbilityContext,
  abilityFromPackedRules,
  buildAbility,
  checkMatrix,
  type DomainRoles,
  kitRoles,
  packRules,
  type RoleGrant,
  type RoleMatrix,
  RoleMatrixInvariantError,
  RoleMatrixMissingError,
  roleHolds,
  roleMatrixOf,
  roleProperties,
  rolesThatCan,
  rolesWith,
  unitGrantScope,
  unknownRoleOf,
  withAppRoles,
  withCells,
  withProperties,
} from '../../src/permissions/internal'
import { authRequester } from '../../src/permissions/internal/member-ability'
import { createKitCoreUnit } from '../../src/unit'
import { type CoreUnit, KIT_UNIT_IDS } from '../../src/units/units'

// About the composed matrix itself (it passes the check and rides on kit-core's unit): the fixture
// app's, which is the kit's own. Every other case builds its own.

type Matrix = RoleMatrix<string>
const ROLES = ['owner', 'admin', 'member', 'support'] as const
/** The properties of a role with none on, for a role a fixture adds. */
const NONE = { seesAllRows: false, platform: false, countsAsMember: false }

/** A writable deep copy of a matrix, to break on purpose. */
const copy = (
  m: RoleMatrix<string>
): { roles: Record<string, { cells: Record<string, string[]>; [property: string]: unknown }> } =>
  JSON.parse(JSON.stringify(m))

const refused = (m: unknown): string[] => {
  try {
    checkMatrix(m as unknown as Matrix)
  } catch (err) {
    if (err instanceof RoleMatrixInvariantError) return [...err.violations]
    throw err
  }
  return []
}

/** The app's unit list with kit-core's unit rebuilt over another matrix: a fixture app. */
const appWith = (roles: Matrix): readonly CoreUnit[] =>
  kit.units.map(u => (u.id === KIT_UNIT_IDS.core ? createKitCoreUnit(roles) : u))
/**
 * The app's units over the kit's default cells (and the app's own added roles): what a fixture
 * app is compared with, so the comparison holds whatever the app's own matrix says.
 */
const kitDefaultUnits = () => appWith(withAppRoles(kitRoles, kit.contracts.roles))

/** Rules as `action subject` pairs, `manage` subsuming the rest on its subject. */
function canonical(rules: readonly { action: unknown; subject?: unknown }[]): string[] {
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : [String(v)])
  const atoms = new Set<string>()
  for (const r of rules)
    for (const a of list(r.action)) for (const s of list(r.subject)) atoms.add(`${a} ${s}`)
  return [...atoms]
    .filter(atom => atom.startsWith('manage ') || !atoms.has(`manage ${atom.split(' ')[1]}`))
    .sort()
}

describe('checkMatrix', () => {
  it("passes the kit's default and the app's composed matrix", () => {
    expect(refused(kitRoles)).toEqual([])
    expect(refused(kit.roles)).toEqual([])
    expect(roleMatrixOf(kit.units)).toBe(kit.roles)
  })

  it("refuses a matrix that takes owner's governance away", () => {
    for (const subject of ['Tenant', 'TenantMember', 'Invitation']) {
      const m = copy(kitRoles)
      m.roles.owner.cells[subject] = ['read']
      expect(refused(m)).toEqual([`owner must manage ${subject}`])
    }
    const m = copy(kitRoles)
    delete m.roles.owner.cells.Invitation
    expect(refused(m)).toEqual(['owner must manage Invitation'])
  })

  it('refuses a missing built-in role, an undeclared added role, and a global-admin entry', () => {
    const m = copy(kitRoles)
    delete m.roles.admin
    m.roles.guest = { ...NONE, cells: { Tenant: ['read'] } }
    m.roles.globalAdmin = { ...NONE, cells: { all: ['manage'] } }
    expect(refused(m)).toEqual([
      'built-in role "admin" is missing',
      'role "guest" is not a built-in role and the app does not declare it (APP_ROLES, added to the matrix by withAppRoles)',
      '"globalAdmin" is the platform flag, never a role of the matrix',
    ])
  })

  it('gives the kit roles the properties that reproduce the old role-name checks', () => {
    const props = Object.fromEntries(ROLES.map(r => [r, roleProperties(kitRoles, r)]))
    expect(props).toEqual({
      owner: { seesAllRows: true, platform: false, countsAsMember: true },
      admin: { seesAllRows: true, platform: false, countsAsMember: true },
      member: { seesAllRows: false, platform: false, countsAsMember: true },
      support: { seesAllRows: true, platform: true, countsAsMember: false },
    })
    expect(roleProperties(kitRoles, 'nobody')).toEqual(NONE)
    expect(roleProperties(kitRoles, null)).toEqual(NONE)
  })

  it('refuses a property that is not true or false', () => {
    const m = copy(kitRoles)
    delete m.roles.member.seesAllRows
    m.roles.admin.platform = 'no'
    expect(refused(m)).toEqual([
      'admin: "platform" is true or false',
      'member: "seesAllRows" is true or false',
    ])
  })

  it("refuses a change to a built-in role's platform or countsAsMember", () => {
    const m = copy(kitRoles)
    m.roles.admin.platform = true
    m.roles.support.platform = false
    m.roles.support.countsAsMember = true
    m.roles.member.countsAsMember = false
    expect(refused(m)).toEqual([
      'admin: "platform" is fixed for a built-in role (the kit\'s is false)',
      'support: "platform" is fixed for a built-in role (the kit\'s is true)',
      'support: "countsAsMember" is fixed for a built-in role (the kit\'s is false)',
      'member: "countsAsMember" is fixed for a built-in role (the kit\'s is true)',
    ])
  })

  it('lets support be narrowed (seesAllRows off) and admin administer without reading', () => {
    expect(refused(withProperties(kitRoles, 'support', { seesAllRows: false }))).toEqual([])
    expect(refused(withProperties(kitRoles, 'admin', { seesAllRows: false }))).toEqual([])
    expect(refused(withProperties(kitRoles, 'member', { seesAllRows: true }))).toEqual([])
  })

  it("derives the SQL role lists from the matrix, and moves with the app's", () => {
    expect(rolesThatCan(kitRoles, 'update', 'AgentRun')).toEqual(['owner', 'admin'])
    expect(rolesThatCan(kitRoles, 'update', 'AgentRun', { platform: true })).toEqual([
      'owner',
      'admin',
      'support',
    ])
    expect(rolesThatCan(kitRoles, 'manage', 'TenantMember')).toEqual(['owner', 'admin'])
    // A conditional cell (member's own runs) is not "every run".
    expect(roleHolds(kitRoles, 'member', 'update', 'AgentRun')).toBe(false)
    const app = withCells(kitRoles, 'admin', { AgentRun: ['read'] })
    expect(rolesThatCan(app, 'update', 'AgentRun')).toEqual(['owner'])
    expect(rolesWith(kitRoles, 'seesAllRows')).toEqual(['owner', 'admin', 'support'])
    expect(rolesWith(kitRoles, 'countsAsMember')).toEqual(['owner', 'admin', 'member'])
  })

  it('refuses a tenant role on a platform subject', () => {
    for (const subject of ['all', 'User', 'AccessRequest', 'FeatureFlag']) {
      const m = copy(kitRoles)
      m.roles.admin.cells[subject] = ['read']
      expect(refused(m)).toEqual([`admin may not hold ${subject}: only the platform reaches it`])
    }
  })

  it('refuses support widened or changed, and accepts it narrowed', () => {
    const widened = copy(kitRoles)
    widened.roles.support.cells.McpSettings = ['manage']
    widened.roles.support.cells.Trace = ['manage']
    widened.roles.support.cells.User = ['read']
    expect(refused(widened)).toEqual([
      expect.stringMatching(/^support on User: .*never change or gain one \(the kit's is \[\]\)$/),
      expect.stringMatching(/^support on Trace: .*\(the kit's is \[read\]\)$/),
      expect.stringMatching(/^support on McpSettings: .*\(the kit's is \[\]\)$/),
    ])
    const changed = copy(kitRoles)
    changed.roles.support.cells.Feedback = ['create']
    expect(refused(changed)).toHaveLength(1)
    const narrowed = withCells(kitRoles, 'support', { Document: [], Conversation: [] })
    expect(refused(narrowed)).toEqual([])
  })

  it('refuses a cell outside the core subjects and an unknown action', () => {
    const m = copy(kitRoles)
    m.roles.member.cells.ExampleNote = ['read']
    m.roles.member.cells.Tenant = ['peek']
    expect(refused(m)).toEqual([
      expect.stringContaining('member on Tenant: "peek" is not an action'),
      expect.stringContaining('member has a cell on "ExampleNote", which is not a core subject'),
    ])
  })

  it('names every violation in one error', () => {
    const m = copy(kitRoles)
    m.roles.owner.cells.Tenant = []
    m.roles.member.cells.User = ['read']
    expect(() => checkMatrix(m as unknown as Matrix)).toThrow(
      /member may not hold User[\s\S]*owner must manage Tenant/
    )
  })

  it('refuses a bad matrix when the composition builds kit-core’s unit, before any request', () => {
    const m = copy(kitRoles)
    delete m.roles.owner.cells.TenantMember
    expect(() => createKitCoreUnit(m as unknown as Matrix)).toThrow(RoleMatrixInvariantError)
  })

  it('keeps the default immutable, so no app can change it in place', () => {
    expect(() => {
      ;(kitRoles.roles.member.cells as Record<string, unknown>).ApiKey = ['manage']
    }).toThrow(TypeError)
    expect(() => {
      ;(kitRoles.roles.member.cells.Tenant as string[]).push('manage')
    }).toThrow(TypeError)
  })
})

describe('the compile', () => {
  it('gives a membership role the matrix does not define NOTHING, and names it', () => {
    const ability = buildAbility(
      { role: 'guest' as never, isGlobalAdmin: false, features: [] },
      kit.units
    )
    expect(ability.rules).toEqual([])
    expect(unknownRoleOf(ability)).toBe('guest')
    const member = buildAbility({ role: 'member', isGlobalAdmin: false, features: [] }, kit.units)
    expect(unknownRoleOf(member)).toBeUndefined()
  })

  it('compiles the global admin apart from the matrix: no cell reaches it', () => {
    const gutted = withCells(
      kitRoles,
      'member',
      Object.fromEntries(CORE_SUBJECTS.map(s => [s, []]))
    )
    for (const role of [...ROLES, null]) {
      const ability = buildAbility({ role, isGlobalAdmin: true, features: [] }, appWith(gutted))
      expect(ability.can('manage', 'all')).toBe(true)
      expect(ability.can('delete', 'User')).toBe(true)
      expect(canonical(ability.rules)).toEqual(
        canonical(
          buildAbility({ role, isGlobalAdmin: true, features: [] }, kitDefaultUnits()).rules
        )
      )
    }
  })
})

describe('where the matrix lives', () => {
  const core = kit.units.find(u => u.id === KIT_UNIT_IDS.core) as CoreUnit
  const member = { role: 'member' as const, isGlobalAdmin: false, features: [] }

  it('on kit-core’s unit, and nowhere else', () => {
    const rogue: CoreUnit = { id: 'rogue', kind: 'plugin', roles: kitRoles }
    expect(() => buildAbility(member, [...kit.units, rogue])).toThrow(RoleMatrixMissingError)
    expect(() => buildAbility(member, [core, core])).toThrow(/two role matrices/)
    expect(() =>
      buildAbility(
        member,
        kit.units.filter(u => u !== core)
      )
    ).toThrow(/carries no role matrix/)
  })

  it('only once checked: a matrix slipped onto the unit by hand does not compile', () => {
    const unchecked = { roles: { ...kitRoles.roles } } as Matrix
    expect(() => buildAbility(member, [{ ...core, roles: unchecked }])).toThrow(
      /did not pass checkMatrix/
    )
  })
})

describe('an app that narrows one cell (no kit file changed)', () => {
  const narrowed = withCells(kitRoles, 'member', { Invitation: [] })
  const app = appWith(narrowed)
  const env = createTestEnv()
  const cfg = loadConfig(env)

  it('changes exactly that cell: member loses `read Invitation`, and nothing else moves', () => {
    for (const role of [...ROLES, null]) {
      for (const isGlobalAdmin of [false, true]) {
        for (const domainRoles of [{}, { 'example-hr': 'admin' }] as DomainRoles[]) {
          const ctx = { role, isGlobalAdmin, features: ['f'], domainRoles }
          const kitRules = canonical(buildAbility(ctx, kitDefaultUnits()).rules)
          const appRules = canonical(buildAbility(ctx, app).rules)
          const removed = kitRules.filter(r => !appRules.includes(r))
          const added = appRules.filter(r => !kitRules.includes(r))
          const changed = role === 'member' && !isGlobalAdmin
          expect({ removed, added }, `${role} ${isGlobalAdmin}`).toEqual({
            removed: changed ? ['read Invitation'] : [],
            added: [],
          })
        }
      }
    }
  })

  it('reaches an API key, an MCP token, a run requester and the browser the same way', async () => {
    const auth = await tenantAuthContext(cfg, {
      units: app,
      contracts: kit.contracts,
      user: { id: 'u', isGlobalAdmin: false } as never,
      tenant: { id: 't', name: 'T', slug: 't' },
      role: 'member',
      groups: [],
      flagRows: [],
      domainGrants: [],
      domainSettings: [],
      sessionId: 'key:x',
      isGlobalAdmin: false,
    })
    expect(auth.ability.can('read', 'Invitation')).toBe(false)
    expect(auth.ability.can('read', 'TenantMember')).toBe(true)
    expect(abilityFromPackedRules(packRules(auth.ability)).can('read', 'Invitation')).toBe(false)
    expect(authRequester(auth, app).role).toBe('member')
    for (const subject of CORE_SUBJECTS) {
      for (const action of ACTIONS) {
        const kitAnswer = buildAbility(
          { role: 'member', isGlobalAdmin: false, features: [] },
          kitDefaultUnits()
        ).can(action, subject)
        const expected = subject === 'Invitation' && action === 'read' ? false : kitAnswer
        expect(auth.ability.can(action, subject), `${action} ${subject}`).toBe(expected)
      }
    }
  })
})

/** A unit's grant over subjects the kit's types do not know (fixtures for the confinement check). */
type Rule = (action: string, subject: string | string[]) => void
const grant = (fn: (can: Rule, cannot: Rule, ctx: AbilityContext) => void) =>
  fn as unknown as RoleGrant

describe('unit-grant confinement (reported, not yet refused)', () => {
  const declared = [
    { id: 'notes', subjects: ['Note'] },
    { id: 'leads', subjects: ['Lead'] },
  ]
  const ownOnly: CoreUnit = {
    id: 'notes',
    kind: 'plugin',
    grants: {
      member: grant(can => can('read', 'Note')),
      admin: grant(can => can('manage', 'Note')),
    },
  }

  it('reports a grant on a core subject, naming the unit, role and subject', () => {
    const core: CoreUnit = {
      id: 'leads',
      kind: 'domain',
      grants: { admin: grant(can => can('manage', ['Lead', 'AiConfig'])) },
    }
    expect(unitGrantScope([ownOnly, core], declared, CORE_SUBJECTS, [])).toEqual([
      { unit: 'leads', role: 'admin', subject: 'AiConfig', owner: 'core' },
    ])
  })

  it("reports a grant on another unit's subject, and one behind a feature branch", () => {
    const reaching: CoreUnit = {
      id: 'leads',
      kind: 'plugin',
      grants: {
        member: grant((can, _cannot, ctx) => {
          if (ctx.features.includes('peek')) can('read', 'Note')
        }),
        support: grant((_can, cannot) => cannot('delete', 'Ghost')),
      },
    }
    expect(unitGrantScope([reaching], declared, CORE_SUBJECTS, ['peek'])).toEqual([
      { unit: 'leads', role: 'member', subject: 'Note', owner: 'unit:notes' },
      { unit: 'leads', role: 'support', subject: 'Ghost', owner: 'none' },
    ])
  })

  it('reports nothing for the kit’s own composition', () => {
    const shipped = kit.units.filter(u => u.kind === 'kit' || u.id.startsWith('example-'))
    expect(
      unitGrantScope(
        shipped,
        kit.contracts.units,
        CORE_SUBJECTS,
        kit.contracts.features.FEATURE_KEYS
      )
    ).toEqual([])
  })

  it('leaves the rule in place: buildAbility still runs it', () => {
    const core = kit.units.find(u => u.id === KIT_UNIT_IDS.core) as CoreUnit
    const leaking: CoreUnit = {
      id: 'leads',
      kind: 'plugin',
      grants: { member: grant(can => can('manage', 'ApiKey')) },
    }
    expect(
      buildAbility({ role: 'member', isGlobalAdmin: false, features: [] }, [core, leaking]).can(
        'manage',
        'ApiKey'
      )
    ).toBe(true)
  })
})

describe('a unit’s grant to an external role', () => {
  const external = checkMatrix(
    withAppRoles(
      kitRoles,
      buildRoleContracts({
        partner: { label: 'Partner', rank: 50, like: 'member', external: true },
        reviewer: { label: 'Reviewer', rank: 150, like: 'member' },
      })
    )
  )
  const withGrant = (role: string, rule: Parameters<typeof grant>[0]): CoreUnit[] => [
    createKitCoreUnit(external),
    { id: 'leads', kind: 'plugin', grants: { [role]: grant(rule) } } as CoreUnit,
  ]
  const ask = async (units: CoreUnit[]) => {
    const app = createRouter()
    app.onError((err, c) => c.text(err.message, 500))
    app.use('*', unitsMiddleware(units), contractsMiddleware(kit.contracts))
    app.get('/', c => c.text('ok'))
    return (await app.request('/')).text()
  }

  it('is refused before the first answer when it names one of the kit’s subjects, or all', async () => {
    for (const subject of ['Document', 'all']) {
      expect(await ask(withGrant('partner', can => can('read', subject)))).toMatch(
        new RegExp(`external roles refused:\\s+unit "leads" grants partner on ${subject}`)
      )
    }
    const flag = kit.contracts.features.FEATURE_KEYS[0] as string
    const behindAFlag = withGrant('partner', (can, _cannot, ctx) => {
      if (ctx.features.includes(flag as never)) can('read', 'Document')
    })
    expect(await ask(behindAFlag)).toMatch(/external roles refused/)
  })

  it('is let through on the unit’s own subject, and for staff only reported', async () => {
    expect(await ask(withGrant('partner', can => can('read', 'Lead')))).toBe('ok')
    expect(await ask(withGrant('reviewer', can => can('read', 'Document')))).toBe('ok')
  })
})

describe('typing', () => {
  it('registers no role beyond the kit’s four', () => {
    expectTypeOf<RegisteredRole>().toEqualTypeOf<MembershipRole>()
    expectTypeOf(kit.roles).toEqualTypeOf<RoleMatrix<MembershipRole>>()
  })
})

describe('checkMatrix: conditions and field rules', () => {
  const me = { $actor: 'userId' }
  type Loose = { roles: Record<string, { cells: Record<string, unknown> }> }
  /** The kit's matrix with one cell of `role` set to `cell` (any shape, to break on purpose). */
  const withCell = (role: string, subject: string, cell: unknown) => {
    const m = copy(kitRoles) as unknown as Loose
    ;(m.roles[role] as { cells: Record<string, unknown> }).cells[subject] = cell
    return m
  }
  const memberCell = (subject: string, cell: unknown) => withCell('member', subject, cell)

  it('accepts a condition on a declared field, in every form the interpreter translates', () => {
    for (const test of [
      'fixture-agent',
      null,
      me,
      { $eq: 'x' },
      { $ne: me },
      { $in: ['a', null] },
      { $nin: [] },
    ]) {
      expect(
        refused(memberCell('AgentRun', [{ actions: ['read'], when: { agentKey: test } }]))
      ).toEqual([])
    }
  })

  it('refuses a field the subject does not declare, the tenant above all', () => {
    expect(
      refused(memberCell('AgentRun', [{ actions: ['read'], when: { tenantId: 't' } }]))
    ).toEqual([expect.stringContaining('"tenantId" is not a field AgentRun declares')])
    expect(
      refused(memberCell('Document', [{ actions: ['delete'], when: { title: 'x' } }]))
    ).toEqual([expect.stringContaining('"title" is not a field Document declares')])
  })

  it('refuses an operator or a value the interpreter has no translation for, at startup', () => {
    const one = (test: unknown) =>
      refused(memberCell('AgentRun', [{ actions: ['read'], when: { agentKey: test } }]))
    expect(one({ $regex: 'x' })).toEqual([
      expect.stringContaining('a test is one of $eq, $ne, $in, $nin'),
    ])
    expect(one(3)).toEqual([expect.stringContaining('unreadable test')])
    expect(one({ $in: [{}] })).toEqual([expect.stringContaining('not a string, null or the actor')])
    expect(one({ $actor: 'email' })).toEqual([
      expect.stringContaining('actor.email, which is not an actor field'),
    ])
    expect(refused(memberCell('AgentRun', [{ actions: ['read'], when: {} }]))).toEqual([
      expect.stringContaining('an empty condition'),
    ])
  })

  it('refuses a condition on a subject with no declared fields, or on a document or file read', () => {
    expect(
      refused(memberCell('Conversation', [{ actions: ['read'], when: { ownerUserId: me } }]))
    ).toEqual([expect.stringContaining('Conversation declares no condition fields')])
    for (const subject of ['Document', 'File']) {
      expect(
        refused(memberCell(subject, [{ actions: ['read'], when: { ownerUserId: me } }]))
      ).toEqual([expect.stringContaining('"read" may not carry a condition')])
    }
    expect(
      refused(memberCell('Document', [{ actions: ['manage'], when: { ownerUserId: me } }]))
    ).toEqual([expect.stringContaining('"manage" may not carry a condition')])
  })

  it('takes a field rule on the roster only, read alone, over roster fields, never hiding who', () => {
    const roster = (rule: unknown) => refused(memberCell('TenantMember', [rule]))
    expect(roster({ actions: ['read'], fields: ['userId', 'name', 'role'] })).toEqual([])
    expect(roster({ actions: ['read'], fields: ['userId', 'name'] })).toEqual([
      expect.stringContaining('every reader of the roster sees "role"'),
    ])
    expect(roster({ actions: ['read'], fields: ['userId', 'name', 'role', 'password'] })).toEqual([
      expect.stringContaining('"password" is not a roster field'),
    ])
    expect(roster({ actions: ['update'], fields: ['userId', 'name', 'role'] })).toEqual([
      expect.stringContaining('a field rule holds "read" alone'),
    ])
    expect(
      refused(memberCell('Document', [{ actions: ['read'], fields: ['ownerUserId'] }]))
    ).toEqual([expect.stringContaining('a field rule is written on TenantMember only')])
  })

  it("refuses owner's governance conditioned or field-limited", () => {
    expect(refused(withCell('owner', 'TenantMember', [{ actions: ['manage'] }]))).toEqual([])
    expect(
      refused(
        withCell('owner', 'TenantMember', [
          { actions: ['manage'], fields: ['userId', 'name', 'role'] },
        ])
      )
    ).toEqual([
      expect.stringContaining('a field rule holds "read" alone'),
      'owner must manage TenantMember, on every record and every field (no condition, no field list)',
    ])
    expect(
      refused(
        withCell('owner', 'TenantMember', [
          { actions: ['read'], fields: ['userId', 'name', 'role'] },
        ])
      )
    ).toEqual(['owner must manage TenantMember'])
  })

  it('refuses support given a condition its kit cell does not hold', () => {
    expect(
      refused(
        withCell('support', 'AgentRun', [{ actions: ['manage'], when: { requestedByUserId: me } }])
      )
    ).toEqual([expect.stringMatching(/^support on AgentRun: .*\[manage\]\)$/)])
  })

  it('refuses a cell mixing actions and rules', () => {
    expect(refused(memberCell('AgentRun', ['create', { actions: ['read'] }]))).toEqual([
      expect.stringContaining('a cell is a list of actions or a list of rules, not both'),
    ])
  })
})
