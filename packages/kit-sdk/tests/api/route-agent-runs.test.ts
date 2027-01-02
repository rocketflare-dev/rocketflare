// @vitest-fixture-agents
/**
 * `RequestCtx.startAgentRun`: a domain's or plugin's route starts an agent run AS the signed-in
 * person. Driven through the real config, database, platform, units and auth middleware on a small
 * app whose routes are stamped as three units: `fixture` (it owns the fixture agents),
 * `fixture-consumer` (it `dependsOn` `fixture`) and `fixture-stranger` (no edge). Each refusal is
 * compared with what the kit's own `POST /api/agents/runs` answers for the same person:
 *   - the agent's unit closed to the person (turned off, or restricted to groups they are not
 *     in): 404 `domain_unavailable`, both;
 *   - invalid input: 400, both;
 *   - the tenant's active-run cap: 429 `agent_runs_limit`, both;
 *   - the tenant's daily agent spend: 429 `ai_budget_exceeded`, both;
 *   - a unit with no `dependsOn` edge to the agent's unit: 403 `agent_outside_unit`;
 *   - another member's run in the exclusive slot (the tenant's, or a key's): a bare 409, both;
 * an exclusive agent given a `concurrencyKey` is exclusive per key, on both paths; and a started
 * run is the person's (`requested_by_user_id`), with input the person did not type.
 */

import { AGENTS } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { agentRuns, aiUsage, domainSettings } from '@kit-app/db/schema'
import type { AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import { authMiddleware, unitMiddleware } from '@rocketflare/kit-core/http/middleware/auth'
import { configMiddleware } from '@rocketflare/kit-core/http/middleware/config'
import { errorHandler } from '@rocketflare/kit-core/http/middleware/error-handler'
import { platformMiddleware } from '@rocketflare/kit-core/http/middleware/platform'
import {
  requestIdMiddleware,
  requestLogger,
} from '@rocketflare/kit-core/http/middleware/request-logger'
import { unitsMiddleware } from '@rocketflare/kit-core/http/middleware/units'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import {
  createTestEnv,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  testContractsMiddleware,
  testDatabaseMiddleware,
  testHost,
} from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { makeRequestCtx } from '@rocketflare/kit-testkit/unit'
import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { requestCtx } from '../../src/http'

const db = setupTestDatabase()
const FIXTURE_UNIT = 'fixture'

/** Two units of the test's own beside the app's: one with an edge to `fixture`, one without. */
const units: readonly CoreUnit[] = [
  ...testHost.units,
  { id: 'fixture-consumer', kind: 'domain', dependsOn: [FIXTURE_UNIT] },
  { id: 'fixture-stranger', kind: 'domain' },
]

const app = new Hono<AppEnv>()
app.onError(errorHandler)
app.use(
  '*',
  requestIdMiddleware,
  requestLogger(loadConfig),
  configMiddleware(loadConfig),
  testDatabaseMiddleware,
  unitsMiddleware(units),
  testContractsMiddleware,
  platformMiddleware(c => testHost.platform(c.env as TestEnv, c.get('config')))
)
for (const unitId of [FIXTURE_UNIT, 'fixture-consumer', 'fixture-stranger']) {
  app.use(`/${unitId}/*`, authMiddleware, unitMiddleware(unitId))
  app.post(`/${unitId}/start`, async c => {
    const body = (await c.req.json()) as { agentKey: typeof FIXTURE_AGENT; input: unknown }
    const started = await requestCtx(c).startAgentRun(body)
    return c.json(started, 202)
  })
}
/** A core route using the context: no unit stamped, so it may start no agent at all. */
app.use('/core/*', authMiddleware)
app.post('/core/start', async c =>
  c.json(await requestCtx(c).startAgentRun(await c.req.json()), 202)
)

const originalAgent = AGENTS[FIXTURE_AGENT]

/** The fixture agent, non-exclusive, so a second start is a second run (the cap can bite). */
function installNonExclusive() {
  AGENTS[FIXTURE_AGENT] = {
    meta: {
      ...originalAgent.meta,
      exclusive: false,
      inputSchema: z.object({ text: z.string().min(1) }),
    },
    run: async () => ({}),
  } as AnyAgentDefinition
}

afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalAgent
})

async function person(role: 'owner' | 'member' = 'member') {
  const tenantId = (await createTestTenant(db)).id
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role)
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  return { tenantId, userId: user.id, cookie }
}

type Person = Awaited<ReturnType<typeof person>>

/** A second member of the same organisation. */
async function memberOf(tenantId: string) {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, 'member')
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  return { userId: user.id, cookie }
}

const viaUnit = (p: Person, body: unknown, env: TestEnv = createTestEnv(), unit = FIXTURE_UNIT) =>
  request(`/${unit}/start`, { method: 'POST', headers: p.cookie }, { app, env, json: body })
const viaKit = (p: Person, body: unknown, env: TestEnv = createTestEnv()) =>
  request('/api/agents/runs', { method: 'POST', headers: p.cookie }, { env, json: body })

/** Status and code of an answer, for comparing the unit route with the kit's. */
async function refusal(res: Response) {
  const body = await json<{ code?: string }>(res)
  return { status: res.status, code: body.code }
}

const good = { agentKey: FIXTURE_AGENT, input: { text: 'Some text.' } }

describe('RequestCtx.startAgentRun', () => {
  it('starts a queued run whose requester is the person, with input they did not type', async () => {
    installNonExclusive()
    const p = await person()
    const env = createTestEnv()
    const res = await viaUnit(p, good, env)
    expect(res.status).toBe(202)
    const started = await json<{ runId: string; status: string; deduplicated: boolean }>(res)
    expect(started).toEqual({ runId: expect.any(String), status: 'queued', deduplicated: false })
    const [row] = await db.select().from(agentRuns).where(eq(agentRuns.id, started.runId))
    expect(row).toMatchObject({
      tenantId: p.tenantId,
      agentKey: FIXTURE_AGENT,
      requestedByUserId: p.userId,
      inputFromRequester: false,
      status: 'queued',
    })
  })

  it('refuses as the kit route does when the agent’s unit is closed to the person', async () => {
    const p = await person()
    await db
      .insert(domainSettings)
      .values({ tenantId: p.tenantId, domain: FIXTURE_UNIT, enabled: false })
    const kit = await refusal(await viaKit(p, good))
    expect(kit).toEqual({ status: 404, code: 'domain_unavailable' })
    // A route of a unit that dependsOn the agent's is refused by the same check inside the start.
    expect(await refusal(await viaUnit(p, good, createTestEnv(), 'fixture-consumer'))).toEqual(kit)
  })

  it('refuses a person outside the groups a restricted unit admits, on both paths, starting nothing', async () => {
    installNonExclusive()
    const p = await person()
    await db
      .insert(domainSettings)
      .values({ tenantId: p.tenantId, domain: FIXTURE_UNIT, access: 'groups' })
    const kit = await refusal(await viaKit(p, good))
    expect(kit).toEqual({ status: 404, code: 'domain_unavailable' })
    // A dependent unit's route is open to the person: only the start's own check refuses.
    expect(await refusal(await viaUnit(p, good, createTestEnv(), 'fixture-consumer'))).toEqual(kit)
    expect(await db.select().from(agentRuns).where(eq(agentRuns.tenantId, p.tenantId))).toEqual([])
  })

  it('refuses invalid input as the kit route does', async () => {
    const p = await person()
    const bad = { agentKey: FIXTURE_AGENT, input: { text: '' } }
    const kit = await viaKit(p, bad)
    const unit = await viaUnit(p, bad)
    expect(kit.status).toBe(400)
    expect(unit.status).toBe(400)
    expect(await db.select().from(agentRuns).where(eq(agentRuns.tenantId, p.tenantId))).toEqual([])
  })

  it('refuses at the active-run cap as the kit route does', async () => {
    installNonExclusive()
    const p = await person()
    const env = createTestEnv({ AGENT_MAX_ACTIVE_RUNS_PER_TENANT: '1' })
    expect((await viaUnit(p, good, env)).status).toBe(202)
    const kit = await refusal(await viaKit(p, good, env))
    expect(kit).toEqual({ status: 429, code: 'agent_runs_limit' })
    expect(await refusal(await viaUnit(p, good, env))).toEqual(kit)
  })

  it('refuses past the tenant’s daily agent spend as the kit route does', async () => {
    installNonExclusive()
    const p = await person()
    const env = createTestEnv({ AGENT_TENANT_DAILY_COST_USD: '5' })
    const first = await json<{ runId: string }>(await viaUnit(p, good, env))
    await db.insert(aiUsage).values({
      tenantId: p.tenantId,
      agentRunId: first.runId,
      feature: `agent:${FIXTURE_AGENT}`,
      provider: 'anthropic_compatible',
      model: 'claude-sonnet-4-5',
      costMicrocents: 500_000_000,
    })
    const kit = await refusal(await viaKit(p, good, env))
    expect(kit).toEqual({ status: 429, code: 'ai_budget_exceeded' })
    expect(await refusal(await viaUnit(p, good, env))).toEqual(kit)
  })

  it('an exclusive agent takes a concurrencyKey: exclusive per key, on both paths', async () => {
    const p = await person()
    expect(AGENTS[FIXTURE_AGENT].meta.exclusive).toBe(true)
    const keyed = (n: number) => ({ ...good, concurrencyKey: `record:${n}` })
    // The unit route answers `{ runId }`, the kit's the run row.
    const started = async (res: Response) => {
      const body = await json<{ runId?: string; id?: string; deduplicated: boolean }>(res)
      return { runId: body.runId ?? body.id, deduplicated: body.deduplicated }
    }
    for (const [via, n] of [
      [viaUnit, 1],
      [viaKit, 2],
    ] as const) {
      const first = await started(await via(p, keyed(n)))
      expect(first.deduplicated).toBe(false)
      // The same key answers the active run; another key is another run.
      expect(await started(await via(p, keyed(n)))).toEqual({
        runId: first.runId,
        deduplicated: true,
      })
      const other = await started(await via(p, keyed(n + 10)))
      expect(other).toMatchObject({ deduplicated: false })
      expect(other.runId).not.toBe(first.runId)
    }
    const rows = await db.select().from(agentRuns).where(eq(agentRuns.tenantId, p.tenantId))
    expect(rows.map(r => r.concurrencyKey).sort()).toEqual([
      'record:1',
      'record:11',
      'record:12',
      'record:2',
    ])
    // Without a key, the one slot for the organisation, beside the keyed runs: a second start
    // answers the first, on either path.
    const first = await started(await viaUnit(p, good))
    expect(first.runId).not.toBeOneOf(rows.map(r => r.id))
    for (const via of [viaUnit, viaKit]) {
      expect(await started(await via(p, good))).toEqual({
        runId: first.runId,
        deduplicated: true,
      })
    }
  })

  it("an exclusive agent's keyed slot held by another member is a bare 409, on both paths", async () => {
    const a = await person()
    const b = { ...a, ...(await memberOf(a.tenantId)) }
    const keyed = { ...good, concurrencyKey: 'record:1' }
    expect((await viaUnit(a, keyed)).status).toBe(202)
    for (const via of [viaUnit, viaKit]) {
      const res = await via(b, keyed)
      expect(res.status).toBe(409)
      expect(JSON.stringify(await json(res))).not.toContain('runId')
    }
  })

  it('the kit route refuses an empty or overlong concurrencyKey', async () => {
    const p = await person()
    for (const concurrencyKey of ['', ' ', 'k'.repeat(301)]) {
      expect((await viaKit(p, { ...good, concurrencyKey })).status).toBe(400)
    }
    expect(await db.select().from(agentRuns).where(eq(agentRuns.tenantId, p.tenantId))).toEqual([])
  })

  it('a non-exclusive agent takes a concurrencyKey: one active run per key', async () => {
    installNonExclusive()
    const p = await person()
    const keyed = { ...good, concurrencyKey: 'record:1' }
    const first = await json<{ runId: string }>(await viaUnit(p, keyed))
    expect(await json(await viaUnit(p, keyed))).toMatchObject({
      runId: first.runId,
      deduplicated: true,
    })
    expect(
      (await json<{ runId: string }>(await viaUnit(p, { ...good, concurrencyKey: 'record:2' })))
        .runId
    ).not.toBe(first.runId)
  })

  it("an idempotencyKey is the person's: another member's same key is another run", async () => {
    installNonExclusive()
    const a = await person()
    const b = { ...a, ...(await memberOf(a.tenantId)) }
    const keyed = { ...good, idempotencyKey: 'invoice:42' }
    const first = await json<{ runId: string; deduplicated: boolean }>(await viaUnit(a, keyed))
    const again = await json<{ runId: string; deduplicated: boolean }>(await viaUnit(a, keyed))
    expect(again).toMatchObject({ runId: first.runId, deduplicated: true })
    const other = await viaUnit(b, keyed)
    expect(other.status).toBe(202)
    const theirs = await json<{ runId: string; deduplicated: boolean }>(other)
    expect(theirs.deduplicated).toBe(false)
    expect(theirs.runId).not.toBe(first.runId)
  })

  it('answers 400 for an agent no unit declares', async () => {
    const p = await person()
    const res = await viaUnit(p, { agentKey: 'no-such-agent', input: {} })
    expect(await refusal(res)).toEqual({ status: 400, code: 'validation_failed' })
  })
})

describe('the unit edge', () => {
  it('a unit with no dependsOn edge to the agent’s unit cannot start it, and starts nothing', async () => {
    installNonExclusive()
    const p = await person()
    const res = await viaUnit(p, good, createTestEnv(), 'fixture-stranger')
    expect(await refusal(res)).toEqual({ status: 403, code: 'agent_outside_unit' })
    expect(await db.select().from(agentRuns).where(eq(agentRuns.tenantId, p.tenantId))).toEqual([])
  })

  it('a unit that dependsOn the agent’s unit may, as may the agent’s own unit', async () => {
    installNonExclusive()
    const p = await person()
    expect((await viaUnit(p, good, createTestEnv(), 'fixture-consumer')).status).toBe(202)
    expect((await viaUnit(p, good, createTestEnv(), FIXTURE_UNIT)).status).toBe(202)
  })

  it('the same holds for a second agent of the unit', async () => {
    const p = await person()
    const body = { agentKey: FIXTURE_AGENT_B, input: { topic: 'Pricing' } }
    expect(await refusal(await viaUnit(p, body, createTestEnv(), 'fixture-stranger'))).toEqual({
      status: 403,
      code: 'agent_outside_unit',
    })
    expect((await viaUnit(p, body, createTestEnv(), 'fixture-consumer')).status).toBe(202)
  })

  it('a core route (no unit stamped) starts nothing: a unit-only agent least of all', async () => {
    AGENTS[FIXTURE_AGENT] = {
      ...originalAgent,
      meta: { ...originalAgent.meta, exclusive: false, startedBy: 'unit' },
    } as AnyAgentDefinition
    const p = await person()
    const unitOnly = await viaUnit(p, good, createTestEnv(), 'core')
    expect(await refusal(unitOnly)).toEqual({ status: 403, code: 'agent_outside_unit' })
    installNonExclusive()
    const plain = await viaUnit(p, good, createTestEnv(), 'core')
    expect(await refusal(plain)).toEqual({ status: 403, code: 'agent_outside_unit' })
    expect(await db.select().from(agentRuns).where(eq(agentRuns.tenantId, p.tenantId))).toEqual([])
  })
})

describe('makeRequestCtx().startAgentRun', () => {
  it('starts a real run as the context’s person and records the call', async () => {
    installNonExclusive()
    const p = await person()
    const ctx = makeRequestCtx({ db, env: createTestEnv(), tenantId: p.tenantId, userId: p.userId })
    const started = await ctx.startAgentRun(good)
    const [row] = await db.select().from(agentRuns).where(eq(agentRuns.id, started.runId))
    expect(row).toMatchObject({ tenantId: p.tenantId, requestedByUserId: p.userId })
    expect(ctx.startedRuns).toEqual([
      {
        input: { ...good, tenantId: p.tenantId, triggeredBy: p.userId },
        result: started,
      },
    ])
  })
})
