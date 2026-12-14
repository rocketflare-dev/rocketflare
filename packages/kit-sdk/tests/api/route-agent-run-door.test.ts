// @vitest-fixture-agents
/**
 * `RequestCtx.answerAgentRun` / `cancelAgentRun`: a unit answers an ask on, and cancels, a run of
 * its OWN agent through its own route, where the route's guard is the permission. A member who did
 * not start the run (whom the kit's run routes refuse: they cannot see it) answers and cancels it
 * through the unit's door. The door refuses another unit's run (even along a `dependsOn` edge),
 * another organisation's run, and a core route, and keeps the answer's own rules: one answer wins.
 */

import { agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { activityEvents, agentRunInterrupts, agentRuns } from '@kit-app/db/schema'
import { requestInterrupt } from '@rocketflare/kit-agents/interrupts/internal/interrupts'
import { enqueueRun, parkRun } from '@rocketflare/kit-agents/runs/internal/runs'
import type { AgentInterruptSpec } from '@rocketflare/kit-contracts/ai/interrupts'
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
  testRuns,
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
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { makeRequestCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { requestCtx } from '../../src/http'

const db = setupTestDatabase()
const FIXTURE_UNIT = 'fixture'

/** A unit with an edge to `fixture`: it may start fixture's agents, never act on their runs. */
const units: readonly CoreUnit[] = [
  ...testHost.units,
  { id: 'fixture-consumer', kind: 'domain', dependsOn: [FIXTURE_UNIT] },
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
for (const unitId of [FIXTURE_UNIT, 'fixture-consumer']) {
  // The unit's own guard would sit here (`ctx.guard('update', 'Invoices')`): it is the permission.
  app.use(`/${unitId}/*`, authMiddleware, unitMiddleware(unitId))
  app.post(`/${unitId}/runs/:id/answer`, async c =>
    c.json(await requestCtx(c).answerAgentRun(c.req.param('id'), await c.req.json()))
  )
  app.post(`/${unitId}/runs/:id/cancel`, async c =>
    c.json(await requestCtx(c).cancelAgentRun(c.req.param('id')))
  )
}
app.use('/core/*', authMiddleware)
app.post('/core/runs/:id/cancel', async c =>
  c.json(await requestCtx(c).cancelAgentRun(c.req.param('id')))
)

async function member(tenantId: string) {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, 'member')
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  return { tenantId, userId: user.id, cookie }
}

type Person = Awaited<ReturnType<typeof member>>

/** Two members of one organisation: `starter` starts the run, `other` did not. */
async function organisation() {
  const tenantId = (await createTestTenant(db)).id
  return { starter: await member(tenantId), other: await member(tenantId) }
}

const APPROVAL: AgentInterruptSpec = { kind: 'approval', message: 'Is this the supplier?' }

/** A queued run of the fixture agent, started by `p`. */
async function queued(env: TestEnv, p: Person) {
  const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId: p.tenantId,
    agentKey: FIXTURE_AGENT,
    input: { text: 'An invoice.' },
    userId: p.userId,
  })
  return run
}

/** The same run, parked on one ask through the real transitions. */
async function parked(env: TestEnv, p: Person) {
  const run = await queued(env, p)
  await db.update(agentRuns).set({ status: 'running' }).where(eq(agentRuns.id, run.id))
  const ask = await requestInterrupt(db, {
    tenantId: p.tenantId,
    runId: run.id,
    key: 'supplier',
    spec: APPROVAL,
  })
  if (!(await parkRun(db, p.tenantId, run.id))) throw new Error('the run did not park')
  return { run, ask }
}

const post = (p: Person, path: string, env: TestEnv, body: unknown = {}) =>
  request(path, { method: 'POST', headers: p.cookie }, { app, env, json: body })
const answerVia = (unit: string, p: Person, env: TestEnv, runId: string, interruptId: string) =>
  post(p, `/${unit}/runs/${runId}/answer`, env, { interruptId, status: 'resolved' })

async function refusal(res: Response) {
  const body = await json<{ code?: string; error?: string }>(res)
  return { status: res.status, code: body.code, error: body.error }
}

const statusOf = async (runId: string) =>
  (await db.select().from(agentRuns).where(eq(agentRuns.id, runId)))[0]?.status

describe('RequestCtx.answerAgentRun', () => {
  it('a member who did not start the run answers it through the unit’s door; the kit route refuses them', async () => {
    const { starter, other } = await organisation()
    const env = createTestEnv()
    const { run, ask } = await parked(env, starter)

    // The kit's own door: the run is not theirs to see.
    const kit = await request(
      `/api/agents/runs/${run.id}/interrupts/${ask.id}`,
      { method: 'POST', headers: other.cookie },
      { env, json: { status: 'resolved' } }
    )
    expect(kit.status).toBe(404)

    const res = await answerVia(FIXTURE_UNIT, other, env, run.id, ask.id)
    expect(res.status).toBe(200)
    expect(await json(res)).toMatchObject({ id: ask.id, status: 'resolved' })
    const [row] = await db
      .select()
      .from(agentRunInterrupts)
      .where(eq(agentRunInterrupts.id, ask.id))
    expect(row).toMatchObject({ status: 'resolved', resolvedByUserId: other.userId })
    // Nothing else pending: the answer resumed the run.
    expect(await statusOf(run.id)).toBe('running')
    const activity = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.subjectId, run.id),
          eq(activityEvents.type, 'agent_run.interrupt_resolved')
        )
      )
    expect(activity.map(a => a.userId)).toEqual([other.userId])
  })

  it('one answer wins: a second is 409 interrupt_not_pending', async () => {
    const { starter, other } = await organisation()
    const env = createTestEnv()
    const { run, ask } = await parked(env, starter)
    expect((await answerVia(FIXTURE_UNIT, other, env, run.id, ask.id)).status).toBe(200)
    const again = await refusal(await answerVia(FIXTURE_UNIT, starter, env, run.id, ask.id))
    expect(again).toMatchObject({ status: 409, code: 'interrupt_not_pending' })
  })

  it('refuses another unit’s run, even along a dependsOn edge, answering nothing', async () => {
    const { starter, other } = await organisation()
    const env = createTestEnv()
    const { run, ask } = await parked(env, starter)
    const res = await answerVia('fixture-consumer', other, env, run.id, ask.id)
    expect(await refusal(res)).toMatchObject({ status: 404, error: 'Agent run not found' })
    const [row] = await db
      .select()
      .from(agentRunInterrupts)
      .where(eq(agentRunInterrupts.id, ask.id))
    expect(row?.status).toBe('pending')
  })

  it('refuses another organisation’s run, as none', async () => {
    const { starter } = await organisation()
    const stranger = await member((await createTestTenant(db)).id)
    const env = createTestEnv()
    const { run, ask } = await parked(env, starter)
    const res = await answerVia(FIXTURE_UNIT, stranger, env, run.id, ask.id)
    expect(await refusal(res)).toMatchObject({ status: 404, error: 'Agent run not found' })
    expect(await statusOf(run.id)).toBe('awaiting_input')
  })
})

describe('RequestCtx.cancelAgentRun', () => {
  it('a member who did not start the run cancels it through the unit’s door; the kit route refuses them', async () => {
    const { starter, other } = await organisation()
    const env = createTestEnv()
    const run = await queued(env, starter)
    const kit = await request(
      `/api/agents/runs/${run.id}/cancel`,
      { method: 'POST', headers: other.cookie },
      { env }
    )
    expect(kit.status).toBe(404)

    const res = await post(other, `/${FIXTURE_UNIT}/runs/${run.id}/cancel`, env)
    expect(res.status).toBe(200)
    expect(await json(res)).toMatchObject({ id: run.id, status: 'cancelled' })
    expect(await statusOf(run.id)).toBe('cancelled')
  })

  it('refuses another unit’s run and another organisation’s, cancelling nothing', async () => {
    const { starter, other } = await organisation()
    const stranger = await member((await createTestTenant(db)).id)
    const env = createTestEnv()
    const run = await queued(env, starter)
    for (const [unit, p] of [
      ['fixture-consumer', other],
      [FIXTURE_UNIT, stranger],
    ] as const) {
      const res = await post(p, `/${unit}/runs/${run.id}/cancel`, env)
      expect(await refusal(res)).toMatchObject({ status: 404, error: 'Agent run not found' })
    }
    expect(await statusOf(run.id)).toBe('queued')
  })

  it('refuses a core route, which is no unit’s door', async () => {
    const { starter } = await organisation()
    const env = createTestEnv()
    const run = await queued(env, starter)
    const res = await post(starter, `/core/runs/${run.id}/cancel`, env)
    expect(await refusal(res)).toMatchObject({ status: 403, code: 'agent_outside_unit' })
    expect(await statusOf(run.id)).toBe('queued')
  })
})

describe('makeRequestCtx: the same door', () => {
  it('answers on the context’s unit, and refuses without one', async () => {
    const { starter, other } = await organisation()
    const env = createTestEnv()
    const { run, ask } = await parked(env, starter)
    const base = {
      db,
      env,
      tenantId: other.tenantId,
      userId: other.userId,
      role: 'member' as const,
    }
    await expect(makeRequestCtx(base).cancelAgentRun(run.id)).rejects.toMatchObject({
      statusCode: 403,
    })
    await expect(
      makeRequestCtx({ ...base, unitId: 'fixture-consumer' }).answerAgentRun(run.id, {
        interruptId: ask.id,
        status: 'resolved',
      })
    ).rejects.toMatchObject({ statusCode: 404 })
    const ctx = makeRequestCtx({ ...base, unitId: FIXTURE_UNIT })
    expect(
      await ctx.answerAgentRun(run.id, { interruptId: ask.id, status: 'resolved' })
    ).toMatchObject({ id: ask.id, status: 'resolved' })
  })
})
