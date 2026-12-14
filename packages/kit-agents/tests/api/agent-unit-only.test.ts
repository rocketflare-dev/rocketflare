// @vitest-fixture-agents
/**
 * An agent its unit alone starts (`AgentMeta.startedBy: 'unit'`), as a domain starts its own
 * agents from its pages: for anyone but a run admin of its unit the kit's generic doors leave it
 * out whatever the person's `create AgentRun` cell allows — `GET /api/agents` does not list it,
 * `POST /api/agents/runs` and `/runs/batch` answer 403 `agent_unit_only` and start nothing — while
 * `RequestCtx.startAgentRun` (`door: 'unit'`) still starts it from its own unit and from a unit
 * that `dependsOn` it, and a unit with no edge is refused as for any agent (403
 * `agent_outside_unit`). A run admin (the owner here) lists and starts it from the generic doors.
 * An agent without the flag is untouched.
 */

import { AGENTS } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { agentRuns } from '@kit-app/db/schema'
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
import { requestCtx } from '@rocketflare/kit-sdk/http'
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
import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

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
    return c.json(await requestCtx(c).startAgentRun(body), 202)
  })
}

const original = AGENTS[FIXTURE_AGENT]

beforeEach(() => {
  // Non-exclusive, so each start is its own run and the batch route reaches the unit-only check.
  AGENTS[FIXTURE_AGENT] = {
    ...original,
    meta: {
      ...original.meta,
      exclusive: false,
      startedBy: 'unit',
      inputSchema: z.object({ text: z.string().min(1) }),
    },
  } as AnyAgentDefinition
})
afterEach(() => {
  AGENTS[FIXTURE_AGENT] = original
})

async function member(role: 'member' | 'owner' = 'member') {
  const tenantId = (await createTestTenant(db)).id
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role)
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  return { tenantId, userId: user.id, cookie }
}

type Person = Awaited<ReturnType<typeof member>>

const good = { agentKey: FIXTURE_AGENT, input: { text: 'Some text.' } }

const viaUnit = (p: Person, unit: string) =>
  request(
    `/${unit}/start`,
    { method: 'POST', headers: p.cookie },
    { app, env: createTestEnv(), json: good }
  )
const viaKit = (p: Person, path: string, body: unknown) =>
  request(path, { method: 'POST', headers: p.cookie }, { env: createTestEnv(), json: body })

const runsOf = (tenantId: string) =>
  db.select().from(agentRuns).where(eq(agentRuns.tenantId, tenantId))

describe("an agent its unit alone starts (startedBy: 'unit')", () => {
  it('is not listed by GET /api/agents; an agent of the same unit without the flag is', async () => {
    const p = await member()
    const res = await request('/api/agents', { headers: p.cookie })
    expect(res.status).toBe(200)
    const keys = (await json<{ items: { key: string }[] }>(res)).items.map(a => a.key)
    expect(keys).not.toContain(FIXTURE_AGENT)
    expect(keys).toContain(FIXTURE_AGENT_B)
  })

  it('answers 403 agent_unit_only on POST /api/agents/runs and /runs/batch, starting nothing', async () => {
    const p = await member()
    const single = await viaKit(p, '/api/agents/runs', good)
    expect(single.status).toBe(403)
    expect(await json(single)).toMatchObject({ statusCode: 403, code: 'agent_unit_only' })
    const batch = await viaKit(p, '/api/agents/runs/batch', {
      agentKey: FIXTURE_AGENT,
      inputs: [{ text: 'Some text.' }],
    })
    expect(batch.status).toBe(403)
    expect(await json(batch)).toMatchObject({ statusCode: 403, code: 'agent_unit_only' })
    expect(await runsOf(p.tenantId)).toEqual([])
  })

  it('starts from its own unit through RequestCtx.startAgentRun, as the person', async () => {
    const p = await member()
    const res = await viaUnit(p, FIXTURE_UNIT)
    expect(res.status).toBe(202)
    const { runId } = await json<{ runId: string }>(res)
    const [row] = await db.select().from(agentRuns).where(eq(agentRuns.id, runId))
    expect(row).toMatchObject({
      tenantId: p.tenantId,
      agentKey: FIXTURE_AGENT,
      requestedByUserId: p.userId,
      status: 'queued',
    })
  })

  it('starts from a unit that dependsOn its unit', async () => {
    const p = await member()
    const res = await viaUnit(p, 'fixture-consumer')
    expect(res.status).toBe(202)
    expect(await runsOf(p.tenantId)).toHaveLength(1)
  })

  it('is refused to a unit with no edge to its unit, starting nothing', async () => {
    const p = await member()
    const res = await viaUnit(p, 'fixture-stranger')
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ code: 'agent_outside_unit' })
    expect(await runsOf(p.tenantId)).toEqual([])
  })

  it('leaves an agent without the flag to the generic doors', async () => {
    const p = await member()
    const res = await viaKit(p, '/api/agents/runs', {
      agentKey: FIXTURE_AGENT_B,
      input: { topic: 'A topic.' },
    })
    expect(res.status).toBe(202)
  })

  it('stays open to a run admin of its unit: listed, and started through /runs and /runs/batch', async () => {
    const p = await member('owner')
    const listed = await request('/api/agents', { headers: p.cookie })
    expect(listed.status).toBe(200)
    const keys = (await json<{ items: { key: string }[] }>(listed)).items.map(a => a.key)
    expect(keys).toContain(FIXTURE_AGENT)
    expect((await viaKit(p, '/api/agents/runs', good)).status).toBe(202)
    const batch = await viaKit(p, '/api/agents/runs/batch', {
      agentKey: FIXTURE_AGENT,
      inputs: [{ text: 'Some text.' }],
    })
    expect(batch.status).toBe(202)
    expect(await runsOf(p.tenantId)).toHaveLength(2)
  })
})
