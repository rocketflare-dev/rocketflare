// @vitest-fixture-agents
/**
 * A run settled with no Workflow step to hand still announces `kit.agent-run.settled`, exactly
 * once (`run:<id>`):
 *
 * - settled on read (`GET /api/agents/runs/:id`): an instance that errored, and a park whose every
 *   ask has expired;
 * - settled by the hourly sweep (`sweepLostRuns`);
 * - never twice: a second read, a sweep after a read, and the Workflow's own `finish` after a read
 *   find the first event;
 * - never the read's failure: with no queue to deliver on, the read still answers 200 and settles.
 */

import { KIT_RUN_SETTLED_EVENT } from '@rocketflare/kit-contracts/registry/agents'
import type { AgentEventTrigger } from '@rocketflare/kit-core/events/internal/types'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { createAgentRunWorkflow } from '@rocketflare/kit-platform-cloudflare/agent-run'
import {
  createExecutionContext,
  createTestEnv,
  stubs,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createFakeWorkflowStep } from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { withSweepLock } from '@rocketflare/kit-testkit/internal/sweeps'
import { and, eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AGENTS, agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { agentRuns, pluginEvents } from '@/db/schema'
import { kit } from '@/kit'
import type { AnyAgentDefinition } from '../../src/definition'
import { requestInterrupt } from '../../src/interrupts/internal/interrupts'
import { claimRun, enqueueRun, getRun, parkRun } from '../../src/runs/internal/runs'
import { settleOnRead } from '../../src/runs/run-reads'
import { runSweepLostRuns, SWEEP_STALE_MS } from '../../src/runs/sweeps'
import { sweepLostRunsTask } from '../../src/unit'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

class AgentRunWorkflow extends createAgentRunWorkflow(kit) {}

const db = setupTestDatabase()

const originalA = AGENTS[FIXTURE_AGENT]
const originalB = AGENTS[FIXTURE_AGENT_B]

/** Somebody listens: B follows every settle of A, so an announce is not a no-op. */
const followsA: AgentEventTrigger = {
  event: KIT_RUN_SETTLED_EVENT as never,
  where: p => (p as { agentKey: string }).agentKey === FIXTURE_AGENT,
  input: p => ({ topic: (p as { runId: string }).runId }),
}

beforeEach(() => {
  AGENTS[FIXTURE_AGENT_B] = {
    meta: { ...originalB.meta, inputSchema: z.any(), outputSchema: z.any(), exclusive: false },
    run: async () => ({ ok: true }),
    triggers: [followsA],
  } as AnyAgentDefinition
})
afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalA
  AGENTS[FIXTURE_AGENT_B] = originalB
})

/** A `defer` that keeps the work until `flush`. */
function collectingDefer() {
  const work: Array<() => Promise<unknown>> = []
  return {
    defer: (fn: () => Promise<unknown>) => {
      work.push(fn)
    },
    flush: async () => {
      for (const fn of work.splice(0)) await fn()
    },
  }
}

function quietLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

/** A claimed run of A, started by a member who may read it, and their cookie. */
async function startedRun(env: TestEnv) {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId: tenant.id,
    agentKey: FIXTURE_AGENT,
    input: { text: 'anything' },
    userId: user.id,
  })
  await claimRun(db, tenant.id, run.id)
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  return { run, tenantId: tenant.id, cookie }
}

async function parkExpired(tenantId: string, runId: string) {
  await parkRun(db, tenantId, runId)
  await requestInterrupt(db, {
    tenantId,
    runId,
    key: 'approve',
    spec: { kind: 'approval', message: 'Send it?' },
    expiresAt: new Date(Date.now() - 60_000),
  })
}

const settledEvents = (tenantId: string, runId: string) =>
  db
    .select()
    .from(pluginEvents)
    .where(
      and(
        eq(pluginEvents.tenantId, tenantId),
        eq(pluginEvents.name, KIT_RUN_SETTLED_EVENT),
        sql`${pluginEvents.payload}->>'runId' = ${runId}`
      )
    )

const read = (env: TestEnv, runId: string, cookie: Record<string, string>) =>
  request(`/api/agents/runs/${runId}`, { headers: cookie }, { env })

async function sweep(env: TestEnv, runId: string) {
  await db
    .update(agentRuns)
    .set({ updatedAt: new Date(Date.now() - SWEEP_STALE_MS - 60_000) })
    .where(eq(agentRuns.id, runId))
  await sweepLostRunsTask(agentDirectory).run({
    db,
    config: loadConfig(env),
    env,
    platform: testPlatform(env),
    logger: quietLogger(),
    units: testHost.units,
  } as never)
}

describe('a settle on read', () => {
  it('announces an instance that errored, once, however often the run is read', async () => {
    const env = createTestEnv()
    const { run, tenantId, cookie } = await startedRun(env)
    stubs(env).workflow?.setStatus(run.id, {
      status: 'errored',
      error: { name: 'Error', message: 'boom' },
    })

    const res = await read(env, run.id, cookie)
    expect(res.status).toBe(200)
    expect((await getRun(db, tenantId, run.id))?.status).toBe('failed')
    const [event, ...more] = await settledEvents(tenantId, run.id)
    expect(more).toEqual([])
    expect(event?.idempotencyKey).toBe(`run:${run.id}`)
    expect(event?.payload).toMatchObject({ runId: run.id, status: 'failed' })

    expect((await read(env, run.id, cookie)).status).toBe(200)
    expect(await settledEvents(tenantId, run.id)).toHaveLength(1)
  })

  it('announces a park whose every ask expired', async () => {
    const env = createTestEnv()
    const { run, tenantId, cookie } = await startedRun(env)
    await parkExpired(tenantId, run.id)

    expect((await read(env, run.id, cookie)).status).toBe(200)
    expect((await getRun(db, tenantId, run.id))?.status).toBe('cancelled')
    const events = await settledEvents(tenantId, run.id)
    expect(events.map(e => (e.payload as { status: string }).status)).toEqual(['cancelled'])
  })

  it('announces nothing for a run still running', async () => {
    const env = createTestEnv()
    const { run, tenantId, cookie } = await startedRun(env)
    stubs(env).workflow?.setStatus(run.id, { status: 'running' })
    expect((await read(env, run.id, cookie)).status).toBe(200)
    expect(await settledEvents(tenantId, run.id)).toEqual([])
  })

  it('is never the read’s failure: with no queue it still answers and settles', async () => {
    const env = createTestEnv({ JOBS_QUEUE: undefined })
    const { run, tenantId, cookie } = await startedRun(env)
    stubs(env).workflow?.setStatus(run.id, {
      status: 'errored',
      error: { name: 'Error', message: 'boom' },
    })
    const res = await read(env, run.id, cookie)
    expect(res.status).toBe(200)
    expect(await json(res)).toMatchObject({ status: 'failed' })
    expect((await getRun(db, tenantId, run.id))?.status).toBe('failed')
  })

  it('is not announced again by the Workflow finishing the same run', async () => {
    const env = createTestEnv()
    const { run, tenantId, cookie } = await startedRun(env)
    stubs(env).workflow?.setStatus(run.id, { status: 'terminated' })
    expect((await read(env, run.id, cookie)).status).toBe(200)
    expect(await settledEvents(tenantId, run.id)).toHaveLength(1)

    // The instance's own body reaches `claim`, finds the row settled and announces it: no second.
    const { step } = createFakeWorkflowStep()
    await new AgentRunWorkflow(createExecutionContext(), env).run(
      {
        payload: { runId: run.id, tenantId },
        timestamp: new Date(),
        instanceId: run.id,
        workflowName: 'w',
      },
      step as unknown as Parameters<AgentRunWorkflow['run']>[1]
    )
    expect(await settledEvents(tenantId, run.id)).toHaveLength(1)
  })
})

describe('the read path defers the announce', () => {
  it('records nothing until the response has gone, then one event', async () => {
    const env = createTestEnv()
    const { run, tenantId } = await startedRun(env)
    stubs(env).workflow?.setStatus(run.id, {
      status: 'errored',
      error: { name: 'Error', message: 'boom' },
    })
    const row = await getRun(db, tenantId, run.id)
    if (!row) throw new Error('the run is there')
    const later = collectingDefer()
    const settled = await settleOnRead(
      {
        db,
        runs: testRuns(env),
        agents: agentDirectory,
        settled: { jobs: testPlatform(env).jobs, units: testHost.units, logger: quietLogger() },
        defer: later.defer,
      },
      row
    )
    expect(settled.status).toBe('failed')
    expect(await settledEvents(tenantId, run.id)).toEqual([])
    await later.flush()
    expect(await settledEvents(tenantId, run.id)).toHaveLength(1)
  })
})

describe('a queue that fails', () => {
  /** Every send refused: the announce must log it and never hand it to the caller. */
  const brokenJobs = {
    send: async () => {
      throw new Error('queue down')
    },
    sendBatch: async () => {
      throw new Error('queue down')
    },
  } as never

  it('is logged by the read path, never thrown', async () => {
    const env = createTestEnv()
    const { run, tenantId } = await startedRun(env)
    stubs(env).workflow?.setStatus(run.id, {
      status: 'errored',
      error: { name: 'Error', message: 'boom' },
    })
    const row = await getRun(db, tenantId, run.id)
    if (!row) throw new Error('the run is there')
    const logger = quietLogger()
    const deferred: Promise<unknown>[] = []
    await settleOnRead(
      {
        db,
        runs: testRuns(env),
        agents: agentDirectory,
        settled: { jobs: brokenJobs, units: testHost.units, logger },
        defer: fn => {
          deferred.push(fn())
        },
      },
      row
    )
    await expect(Promise.all(deferred)).resolves.toBeDefined()
    expect(logger.error).toHaveBeenCalled()
  })

  it('is logged by the sweep, which counts the run settled, not failed', async () => {
    await withSweepLock(db, async () => {
      const env = createTestEnv()
      const { run, tenantId } = await startedRun(env)
      stubs(env).workflow?.setStatus(run.id, {
        status: 'errored',
        error: { name: 'Error', message: 'gone' },
      })
      await db
        .update(agentRuns)
        .set({ updatedAt: new Date(Date.now() - SWEEP_STALE_MS - 60_000) })
        .where(eq(agentRuns.id, run.id))
      const logger = quietLogger()
      const result = await runSweepLostRuns(db, testRuns(env), agentDirectory, logger, {
        jobs: brokenJobs,
        units: testHost.units,
        logger,
      })
      expect((await getRun(db, tenantId, run.id))?.status).toBe('failed')
      expect(result.failed).toBe(0)
      expect(logger.error).toHaveBeenCalled()
    })
  })
})

describe('a settle by the sweep', () => {
  it('announces a lost run once, and a sweep after a read adds none', async () => {
    await withSweepLock(db, async () => {
      const env = createTestEnv()
      const lost = await startedRun(env)
      stubs(env).workflow?.setStatus(lost.run.id, {
        status: 'errored',
        error: { name: 'Error', message: 'gone' },
      })
      await sweep(env, lost.run.id)
      expect((await getRun(db, lost.tenantId, lost.run.id))?.status).toBe('failed')
      const [event, ...more] = await settledEvents(lost.tenantId, lost.run.id)
      expect(more).toEqual([])
      expect(event?.idempotencyKey).toBe(`run:${lost.run.id}`)

      const parked = await startedRun(env)
      await parkExpired(parked.tenantId, parked.run.id)
      await sweep(env, parked.run.id)
      expect(await settledEvents(parked.tenantId, parked.run.id)).toHaveLength(1)

      // Read first, then swept: the sweep finds nothing to settle and announces nothing new.
      const readFirst = await startedRun(env)
      stubs(env).workflow?.setStatus(readFirst.run.id, { status: 'terminated' })
      await read(env, readFirst.run.id, readFirst.cookie)
      await sweep(env, readFirst.run.id)
      expect(await settledEvents(readFirst.tenantId, readFirst.run.id)).toHaveLength(1)
    })
  })
})
