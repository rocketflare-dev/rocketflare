// @vitest-fixture-agents
/**
 * With no `domain_grants`, no `domain_settings` and no `budget_overrides` row, nothing behaves as
 * it did not before units had grants, access modes, a kill switch or budgets. One organisation,
 * one representative flow per door, each asserting the answer the app gave before those tables
 * existed — and, at the end, that none of the three tables gained a row for it on the way:
 *
 * - the session opens every installed unit; a unit's mount answers 200 to a member, by cookie and
 *   by API key;
 * - `ctx.isAdmin` is the tenant role, and `unitRole` / `isUnitAdmin` say the same thing;
 * - the agent list carries the fixture agent and a member may start it; a member sees their own
 *   runs and an admin every run;
 * - the tool list is every unit's, and the requester carries no unit list at all;
 * - the budget chain has no agent or domain cap;
 * - a unit's job may run; a per-organisation cron is called for the organisation, and a cron that
 *   spans every organisation is told to skip none of it;
 * - a `definePublic` function and a public mount answer as plain code would.
 */

import { chainRunBudget, resolveBudgetChain } from '@rocketflare/kit-agents/budgets/budgets'
import { buildAgentTools } from '@rocketflare/kit-ai/knowledge/tools'
import { paginatedResponse } from '@rocketflare/kit-contracts/pagination'
import {
  authMiddleware,
  unitDoorMiddleware,
  unitMiddleware,
} from '@rocketflare/kit-core/http/middleware/auth'
import { configMiddleware } from '@rocketflare/kit-core/http/middleware/config'
import { errorHandler } from '@rocketflare/kit-core/http/middleware/error-handler'
import { mountPublicRoutes } from '@rocketflare/kit-core/http/middleware/public-mounts'
import {
  requestIdMiddleware,
  requestLogger,
} from '@rocketflare/kit-core/http/middleware/request-logger'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import { jobDispatchOf, unitMayRun } from '@rocketflare/kit-core/jobs/internal/consumer'
import type { ScheduledTask } from '@rocketflare/kit-core/jobs/internal/scheduled'
import { runRequester } from '@rocketflare/kit-core/permissions/internal/member-ability'
import {
  createExecutionContext,
  createTestEnv,
  waitOnExecutionContext,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { agentListResponseSchema, agentRunSchema } from '@rocketflare/shared/ai/agents'
import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { agentRuns, budgetOverrides, domainGrants, domainSettings } from '@/db/schema'
import { kit } from '@/kit'
import {
  createRouter,
  definePublic,
  defineTool,
  memberCan,
  perTenantTask,
  publicCtx,
  type RequestCtx,
  requestCtx,
} from '@/plugins/api'
import type { AnyServerPlugin } from '@/plugins/server'
import { serverUnits } from '@/units/server'
import { budgetFor } from '../../../../packages/kit-agents/src/budgets/meter'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  runCron,
  testContractsMiddleware,
  testDatabaseMiddleware,
  testHost,
  testUnitsMiddleware,
} from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const U = 'untouched-fixture'
const SUBJECT = 'UntouchedFixture'
const JOB = `${U}.sync`
type Can = (action: string, subject: string) => void

const eachRan: string[] = []
const spanSkipped: string[][] = []
const EACH = perTenantTask(`${U}-each`, async ({ tenantId }) => {
  eachRan.push(tenantId)
})
const SPAN: ScheduledTask = {
  name: `${U}-span`,
  allTenants: true,
  async run({ tenantsOff }) {
    spanSkipped.push([...(tenantsOff ?? [])])
  },
}

withServerPlugins([
  {
    shared: { id: U, label: U },
    grants: {
      owner: (can: Can) => can('manage', SUBJECT),
      admin: (can: Can) => can('manage', SUBJECT),
      support: (can: Can) => can('read', SUBJECT),
      member: (can: Can) => can('read', SUBJECT),
    },
    tools: () => [
      defineTool({
        egress: false,
        name: 'untouched_fixture_lookup',
        description: 'Look something up',
        schema: z.object({}),
        handler: async () => 'ok',
      }),
    ],
    jobHandlers: { [JOB]: async () => {} },
    scheduledTasks: { '* * * * *': [EACH, SPAN] },
  },
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = loadConfig(env)

const readThrough = definePublic(U, async (ctx: Pick<RequestCtx, 'db' | 'tenantId' | 'can'>) =>
  ctx.can('read', SUBJECT as never)
)

const hooks = createRouter()
hooks.get('/consent', async c => {
  const ctx = publicCtx(c)
  const tenantId = c.req.query('tenant') ?? ''
  await ctx.requireOn(tenantId)
  const who = { tenantId, userId: c.req.query('user') ?? '' }
  return c.json({ allowed: await memberCan(ctx, who, 'manage', SUBJECT as never) })
})

const probe = new Hono<AppEnv>()
probe.onError(errorHandler)
probe.use(
  '*',
  requestIdMiddleware,
  requestLogger(loadConfig),
  configMiddleware(loadConfig),
  testDatabaseMiddleware
)
probe.use('*', testUnitsMiddleware, testContractsMiddleware)
mountPublicRoutes(probe, [[`/api/hooks/${U}`, hooks]])
probe.use('/u/*', authMiddleware, unitMiddleware(U), unitDoorMiddleware(U))
probe.get('/u/ctx', async c => {
  const ctx = requestCtx(c)
  return c.json({
    isAdmin: ctx.isAdmin,
    unitRole: ctx.unitRole,
    isUnitAdmin: ctx.isUnitAdmin,
    read: await readThrough(ctx),
  })
})

const probeGet = (path: string, headers: Record<string, string> = {}) =>
  request(path, { headers }, { app: probe, env })

const rowsFor = async (tenantId: string) => ({
  grants: (await db.select().from(domainGrants).where(eq(domainGrants.tenantId, tenantId))).length,
  settings: (await db.select().from(domainSettings).where(eq(domainSettings.tenantId, tenantId)))
    .length,
  overrides: (await db.select().from(budgetOverrides).where(eq(budgetOverrides.tenantId, tenantId)))
    .length,
})

describe('with every domain table empty', () => {
  it('behaves at every door exactly as it did before domains had grants, settings or budgets', async () => {
    const tenantId = (await createTestTenant(db)).id
    const person = async (role: 'owner' | 'admin' | 'member') => {
      const user = await createTestUser(db)
      await linkUserToTenant(db, user.id, tenantId, role)
      const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
      return { userId: user.id, cookie }
    }
    const owner = await person('owner')
    const admin = await person('admin')
    const member = await person('member')
    expect(await rowsFor(tenantId)).toEqual({ grants: 0, settings: 0, overrides: 0 })

    // The session opens every installed unit.
    const session = await json<{ domains?: string[] }>(
      await request('/auth/session', { headers: member.cookie }, { env })
    )
    for (const unit of serverUnits) expect(session.domains ?? [unit.id]).toContain(unit.id)

    // A unit's mount answers, by cookie and by key; the roles are the tenant's, unit or not.
    for (const [who, isAdmin, role] of [
      [owner, true, 'owner'],
      [admin, true, 'admin'],
      [member, false, 'member'],
    ] as const) {
      const res = await probeGet('/u/ctx', who.cookie)
      expect(res.status).toBe(200)
      expect(await json(res)).toEqual({ isAdmin, unitRole: role, isUnitAdmin: isAdmin, read: true })
    }
    const { key } = await createTestApiKey(db, tenantId, member.userId, { scopes: ['*'] })
    expect((await probeGet('/u/ctx', bearerHeader(key))).status).toBe(200)

    // The agent list and a run: listed, startable, and seen by its requester and the admins only.
    const agents = agentListResponseSchema.parse(
      await json(await request('/api/agents', { headers: member.cookie }, { env }))
    )
    expect(agents.items.map(a => a.key)).toContain(FIXTURE_AGENT)
    const started = await request(
      '/api/agents/runs',
      { method: 'POST', headers: member.cookie },
      { env, json: { agentKey: FIXTURE_AGENT, input: { text: 'Some text.' } } }
    )
    expect(started.status).toBe(202)
    const run = agentRunSchema.parse(await json(started))
    expect(run).toMatchObject({ visibility: 'tenant' })
    const [row] = await db.select().from(agentRuns).where(eq(agentRuns.id, run.id))
    expect(row?.visibility).toBe('tenant')
    const listed = async (cookie: Record<string, string>) =>
      paginatedResponse(agentRunSchema)
        .parse(await json(await request('/api/agents/runs?pageSize=100', { headers: cookie })))
        .items.map(r => r.id)
    expect(await listed(member.cookie)).toEqual([run.id])
    expect(await listed(admin.cookie)).toContain(run.id)
    const other = await person('member')
    expect(await listed(other.cookie)).toEqual([])

    // Every unit's tools, and a requester with no unit list.
    const requester = await runRequester(db, cfg, testHost, tenantId, member.userId)
    expect(requester.requester).not.toHaveProperty('domains')
    const tools = await buildAgentTools({
      units: testHost.units,
      contracts: testHost.contracts,
      db,
      cfg,
      env,
      platform: testPlatform(env),
      scope: requester.scope,
      can: requester.can,
      features: [],
      ...(requester.requester && { requester: requester.requester }),
    })
    expect(tools.map(t => t.name)).toContain('untouched_fixture_lookup')

    // No agent or domain cap in the chain: a run's budget is the tenant's, as it was.
    const chain = await resolveBudgetChain(
      db,
      cfg,
      agentDirectory,
      testHost.units,
      tenantId,
      FIXTURE_AGENT
    )
    expect(chain.agent.dailyMicrocents).toBeUndefined()
    expect(chain.domain?.dailyMicrocents).toBeUndefined()
    expect(chainRunBudget(budgetFor(cfg), chain)).toEqual(budgetFor(cfg))

    // Jobs and crons run for the organisation.
    expect(
      await unitMayRun(db, { type: JOB, payload: { tenantId } } as never, jobDispatchOf(kit.units))
    ).toBe(true)
    eachRan.length = 0
    spanSkipped.length = 0
    const exec = createExecutionContext()
    const reports = await runCron('* * * * *', env, exec, { unit: U, tenants: [tenantId] })
    await waitOnExecutionContext(exec)
    expect(reports.map(r => r.status)).toEqual(['ok', 'ok'])
    expect(eachRan).toContain(tenantId)
    expect(spanSkipped[0]).not.toContain(tenantId)

    // A public mount: the proved organisation is open, and memberCan answers on the role.
    const consent = await probeGet(
      `/api/hooks/${U}/consent?tenant=${tenantId}&user=${admin.userId}`
    )
    expect(await json(consent)).toEqual({ allowed: true })

    expect(await rowsFor(tenantId)).toEqual({ grants: 0, settings: 0, overrides: 0 })
  })
})
