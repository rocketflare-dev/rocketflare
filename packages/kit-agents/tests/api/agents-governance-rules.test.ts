/**
 * What a request cannot cause of `setAutonomyLimitAs` / `removeAutonomyLimitAs`
 * (`src/governance/autonomy-limits.ts`): a change and its audit row commit in ONE transaction (the
 * audit row is written through the transaction, never the outer handle), a failing audit write
 * rolls the limit back, and the activity row goes through `defer`. Who may change a limit or export
 * the record, and in which organisation: `agents-governance-guards.test.ts`,
 * `autonomy-limits.test.ts`.
 */

import { activityEvents, auditEvents, autonomyLimits } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { Database } from '@rocketflare/kit-core/db/client'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { buildAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { stubAgentDirectory } from '@rocketflare/kit-testkit/internal/agent-directory'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import type { AnyAgentEntry } from '../../src/definition'
import { removeAutonomyLimitAs, setAutonomyLimitAs } from '../../src/governance/autonomy-limits'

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

function actor(userId: string, role: MembershipRole) {
  return {
    user: { id: userId },
    isGlobalAdmin: false,
    tenantUser: { role },
    domainRoles: {},
    ability: buildAbility({ role, isGlobalAdmin: false, features: [], domainRoles: {} }, kit.units),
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
let adminA: Actor

async function person(tenantId: string, role: MembershipRole): Promise<Actor> {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role)
  return actor(user.id, role)
}

beforeAll(async () => {
  tenantA = (await createTestTenant(db)).id
  adminA = await person(tenantA, 'admin')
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
    await setAutonomyLimitAs({ ...deps, db }, { scope: 'agent', key: CAPPED }, 'suggest')
    await expect(
      setAutonomyLimitAs(deps, { scope: 'agent', key: CAPPED }, 'approve')
    ).rejects.toThrow('audit write failed')
    expect((await rows(tenantA, CAPPED))[0]?.maxAutonomy).toBe('suggest')
  })
})
