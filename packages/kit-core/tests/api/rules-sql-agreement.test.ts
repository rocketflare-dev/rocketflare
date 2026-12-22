/**
 * The two forms of one rule agree: for generated runs, documents and files, every role and every
 * conditional action, `can(action, instance)` row by row equals membership in the rows the SAME
 * ability's rules select as SQL (`rulesToSql`), on real Postgres. Over the kit's matrix and over
 * matrices with generated conditions — every operator the matrix accepts (a value, the actor, `$eq`,
 * `$ne`, `$in`, `$nin`), NULL among the values, several rules in one cell — so an interpreter that
 * widened a condition (returned every row), narrowed one, or treated NULL the SQL way rather than
 * CASL's way fails here by name.
 *
 * Also: the instance check refuses a record of another tenant outright (no condition names the
 * tenant), and an ability built with no actor, a system actor or the public actor matches no
 * conditional record that names the asking person, in either form.
 */

import { agentRuns, files } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { AGENT_RUN_COLUMNS } from '@rocketflare/kit-agents/runs/internal/visibility'
import { documents } from '@rocketflare/kit-ai/schema'
import type { Actions } from '@rocketflare/kit-contracts/registry/permissions'
import type { RegisteredRole } from '@rocketflare/kit-contracts/registry/registry'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import type { ShapedSubjectType as AllShapedSubjectType } from '@rocketflare/kit-contracts/registry/subjects'
import { createTestTenant, createTestUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq, type SQL } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  type Actor,
  actorRef,
  buildAbility,
  type CellRule,
  CONDITIONAL_ACTIONS,
  type ConditionValue,
  checkMatrix,
  kitRoles,
  PUBLIC_ACTOR,
  type RoleCells,
  type RoleMatrix,
  withAppRoles,
  withCells,
} from '../../src/permissions/internal'
import { rulesToSql } from '../../src/permissions/internal/rules-sql'
import {
  CrossTenantInstanceError,
  instanceOf,
  tenantInstance,
} from '../../src/permissions/internal/subjects'
import { systemActor } from '../../src/permissions/internal/system-actor'
import { createKitCoreUnit } from '../../src/unit'
import { KIT_UNIT_IDS } from '../../src/units/units'

/**
 * The subjects this file seeds and generates cells for. The integration subjects
 * (`kit:integrations`, an optional unit whose tables are not core's) are held to the same
 * agreement by the roles conformance suite's D1 (`@testkit/conformance/roles`), over the app's
 * own matrix.
 */
type ShapedSubjectType = Exclude<AllShapedSubjectType, 'Integration' | 'IntegrationConnection'>

const db = setupTestDatabase()

let tenantId: string
let me: string
let other: string
const AGENTS = ['agent-a', 'agent-b', 'agent-c']
const DOMAINS = ['core', 'fixture']

type Row = { id: string; fields: Record<string, string | null> }
const rows: Record<ShapedSubjectType, Row[]> = { AgentRun: [], Document: [], File: [] }

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  me = (await createTestUser(db)).id
  other = (await createTestUser(db)).id
  const runFields = [me, other, null].flatMap(requestedByUserId =>
    AGENTS.flatMap(agentKey => DOMAINS.map(domain => ({ agentKey, requestedByUserId, domain })))
  )
  // One insert per table; each row's fields are read back from what it returned.
  const runRows = await db
    .insert(agentRuns)
    .values(
      runFields.map(f => ({
        tenantId,
        agentKey: f.agentKey as never,
        status: 'succeeded' as const,
        input: {},
        requestedByUserId: f.requestedByUserId,
        domain: f.domain,
      }))
    )
    .returning({
      id: agentRuns.id,
      agentKey: agentRuns.agentKey,
      requestedByUserId: agentRuns.requestedByUserId,
      domain: agentRuns.domain,
    })
  for (const { id, ...fields } of runRows) rows.AgentRun.push({ id, fields })
  const docRows = await db
    .insert(documents)
    .values(
      [me, other, null].map(ownerUserId => ({
        tenantId,
        title: 'd',
        content: 'x',
        status: 'indexed' as const,
        ownerUserId,
      }))
    )
    .returning({ id: documents.id, ownerUserId: documents.ownerUserId })
  for (const { id, ownerUserId } of docRows) rows.Document.push({ id, fields: { ownerUserId } })
  const fileRows = await db
    .insert(files)
    .values(
      [me, other].map(ownerUserId => ({
        tenantId,
        ownerUserId,
        scope: 'uploads' as const,
        key: `tenants/${tenantId}/uploads/${crypto.randomUUID()}-f.txt`,
        filename: 'f.txt',
        contentType: 'text/plain',
        sizeBytes: 1,
      }))
    )
    .returning({ id: files.id, ownerUserId: files.ownerUserId })
  for (const { id, ownerUserId } of fileRows) rows.File.push({ id, fields: { ownerUserId } })
})

const TABLES = {
  AgentRun: { table: agentRuns, columns: AGENT_RUN_COLUMNS },
  Document: { table: documents, columns: { ownerUserId: documents.ownerUserId } },
  File: { table: files, columns: { ownerUserId: files.ownerUserId } },
} as const

async function sqlIds(where: SQL | undefined, subject: ShapedSubjectType): Promise<string[]> {
  const { table } = TABLES[subject]
  const found = await db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.tenantId, tenantId), where))
  return found.map(r => r.id).sort()
}

const unitsWith = (matrix: RoleMatrix<string>) =>
  kit.units.map(u => (u.id === KIT_UNIT_IDS.core ? createKitCoreUnit(matrix) : u))

/** For one matrix: every role, the platform flag, every conditioned subject and action. */
async function assertAgreement(
  matrix: RoleMatrix<string>,
  label: string,
  actor: true | false | Actor = true
) {
  const units = unitsWith(matrix)
  // Every comparison is built first and its SQL read together: one after another, the round trips
  // were nearly all of a case's time.
  const comparisons: { label: string; bySql: Promise<string[]>; byInstance: string[] }[] = []
  // Every role the matrix holds: the kit's four, and any role an app added.
  for (const role of Object.keys(matrix.roles) as RegisteredRole[]) {
    for (const isGlobalAdmin of [false, true]) {
      const who: Actor | null =
        actor === true
          ? { kind: 'person', via: 'session', userId: me, tenantId, role, groupIds: [] }
          : actor === false
            ? null
            : actor
      const ability = buildAbility(
        { role, isGlobalAdmin, features: [], actor: who },
        units as never
      )
      for (const subject of Object.keys(TABLES) as ShapedSubjectType[]) {
        for (const action of CONDITIONAL_ACTIONS[subject] as Actions[]) {
          const where = rulesToSql(ability, action, subject, TABLES[subject].columns as never)
          comparisons.push({
            label: `${label}: ${role}${isGlobalAdmin ? '+ga' : ''} ${action} ${subject}`,
            bySql: sqlIds(where, subject),
            byInstance: rows[subject]
              .filter(r => ability.can(action, instanceOf(subject, r.fields as never)))
              .map(r => r.id)
              .sort(),
          })
        }
      }
    }
  }
  const bySql = await Promise.all(comparisons.map(c => c.bySql))
  comparisons.forEach((c, i) => {
    expect(bySql[i], c.label).toEqual(c.byInstance)
  })
  return comparisons.length
}

/** A seeded generator, so a failure names a matrix that can be rebuilt. */
function generator(seed: number) {
  let s = seed >>> 0
  const next = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T
  return { next, pick }
}

function generatedCells(seed: number): RoleCells {
  const { next, pick } = generator(seed)
  const pools: Record<string, readonly (string | null)[]> = {
    agentKey: AGENTS,
    domain: DOMAINS,
    requestedByUserId: [null, '00000000-0000-4000-8000-00000000abcd'],
    ownerUserId: [null, '00000000-0000-4000-8000-00000000abcd'],
  }
  const operand = (field: string): string | null | ReturnType<typeof actorRef> =>
    (field === 'requestedByUserId' || field === 'ownerUserId') && next() < 0.5
      ? actorRef('userId')
      : pick(pools[field] ?? [null])
  const test = (field: string): ConditionValue => {
    const form = pick(['value', '$eq', '$ne', '$in', '$nin'] as const)
    if (form === 'value') return operand(field) as ConditionValue
    if (form === '$in' || form === '$nin') {
      const list = Array.from({ length: Math.floor(next() * 3) }, () => operand(field))
      return { [form]: list } as unknown as ConditionValue
    }
    return { [form]: operand(field) } as ConditionValue
  }
  const rule = <S extends ShapedSubjectType>(subject: S, actions: readonly Actions[]) => {
    const fields = TABLES[subject].columns
    const names = Object.keys(fields).filter(() => next() < 0.7)
    const when = Object.fromEntries(
      (names.length ? names : Object.keys(fields)).map(f => [f, test(f)])
    )
    return { actions, when } as CellRule
  }
  const conditional = (subject: ShapedSubjectType) => CONDITIONAL_ACTIONS[subject]
  const someActions = (subject: ShapedSubjectType) => {
    const all = conditional(subject)
    const chosen = all.filter(() => next() < 0.5)
    return chosen.length ? chosen : [pick(all)]
  }
  const cell = (subject: ShapedSubjectType, base: Actions[]) => [
    ...(base.length ? [{ actions: base }] : []),
    ...Array.from({ length: 1 + Math.floor(next() * 2) }, () =>
      rule(subject, someActions(subject))
    ),
  ]
  return {
    AgentRun: cell('AgentRun', next() < 0.5 ? ['create'] : []),
    Document: cell('Document', ['create', 'read']),
    File: cell('File', ['create', 'read']),
  } as RoleCells
}

describe('the instance check and the rules as SQL agree', () => {
  it('over the kit’s matrix, for every role and conditional action', async () => {
    expect(await assertAgreement(kitRoles, 'kit')).toBeGreaterThan(0)
  })

  // Forty generated matrices (member and admin cells with conditions), one test each: together
  // they ran close to the test limit on a loaded machine.
  for (let seed = 1; seed <= 40; seed++) {
    it(`over generated matrix ${seed}`, async () => {
      const member: RoleMatrix<string> = withCells(kitRoles, 'member', generatedCells(seed))
      const matrix = checkMatrix(withCells(member, 'admin', generatedCells(seed + 1000)))
      await assertAgreement(matrix, `seed ${seed}`)
    })
  }

  // An app's added role compiles from its own cells like a built-in one: its run, document and
  // file reads select exactly the rows its instance check admits.
  for (let seed = 1; seed <= 4; seed++) {
    it(`over an app's added role with generated cells ${seed}`, async () => {
      const added = withAppRoles(
        kitRoles,
        buildRoleContracts({ reviewer: { label: 'Reviewer', rank: 150, like: 'member' } })
      )
      const matrix = checkMatrix(withCells(added, 'reviewer', generatedCells(seed + 2000)))
      expect(Object.keys(matrix.roles)).toContain('reviewer')
      await assertAgreement(matrix, `added role, seed ${seed}`)
    })
  }

  it('with no actor: a conditional rule selects no row in either form', async () => {
    await assertAgreement(kitRoles, 'no actor', false)
    const ability = buildAbility({ role: 'member', isGlobalAdmin: false, features: [] }, kit.units)
    expect(
      await sqlIds(rulesToSql(ability, 'update', 'AgentRun', AGENT_RUN_COLUMNS), 'AgentRun')
    ).toEqual([])
  })

  // A system or public actor has no person's facts: every reference to the asking person resolves
  // to nobody, so a conditional rule that names them selects no row — in both forms.
  for (const [kind, who] of [
    ['system', systemActor('fixture')],
    ['public', PUBLIC_ACTOR],
  ] as const) {
    // One test per generated matrix, as above: forty in one test passed the limit under load.
    for (let seed = 1; seed <= 40; seed++) {
      it(`a ${kind} actor: both forms agree over generated matrix ${seed}`, async () => {
        const member: RoleMatrix<string> = withCells(kitRoles, 'member', generatedCells(seed))
        const matrix = checkMatrix(withCells(member, 'admin', generatedCells(seed + 1000)))
        await assertAgreement(matrix, `${kind} seed ${seed}`, who)
      })
    }
    it(`a ${kind} actor: both forms agree, and a rule naming the asking person selects nothing`, async () => {
      await assertAgreement(kitRoles, kind, who)
      const ability = buildAbility(
        { role: 'member', isGlobalAdmin: false, features: [], actor: who },
        kit.units
      )
      expect(
        await sqlIds(rulesToSql(ability, 'update', 'AgentRun', AGENT_RUN_COLUMNS), 'AgentRun')
      ).toEqual([])
      const own = rows.AgentRun.find(r => r.fields.requestedByUserId === me)
      expect(ability.can('update', instanceOf('AgentRun', own?.fields as never))).toBe(false)
    })
  }

  it('the member’s run list is their own runs, by both forms (the kit matrix)', async () => {
    const ability = buildAbility(
      {
        role: 'member',
        isGlobalAdmin: false,
        features: [],
        actor: {
          kind: 'person',
          via: 'session',
          userId: me,
          tenantId,
          role: 'member',
          groupIds: [],
        },
      },
      kit.units
    )
    const own = rows.AgentRun.filter(r => r.fields.requestedByUserId === me)
      .map(r => r.id)
      .sort()
    expect(own).toHaveLength(AGENTS.length * DOMAINS.length)
    expect(
      await sqlIds(rulesToSql(ability, 'read', 'AgentRun', AGENT_RUN_COLUMNS), 'AgentRun')
    ).toEqual(own)
  })

  it('refuses an instance of another tenant before any rule is read', () => {
    const run = { agentKey: 'agent-a', requestedByUserId: me, domain: 'core' }
    expect(() =>
      tenantInstance('AgentRun', { ...run, tenantId: crypto.randomUUID() }, tenantId)
    ).toThrow(CrossTenantInstanceError)
    expect(() => tenantInstance('AgentRun', { ...run, tenantId }, null)).toThrow(
      CrossTenantInstanceError
    )
    expect(tenantInstance('AgentRun', { ...run, tenantId }, tenantId)).toBeDefined()
  })
})
