/**
 * The budget-override rules, tested at the SERVICE layer (`services/budgets.ts`
 * `budgetOverviewAs` / `setBudgetOverrideAs` / `removeBudgetOverrideAs`), independently of
 * `routes/budget-overrides.ts`, which an app may rewrite:
 *
 * - each asserts `manage AiConfig` FIRST — a refused caller (powerless, or a member) gets the
 *   route's 403 before the database is touched (the handle here throws on any use);
 * - the agents are the directory the caller hands in: a key it does not hold is 404
 *   `budget_target_not_found`;
 * - the tenant is the auth context's: an override set in A is neither listed nor removable in B;
 * - a change and its audit row commit together; the activity row goes through the caller's `defer`.
 */

import type { Database } from '@rocketflare/kit-core/db/client'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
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
import { loadConfig } from '@/config'
import { activityEvents, auditEvents, budgetOverrides } from '@/db/schema'
import { kit } from '@/kit'
import {
  budgetOverviewAs,
  removeBudgetOverrideAs,
  setBudgetOverrideAs,
} from '../../src/budgets/budgets'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const cfg = loadConfig(createTestEnv())
const AGENT = 'rules-budget-agent'
const agents = stubAgentDirectory({ [AGENT]: {} })

const untouchable = new Proxy({} as Database, {
  get(_, prop) {
    throw new Error(`database touched before the ability was asserted (${String(prop)})`)
  },
})

function actor(userId: string, role: MembershipRole) {
  return {
    user: { id: userId },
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

const target = { scope: 'agent' as const, key: AGENT }

describe('each entry point asserts manage AiConfig before it reads', () => {
  for (const [who, auth] of [
    ['powerless', () => ({ ...adminA, ability: emptyAbility() })],
    ['a member', () => memberA],
  ] as const) {
    it(`refuses ${who}`, async () => {
      const deps = {
        db: untouchable,
        units: testHost.units,
        cfg,
        tenantId: tenantA,
        agents,
        auth: auth(),
        defer: noDefer,
      }
      await expect(budgetOverviewAs(deps)).rejects.toMatchObject({ statusCode: 403 })
      await expect(setBudgetOverrideAs(deps, target, { dailyCostUsd: 1 })).rejects.toMatchObject({
        statusCode: 403,
      })
      await expect(removeBudgetOverrideAs(deps, target)).rejects.toMatchObject({
        statusCode: 403,
      })
    })
  }
})

describe('the override', () => {
  it('names only an agent of the directory handed in', async () => {
    await expect(
      setBudgetOverrideAs(
        { db, units: testHost.units, cfg, tenantId: tenantA, agents, auth: adminA, defer: noDefer },
        { scope: 'agent', key: 'not-in-the-directory' },
        { dailyCostUsd: 1 }
      )
    ).rejects.toMatchObject({ statusCode: 404, code: 'budget_target_not_found' })
  })

  it('stays in its tenant, with its audit row committed and its activity deferred', async () => {
    const work = collectingDefer()
    const inA = {
      db,
      units: testHost.units,
      cfg,
      tenantId: tenantA,
      agents,
      auth: adminA,
      defer: work.defer,
    }
    const saved = await setBudgetOverrideAs(inA, target, { dailyCostUsd: 2 })
    expect(saved).toMatchObject({ scope: 'agent', key: AGENT, dailyCostUsd: 2 })
    const audit = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantA), eq(auditEvents.type, 'budget_override.set')))
    expect(audit).toHaveLength(1)
    expect(audit[0]?.actorUserId).toBe(adminA.user.id)
    expect(work.pending()).toBe(1)
    await work.flush()
    const activity = await db
      .select()
      .from(activityEvents)
      .where(
        and(eq(activityEvents.tenantId, tenantA), eq(activityEvents.type, 'budget_override.set'))
      )
    expect(activity).toHaveLength(1)

    const overviewA = await budgetOverviewAs(inA)
    expect(overviewA.targets.find(a => a.key === AGENT)?.override?.dailyCostUsd).toBe(2)
    const inB = {
      db,
      units: testHost.units,
      cfg,
      tenantId: tenantB,
      agents,
      auth: adminB,
      defer: noDefer,
    }
    const overviewB = await budgetOverviewAs(inB)
    expect(overviewB.targets.find(a => a.key === AGENT)?.override ?? null).toBeNull()
    await expect(removeBudgetOverrideAs(inB, target)).rejects.toMatchObject({
      statusCode: 404,
      code: 'budget_override_not_found',
    })
    expect(
      await db
        .select()
        .from(budgetOverrides)
        .where(and(eq(budgetOverrides.tenantId, tenantA), eq(budgetOverrides.key, AGENT)))
    ).toHaveLength(1)

    await removeBudgetOverrideAs(inA, target)
    expect(work.pending()).toBe(1)
    const removed = await db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.tenantId, tenantA), eq(auditEvents.type, 'budget_override.removed'))
      )
    expect(removed).toHaveLength(1)
  })
})
