// @vitest-fixture-agents
/**
 * `settleAgentRun(ctx, runId)` (`RequestCtx.settleAgentRun`): a unit's route settles one of its
 * organisation's runs against the run engine now, as the runs read does (`settleOnRead`), rather
 * than at the hourly sweep. Driven through the real config, database, platform, units and auth
 * middleware on a small app whose routes are stamped as the fixture agents' unit (`fixture`), one
 * that `dependsOn` it and one with no edge:
 *   - a `running` run whose instance errored is settled `failed` with the engine's message;
 *   - a run whose instance is still running is untouched;
 *   - another organisation's run is the same 404 as an absent one, and is left as it was;
 *   - a unit with no `dependsOn` edge to the agent's unit is 403 `agent_outside_unit`.
 * And `describeAiError` is reachable from `@rocketflare/kit-sdk/ai`: the kit's own function.
 */

import { loadConfig } from '@kit-app/config'
import { agentRuns } from '@kit-app/db/schema'
import {
  AiError as KitAiError,
  describeAiError as kitDescribeAiError,
} from '@rocketflare/kit-ai/models/internal/errors'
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
  stubs,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { AiError, describeAiError } from '@rocketflare/kit-sdk/ai'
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
import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { settleAgentRun } from '../../src/agent-runs'
import { requestCtx } from '../../src/http'

const db = setupTestDatabase()
const FIXTURE_UNIT = 'fixture'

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
  app.post(`/${unitId}/settle/:id`, async c =>
    c.json({ status: await settleAgentRun(requestCtx(c), c.req.param('id')) })
  )
}
/** A core route using the context: no unit stamped, so it settles no unit's run. */
app.use('/core/*', authMiddleware)
app.post('/core/settle/:id', async c =>
  c.json({ status: await settleAgentRun(requestCtx(c), c.req.param('id')) })
)

async function person() {
  const tenantId = (await createTestTenant(db)).id
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, 'member')
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  return { tenantId, userId: user.id, cookie }
}

type Person = Awaited<ReturnType<typeof person>>

/** A `running` run of the fixture agent whose Workflow instance id is its own id. */
async function runningRun(tenantId: string) {
  const [row] = await db
    .insert(agentRuns)
    .values({
      tenantId,
      agentKey: FIXTURE_AGENT,
      status: 'running',
      input: { text: 'settle me' },
      startedAt: new Date(),
    })
    .returning()
  if (!row) throw new Error('agent_runs insert returned no row')
  await db.update(agentRuns).set({ instanceId: row.id }).where(eq(agentRuns.id, row.id))
  return row
}

const settle = (p: Person, runId: string, env: TestEnv, unit = FIXTURE_UNIT) =>
  request(`/${unit}/settle/${runId}`, { method: 'POST', headers: p.cookie }, { app, env })

async function rowOf(id: string) {
  const row = await db.query.agentRuns.findFirst({ where: eq(agentRuns.id, id) })
  if (!row) throw new Error(`no run ${id}`)
  return row
}

const crashed = { status: 'errored' as const, error: { name: 'Error', message: 'boom' } }

describe('settleAgentRun', () => {
  it('settles a run whose instance errored: failed, with the engine’s message', async () => {
    const env = createTestEnv()
    const p = await person()
    const run = await runningRun(p.tenantId)
    stubs(env).workflow?.setStatus(run.id, crashed)

    const res = await settle(p, run.id, env)
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ status: 'failed' })
    const row = await rowOf(run.id)
    expect(row.status).toBe('failed')
    expect(row.error).toBe('boom')
    expect(row.finishedAt).not.toBeNull()
  })

  it('leaves a run the engine still holds untouched', async () => {
    const env = createTestEnv()
    const p = await person()
    const run = await runningRun(p.tenantId)
    stubs(env).workflow?.setStatus(run.id, { status: 'running' })

    const res = await settle(p, run.id, env)
    expect(await json(res)).toEqual({ status: 'running' })
    const row = await rowOf(run.id)
    expect(row.status).toBe('running')
    expect(row.error).toBeNull()
    expect(row.finishedAt).toBeNull()
  })

  it('another organisation’s run is the 404 an absent one is, and stays as it was', async () => {
    const env = createTestEnv()
    const owner = await person()
    const stranger = await person()
    const run = await runningRun(owner.tenantId)
    stubs(env).workflow?.setStatus(run.id, crashed)

    const res = await settle(stranger, run.id, env)
    expect(res.status).toBe(404)
    expect(await json(res)).toMatchObject({ statusCode: 404 })
    expect((await settle(stranger, crypto.randomUUID(), env)).status).toBe(404)
    expect((await settle(stranger, 'not-a-uuid', env)).status).toBe(404)
    expect(stubs(env).workflow?.statusCalls).not.toContain(run.id)
    expect((await rowOf(run.id)).status).toBe('running')
  })

  it('a unit reaches its own agents and those of a unit it dependsOn, never another’s', async () => {
    const env = createTestEnv()
    const p = await person()
    const run = await runningRun(p.tenantId)
    stubs(env).workflow?.setStatus(run.id, { status: 'running' })

    const refused = await settle(p, run.id, env, 'fixture-stranger')
    expect(refused.status).toBe(403)
    expect(await json(refused)).toMatchObject({ code: 'agent_outside_unit' })
    expect(stubs(env).workflow?.statusCalls).not.toContain(run.id)

    expect((await settle(p, run.id, env, 'fixture-consumer')).status).toBe(200)
  })

  it('a core route (no unit stamped) settles nothing', async () => {
    const env = createTestEnv()
    const p = await person()
    const run = await runningRun(p.tenantId)
    stubs(env).workflow?.setStatus(run.id, crashed)

    const refused = await settle(p, run.id, env, 'core')
    expect(refused.status).toBe(403)
    expect(await json(refused)).toMatchObject({ code: 'agent_outside_unit' })
    expect(stubs(env).workflow?.statusCalls).not.toContain(run.id)
    expect((await rowOf(run.id)).status).toBe('running')
  })

  it('describeAiError is reachable from kit-sdk/ai: the kit’s own sentence', () => {
    expect(describeAiError).toBe(kitDescribeAiError)
    expect(AiError).toBe(KitAiError)
    const err = new AiError('auth', 'anthropic', 'invalid x-api-key')
    expect(describeAiError(err)).toBe(kitDescribeAiError(err))
    expect(describeAiError(err)).not.toContain('x-api-key')
  })
})
