// @vitest-fixture-agents
/**
 * A suspended organisation runs no agents: a run cannot be started for it by a route, a plugin or
 * a batch (403 `tenant_suspended`); a run queued before the suspension settles `cancelled` when
 * its Workflow reaches it, with no model call; and suspending ends the runs nothing is executing.
 */

import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { agentRuns, tenants } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { overrideResolveChatForTests } from '@rocketflare/kit-ai/models/internal/resolve'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { createAgentRunWorkflow } from '@rocketflare/kit-platform-cloudflare/agent-run'
import {
  createExecutionContext,
  createTestEnv,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createFakeWorkflowStep } from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
import {
  createTestGlobalAdmin,
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enqueueRun, enqueueRunBatch, getRun, listEvents } from '../../../src/runs/internal/runs'

/** The app's Workflow class, declared as `worker.ts` declares it. */
class AgentRunWorkflow extends createAgentRunWorkflow(kit) {}

const resolved = vi.hoisted(() => ({ calls: 0 }))

overrideResolveChatForTests(async () => {
  resolved.calls += 1
  throw new Error('a suspended organisation reached the chat provider')
})

const db = setupTestDatabase()

const originalB = AGENTS[FIXTURE_AGENT_B]

beforeEach(() => {
  resolved.calls = 0
})

afterEach(() => {
  AGENTS[FIXTURE_AGENT_B] = originalB
})

async function suspend(tenantId: string) {
  await db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, tenantId))
}

async function drive(env: TestEnv, runId: string, tenantId: string) {
  const { step } = createFakeWorkflowStep()
  const workflow = new AgentRunWorkflow(createExecutionContext(), env)
  return workflow.run(
    {
      payload: { runId, tenantId },
      timestamp: new Date(),
      instanceId: runId,
      workflowName: 'rocketflare-agent-run',
    },
    step as unknown as Parameters<AgentRunWorkflow['run']>[1]
  )
}

describe('starting a run for a suspended organisation', () => {
  it('the route refuses it and stores no run', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    await suspend(tenant.id)
    const res = await request(
      '/api/agents/runs',
      { method: 'POST', headers: cookie },
      { json: { agentKey: FIXTURE_AGENT, input: { text: 'Some text.' } } }
    )
    expect(res.status).toBe(403)
    expect((await json<{ code: string }>(res)).code).toBe(ERROR_CODES.tenantSuspended)
    expect(await db.select().from(agentRuns).where(eq(agentRuns.tenantId, tenant.id))).toEqual([])
  })

  it('enqueueRun and enqueueRunBatch refuse it with 403 tenant_suspended, creating nothing', async () => {
    const env = createTestEnv()
    const cfg = loadConfig(env)
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    await suspend(tenant.id)
    await expect(
      enqueueRun(db, cfg, testRuns(env), {
        units: testHost.units,
        agents: agentDirectory,
        tenantId: tenant.id,
        agentKey: FIXTURE_AGENT,
        input: { text: 'Some text.' },
        userId: user.id,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.tenantSuspended })
    // A batch takes a non-exclusive agent only.
    AGENTS[FIXTURE_AGENT_B] = { ...originalB, meta: { ...originalB.meta, exclusive: false } }
    await expect(
      enqueueRunBatch(db, cfg, testRuns(env), {
        units: testHost.units,
        agents: agentDirectory,
        tenantId: tenant.id,
        agentKey: FIXTURE_AGENT_B,
        inputs: [{ topic: 'volcanoes' }],
        userId: user.id,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.tenantSuspended })
    expect(await db.select().from(agentRuns).where(eq(agentRuns.tenantId, tenant.id))).toEqual([])
  })
})

describe('a run queued before the suspension', () => {
  it('settles cancelled when executed, with no model call', async () => {
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
      units: testHost.units,
      agents: agentDirectory,
      tenantId: tenant.id,
      agentKey: FIXTURE_AGENT,
      input: { text: 'Some text.' },
      userId: user.id,
    })
    await suspend(tenant.id)

    const outcome = await drive(env, run.id, tenant.id)
    expect(outcome.status).toBe('cancelled')
    expect(resolved.calls).toBe(0)
    expect(await getRun(db, tenant.id, run.id)).toMatchObject({
      status: 'cancelled',
      error: null,
      output: null,
    })
    const events = await listEvents(db, tenant.id, run.id)
    expect(events.at(-1)).toMatchObject({
      type: 'status',
      data: { status: 'cancelled', reason: 'tenant_suspended' },
    })
  })

  it('is cancelled by the suspension itself, and the suspension is reversible', async () => {
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
      units: testHost.units,
      agents: agentDirectory,
      tenantId: tenant.id,
      agentKey: FIXTURE_AGENT,
      input: { text: 'Some text.' },
      userId: user.id,
    })
    const admin = await createTestGlobalAdmin(db)
    const cookie = sessionCookieHeader(await createTestSession(db, admin.id))
    const suspendRoute = (suspended: boolean) =>
      request(
        `/api/admin/tenants/${tenant.id}/suspend`,
        { method: 'POST', headers: cookie },
        { env, json: { suspended } }
      )
    expect((await suspendRoute(true)).status).toBe(200)
    expect((await getRun(db, tenant.id, run.id))?.status).toBe('cancelled')

    expect((await suspendRoute(false)).status).toBe(200)
    const again = await enqueueRun(db, loadConfig(env), testRuns(env), {
      units: testHost.units,
      agents: agentDirectory,
      tenantId: tenant.id,
      agentKey: FIXTURE_AGENT,
      input: { text: 'Some text.' },
      userId: user.id,
    })
    expect(again).toMatchObject({ deduplicated: false, run: { status: 'queued' } })
  })
})
