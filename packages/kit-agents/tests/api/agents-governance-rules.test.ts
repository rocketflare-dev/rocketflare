/**
 * The agent governance rules, tested at the SERVICE layer, independently of the routes an app may
 * rewrite (`routes/agents-audit.ts`, `routes/agents-autonomy.ts`):
 *
 * - `exportAuditAs` (`services/agents/audit.ts`) admits exactly the organisation's admin level —
 *   `isAdminLevel` on the TENANT role: owner, admin, support, a global admin — and refuses a
 *   member, a member who is an admin of one unit only, and a caller with no membership, before
 *   anything is read; the export it hands back reads only its tenant's events;
 * - `setAutonomyLimitAs` / `removeAutonomyLimitAs` (`services/agents/autonomy-limits.ts`) assert
 *   `manage Group` FIRST — a refused caller gets the 403 before the database is touched (the
 *   handle here throws on any use); then the target, from the agents handed in; the tenant is the
 *   auth context's; a change and its audit row commit in ONE transaction (the audit row is written
 *   through the transaction, never the outer handle); the activity row goes through `defer`.
 */

import type { Database } from '@rocketflare/kit-core/db/client'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import type { DomainRoles } from '@rocketflare/kit-core/permissions/internal/domains'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { stubAgentDirectory } from '@rocketflare/kit-testkit/internal/agent-directory'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { activityEvents, auditEvents, autonomyLimits } from '@/db/schema'
import { kit } from '@/kit'
import type { AnyAgentEntry } from '../../src/definition'
import { exportAuditAs, recordAudit } from '../../src/governance/audit'
import { removeAutonomyLimitAs, setAutonomyLimitAs } from '../../src/governance/autonomy-limits'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const AGENT = 'rules-autonomy-agent'
const CAPPED = 'rules-autonomy-capped'
const agents = stubAgentDirectory({
  [AGENT]: {},
  [CAPPED]: {
    definition: () =>
      ({
        meta: { key: CAPPED, title: CAPPED, maxAutonomy: 'approve' },
        run: async () => undefined,
      }) as unknown as AnyAgentEntry,
  },
})

const untouchable = new Proxy({} as Database, {
  get(_, prop) {
    throw new Error(`database touched before the ability was asserted (${String(prop)})`)
  },
})

/** The real handle, except that an audit row written OUTSIDE a transaction fails. */
const auditOnlyInTransaction = new Proxy(db, {
  get(target, prop, receiver) {
    if (prop === 'insert') {
      return (table: unknown) => {
        if (table === auditEvents) throw new Error('audit row written outside the transaction')
        return target.insert(table as typeof activityEvents)
      }
    }
    const value = Reflect.get(target, prop, receiver)
    return typeof value === 'function' ? value.bind(target) : value
  },
})

function actor(userId: string, role: MembershipRole, domainRoles: DomainRoles = {}) {
  return {
    user: { id: userId },
    isGlobalAdmin: false,
    tenantUser: { role },
    domainRoles,
    ability: buildAbility({ role, isGlobalAdmin: false, features: [], domainRoles }, kit.units),
  }
}
type Actor = ReturnType<typeof actor>

function collectingDefer() {
  const work: Array<() => Promise<unknown>> = []
  return {
    defer: (fn: () => Promise<unknown>) => {
      work.push(fn)
    },
    pending: () => work.length,
    flush: async () => {
      for (const fn of work.splice(0)) await fn()
    },
  }
}
const noDefer = () => {}

let tenantA: string
let tenantB: string
let adminA: Actor
let memberA: Actor
let adminB: Actor

async function person(tenantId: string, role: MembershipRole): Promise<Actor> {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role)
  return actor(user.id, role)
}

beforeAll(async () => {
  tenantA = (await createTestTenant(db)).id
  tenantB = (await createTestTenant(db)).id
  adminA = await person(tenantA, 'admin')
  memberA = await person(tenantA, 'member')
  adminB = await person(tenantB, 'admin')
})

describe('exportAuditAs', () => {
  const who = (role: MembershipRole | null, extra: Partial<Actor> = {}) => ({
    isGlobalAdmin: false,
    tenantUser: role ? { role } : null,
    domainRoles: {},
    ...extra,
  })

  it('admits the admin level of the organisation and no one else', () => {
    const admitted = [
      who('owner'),
      who('admin'),
      who('support'),
      who('member', { isGlobalAdmin: true }),
      who(null, { isGlobalAdmin: true }),
    ]
    for (const auth of admitted) {
      expect(typeof exportAuditAs({ tenantId: tenantA, auth }, {})).toBe('function')
    }
    const refused = [
      who('member'),
      who('member', { domainRoles: { 'some-unit': 'admin' } }),
      who(null),
    ]
    for (const auth of refused) {
      expect(() => exportAuditAs({ tenantId: tenantA, auth }, {})).toThrow(
        expect.objectContaining({
          statusCode: 403,
          message: 'Only admins can export the audit record',
        })
      )
    }
  })

  it("reads only its tenant's events", async () => {
    const mark = crypto.randomUUID()
    await recordAudit(db, {
      tenantId: tenantA,
      type: 'autonomy.changed',
      actor: null,
      data: { mark, in: 'A' },
    })
    await recordAudit(db, {
      tenantId: tenantB,
      type: 'autonomy.changed',
      actor: null,
      data: { mark, in: 'B' },
    })
    const seen: unknown[] = []
    const run = exportAuditAs({ tenantId: tenantA, auth: adminA }, { type: 'autonomy.changed' })
    const count = await run(db, async event => {
      seen.push(event.data)
    })
    expect(count).toBe(seen.length)
    expect(seen).toContainEqual({ mark, in: 'A' })
    expect(seen).not.toContainEqual({ mark, in: 'B' })
  })
})

describe('the autonomy limits assert manage Group before they read', () => {
  const target = { scope: 'agent' as const, key: AGENT }
  for (const [who, auth] of [
    ['powerless', () => ({ ...adminA, ability: emptyAbility() })],
    ['a member', () => memberA],
    [
      'a member who is an admin of one unit',
      () => actor(memberA.user.id, 'member', { x: 'admin' }),
    ],
  ] as const) {
    it(`refuses ${who}`, async () => {
      const deps = {
        db: untouchable,
        units: testHost.units,
        tenantId: tenantA,
        agents,
        auth: auth(),
        defer: noDefer,
      }
      await expect(setAutonomyLimitAs(deps, target, 'approve')).rejects.toMatchObject({
        statusCode: 403,
      })
      await expect(removeAutonomyLimitAs(deps, target)).rejects.toMatchObject({ statusCode: 403 })
    })
  }
})

describe('an autonomy limit', () => {
  const rows = (tenantId: string, key: string) =>
    db
      .select()
      .from(autonomyLimits)
      .where(and(eq(autonomyLimits.tenantId, tenantId), eq(autonomyLimits.key, key)))
  const audits = (tenantId: string, key: string) =>
    db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.tenantId, tenantId),
          eq(auditEvents.type, 'autonomy.changed'),
          eq(auditEvents.agentKey, key)
        )
      )

  it('names only an agent of the directory handed in, under its ceiling', async () => {
    const deps = {
      db,
      units: testHost.units,
      tenantId: tenantA,
      agents,
      auth: adminA,
      defer: noDefer,
    }
    await expect(
      setAutonomyLimitAs(deps, { scope: 'agent', key: 'not-in-the-directory' }, 'suggest')
    ).rejects.toMatchObject({ statusCode: 404, code: 'autonomy_target_not_found' })
    await expect(
      setAutonomyLimitAs(deps, { scope: 'domain', key: 'not-a-unit' }, 'suggest')
    ).rejects.toMatchObject({ statusCode: 404, code: 'autonomy_target_not_found' })
    await expect(
      setAutonomyLimitAs(deps, { scope: 'agent', key: CAPPED }, 'suggest')
    ).resolves.toMatchObject({ maxAutonomy: 'suggest' })
  })

  it('commits with its audit row in one transaction, and defers its activity row', async () => {
    const work = collectingDefer()
    const deps = {
      db: auditOnlyInTransaction,
      units: testHost.units,
      tenantId: tenantA,
      agents,
      auth: adminA,
      defer: work.defer,
    }
    const saved = await setAutonomyLimitAs(deps, { scope: 'agent', key: AGENT }, 'approve')
    expect(saved).toMatchObject({ scope: 'agent', key: AGENT, maxAutonomy: 'approve' })
    const audit = await audits(tenantA, AGENT)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ actorUserId: adminA.user.id, domain: null })
    expect(audit[0]?.data).toEqual({ scope: 'agent', key: AGENT, from: null, to: 'approve' })
    expect(work.pending()).toBe(1)
    await work.flush()
    const activity = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, tenantA),
          eq(activityEvents.userId, adminA.user.id),
          eq(activityEvents.type, 'autonomy_limit.set')
        )
      )
    expect(activity).toHaveLength(1)
    expect(activity[0]?.metadata).toEqual({ scope: 'agent', key: AGENT, maxAutonomy: 'approve' })

    await removeAutonomyLimitAs(deps, { scope: 'agent', key: AGENT })
    expect(await rows(tenantA, AGENT)).toHaveLength(0)
    const after = await audits(tenantA, AGENT)
    expect(after).toHaveLength(2)
    expect(after.map(a => a.data)).toContainEqual({
      scope: 'agent',
      key: AGENT,
      from: 'approve',
      to: null,
    })
    expect(work.pending()).toBe(1)
    await work.flush()
    const removed = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, tenantA),
          eq(activityEvents.userId, adminA.user.id),
          eq(activityEvents.type, 'autonomy_limit.removed')
        )
      )
    expect(removed).toHaveLength(1)
  })

  it('rolls the limit back when its audit row cannot be written', async () => {
    const failingAudit = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === 'transaction') {
          return (fn: (tx: Database) => Promise<unknown>) =>
            target.transaction(tx =>
              fn(
                new Proxy(tx, {
                  get(t, p, r) {
                    if (p === 'insert') {
                      return (table: unknown) => {
                        if (table === auditEvents) throw new Error('audit write failed')
                        return t.insert(table as typeof autonomyLimits)
                      }
                    }
                    const v = Reflect.get(t, p, r)
                    return typeof v === 'function' ? v.bind(t) : v
                  },
                }) as Database
              )
            )
        }
        const value = Reflect.get(target, prop, receiver)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    const deps = {
      db: failingAudit,
      units: testHost.units,
      tenantId: tenantA,
      agents,
      auth: adminA,
      defer: noDefer,
    }
    await expect(
      setAutonomyLimitAs(deps, { scope: 'agent', key: CAPPED }, 'approve')
    ).rejects.toThrow('audit write failed')
    expect((await rows(tenantA, CAPPED))[0]?.maxAutonomy).toBe('suggest')
  })

  it("stays in its tenant: another tenant's limit is neither changed nor removed", async () => {
    const inA = {
      db,
      units: testHost.units,
      tenantId: tenantA,
      agents,
      auth: adminA,
      defer: noDefer,
    }
    const inB = {
      db,
      units: testHost.units,
      tenantId: tenantB,
      agents,
      auth: adminB,
      defer: noDefer,
    }
    await setAutonomyLimitAs(inA, { scope: 'agent', key: AGENT }, 'suggest')
    await expect(removeAutonomyLimitAs(inB, { scope: 'agent', key: AGENT })).rejects.toMatchObject({
      statusCode: 404,
      code: 'autonomy_limit_not_found',
    })
    await setAutonomyLimitAs(inB, { scope: 'agent', key: AGENT }, 'approve')
    expect((await rows(tenantA, AGENT))[0]?.maxAutonomy).toBe('suggest')
    expect((await rows(tenantB, AGENT))[0]?.maxAutonomy).toBe('approve')
    // B's first limit replaced nothing: A's row is not B's `from`.
    expect((await audits(tenantB, AGENT)).map(a => [a.actorUserId, a.data])).toEqual([
      [adminB.user.id, { scope: 'agent', key: AGENT, from: null, to: 'approve' }],
    ])
  })
})
