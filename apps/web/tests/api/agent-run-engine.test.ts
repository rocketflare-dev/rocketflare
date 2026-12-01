// @vitest-fixture-agents
/**
 * The run engine seam (`platform.runs`), end to end against the real database, with a NEUTRAL
 * engine (`RecordingRunEngine`, `@testkit/unit`) and a neutral `Step` — and an env WITHOUT the
 * `AGENT_RUN_WORKFLOW` binding, so anything that still read the binding would find nothing:
 *
 * - start → park → resume → finish: `enqueueRun` creates the instance on the engine; the body parks
 *   on `resume#0`; the answer (`resolveInterrupt` → `resumeRun` → `nudgeOrRestartInstance`, the
 *   resolve route's own calls) wakes the instance through the engine; the body resumes and the run
 *   settles `succeeded`;
 * - cancel: a parked run's cancel wakes its sleeping instance, a running run's second cancel
 *   terminates it — both through the engine;
 * - the active-run cap is a 429 before the engine is asked anything, and no engine is a 503 before
 *   any write, even when the env has the binding;
 * - the Workflow class: `createAgentRunWorkflow(kit)` builds the config and the platform from its
 *   host once per `run()` and hands them to the body.
 */
import { AGENT_RESUME_EVENT } from '@rocketflare/shared/ai/agents'
import type { AgentInterruptSpec } from '@rocketflare/shared/ai/interrupts'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { AgentContext, AnyAgentDefinition } from '@/api/services/agents/definition'
import { listInterrupts, resolveInterrupt } from '@/api/services/agents/interrupts'
import { AGENTS, agentDirectory } from '@/api/services/agents/registry'
import {
  enqueueRun,
  getRun,
  nudgeOrRestartInstance,
  requestCancel,
  resumeRun,
} from '@/api/services/agents/runs'
import { claimStep } from '@/api/services/agents/runtime'
import { overrideResolveChatForTests } from '@/api/services/ai/resolve'
import type { Logger } from '@/api/utils/core/logger'
import { createAgentRunWorkflow } from '@/api/workflows/agent-run'
import { runAgentRun } from '@/api/workflows/agent-run-body'
import { type AppConfig, loadConfig } from '@/config'
import { agentRuns } from '@/db/schema'
import { kit } from '@/kit'
import type { CoreHost, EnvHost } from '@/platform/host'
import type { Platform, Step } from '@/platform/types'
import { FakeChatClient } from '../helpers/ai'
import { createTestTenantWithUser } from '../helpers/auth'
import { setupTestDatabase } from '../helpers/db'
import { testHost } from '../helpers/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '../helpers/fixture-agents'
import { testPlatform } from '../helpers/platform'
import { RecordingRunEngine } from '../kit/unit'
import { createExecutionContext, createTestEnv, type TestEnv } from '../mocks/bindings'
import { createFakeWorkflowStep } from '../mocks/cloudflare-workers'

const db = setupTestDatabase()

// The agent body below calls no model; the resolver still runs before it, so answer it.
overrideResolveChatForTests(async () => ({
  client: new FakeChatClient([], 'anthropic_compatible'),
  provider: 'anthropic_compatible',
  model: 'fake-model',
  source: 'tenant',
  billedToPlatform: false,
  maxOutputTokens: 2048,
}))

const APPROVAL: AgentInterruptSpec = { kind: 'approval', message: 'Go ahead?' }
const originals = { ...AGENTS }

/** The fixture agent asks one question, then returns what it was told. */
function installAsker(): void {
  AGENTS[FIXTURE_AGENT] = {
    meta: { ...originals[FIXTURE_AGENT].meta, inputSchema: z.any(), outputSchema: z.any() },
    run: async (ctx: AgentContext) => {
      const answer = await ctx.interrupt({ key: 'go', spec: APPROVAL })
      return { answer: answer.status }
    },
  } as AnyAgentDefinition
}

beforeEach(() => {
  installAsker()
})

afterEach(() => {
  Object.assign(AGENTS, originals)
})

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

/** A test env with NO Workflow binding: the engine is only ever the one the test hands in. */
function bindinglessEnv(overrides: Partial<TestEnv> = {}): TestEnv {
  return createTestEnv({ AGENT_RUN_WORKFLOW: undefined, ...overrides })
}

/** The app's platform over the env, with the neutral engine as its `runs`. */
function platformWith(env: TestEnv, runs: RecordingRunEngine): Platform {
  return { ...testPlatform(env), runs }
}

/**
 * A neutral `Step`: `do` runs its body inline; `waitForEvent` lets the test act (`onWait`), then
 * returns the resume event the ENGINE received for this instance since the wait began, or throws
 * as a timeout would when none arrived.
 */
function neutralStep(engine: RecordingRunEngine, instanceId: string, onWait: () => Promise<void>) {
  const names: string[] = []
  const step: Step = {
    do: (async (name: string, ...rest: unknown[]) => {
      names.push(name)
      const fn = rest[rest.length - 1] as () => Promise<unknown>
      return fn()
    }) as Step['do'],
    async waitForEvent(name, options) {
      names.push(name)
      const seen = engine.events.length
      await onWait()
      const event = engine.events
        .slice(seen)
        .find(e => e.instanceId === instanceId && e.type === options.type)
      if (!event) throw new Error(`timed out waiting for ${options.type}`)
      return event.payload
    },
  }
  return { step, names }
}

async function startRun(env: TestEnv, engine: RecordingRunEngine, agentKey = FIXTURE_AGENT) {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const { run } = await enqueueRun(db, loadConfig(env), engine, {
    units: testHost.units,
    agents: agentDirectory,
    tenantId: tenant.id,
    agentKey,
    input: { text: 'Volcanoes erupt.' },
    userId: user.id,
  })
  return { run, user, tenant }
}

describe('the run engine seam: start → park → resume → finish', () => {
  it('starts on the engine, parks, is woken through the engine by the answer, and settles', async () => {
    const env = bindinglessEnv()
    const engine = new RecordingRunEngine()
    const { run, user, tenant } = await startRun(env, engine)
    expect(engine.created).toEqual([{ id: run.id, params: { runId: run.id, tenantId: tenant.id } }])
    expect(run).toMatchObject({ status: 'queued', instanceId: run.id })

    let parkedAs: string | undefined
    const { step, names } = neutralStep(engine, run.id, async () => {
      // What the resolve route does, in its order: the answer, the transition, then the wake.
      parkedAs = (await getRun(db, tenant.id, run.id))?.status
      const [ask] = await listInterrupts(db, tenant.id, run.id, 'pending')
      if (!ask) throw new Error('no ask')
      await resolveInterrupt(db, {
        tenantId: tenant.id,
        runId: run.id,
        interruptId: ask.id,
        status: 'resolved',
        payload: { approved: true },
        resolvedByUserId: user.id,
      })
      const resumed = await resumeRun(db, tenant.id, run.id)
      if (!resumed) throw new Error('the run was not parked')
      await nudgeOrRestartInstance(db, engine, resumed, { interruptId: ask.id })
    })

    const config = loadConfig(env)
    const outcome = await runAgentRun({ runId: run.id, tenantId: tenant.id }, step, {
      env,
      openDatabase: () => kit.database(env, config),
      config,
      platform: platformWith(env, engine),
      units: kit.units,
      contracts: kit.contracts,
    })

    expect(parkedAs).toBe('awaiting_input')
    expect(names).toEqual(['claim', 'execute#0', 'resume#0', 'execute#1', 'finish'])
    expect(engine.events).toEqual([
      {
        instanceId: run.id,
        type: AGENT_RESUME_EVENT,
        payload: { interruptId: expect.any(String) },
      },
    ])
    expect(outcome).toMatchObject({ runId: run.id, status: 'succeeded' })
    expect(await getRun(db, tenant.id, run.id)).toMatchObject({
      status: 'succeeded',
      output: { answer: 'resolved' },
    })
    // Nothing else was started: the body reached the engine only through the resolve path.
    expect(engine.created).toHaveLength(1)
  })

  it('a wake whose instance is gone restarts it on the engine as <runId>-r1', async () => {
    const env = bindinglessEnv()
    const engine = new RecordingRunEngine()
    const { run, tenant } = await startRun(env, engine)
    await claimStep(db, testPlatform(env), fakeLogger(), { runId: run.id, tenantId: tenant.id })
    await db.update(agentRuns).set({ status: 'awaiting_input' }).where(eq(agentRuns.id, run.id))
    const resumed = await resumeRun(db, tenant.id, run.id)
    if (!resumed) throw new Error('not parked')
    engine.notFoundOnSendEvent = true

    const restarted = await nudgeOrRestartInstance(db, engine, resumed, { interruptId: null })
    expect(restarted.instanceId).toBe(`${run.id}-r1`)
    expect(engine.created.map(c => c.id)).toEqual([run.id, `${run.id}-r1`])
  })
})

describe('the run engine seam: cancel', () => {
  it('cancelling a parked run wakes its sleeping instance through the engine', async () => {
    const env = bindinglessEnv()
    const engine = new RecordingRunEngine()
    const { run, tenant } = await startRun(env, engine)
    await db.update(agentRuns).set({ status: 'awaiting_input' }).where(eq(agentRuns.id, run.id))

    const settled = await requestCancel(db, tenant.id, run.id, undefined, engine)
    expect(settled?.status).toBe('cancelled')
    expect(engine.events).toEqual([
      { instanceId: run.id, type: AGENT_RESUME_EVENT, payload: { interruptId: null } },
    ])
  })

  it('a running run: the first cancel sets the flag, the second terminates the instance on the engine', async () => {
    const env = bindinglessEnv()
    const engine = new RecordingRunEngine()
    const { run, tenant } = await startRun(env, engine)
    await claimStep(db, testPlatform(env), fakeLogger(), { runId: run.id, tenantId: tenant.id })

    const first = await requestCancel(db, tenant.id, run.id, undefined, engine)
    expect(first).toMatchObject({ status: 'running', cancelRequestedAt: expect.any(Date) })
    expect(engine.terminated).toEqual([])

    const forced = await requestCancel(db, tenant.id, run.id, undefined, engine)
    expect(forced?.status).toBe('cancelled')
    expect(engine.terminated).toEqual([run.id])
  })

  it('without an engine the force still settles the row, and nothing is terminated', async () => {
    const env = bindinglessEnv()
    const engine = new RecordingRunEngine()
    const { run, tenant } = await startRun(env, engine)
    await claimStep(db, testPlatform(env), fakeLogger(), { runId: run.id, tenantId: tenant.id })
    await requestCancel(db, tenant.id, run.id, undefined, null)
    const forced = await requestCancel(db, tenant.id, run.id, undefined, null)
    expect(forced?.status).toBe('cancelled')
    expect(engine.terminated).toEqual([])
  })
})

describe('the run engine seam: the gates before the engine', () => {
  it('429 agent_runs_limit at the active-run cap, before the engine is asked for an instance', async () => {
    const env = bindinglessEnv({ AGENT_MAX_ACTIVE_RUNS_PER_TENANT: '1' })
    const engine = new RecordingRunEngine()
    const { run, user, tenant } = await startRun(env, engine)
    await expect(
      enqueueRun(db, loadConfig(env), engine, {
        units: testHost.units,
        agents: agentDirectory,
        tenantId: tenant.id,
        agentKey: FIXTURE_AGENT_B,
        input: { topic: 'Why volcanoes erupt' },
        userId: user.id,
      })
    ).rejects.toMatchObject({ statusCode: 429, code: 'agent_runs_limit' })
    expect(engine.created.map(c => c.id)).toEqual([run.id])
    const rows = await db.select().from(agentRuns).where(eq(agentRuns.tenantId, tenant.id))
    expect(rows).toHaveLength(1)
  })

  it('503 agent_runs_not_configured with no engine — even when the env has the binding', async () => {
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    await expect(
      enqueueRun(db, loadConfig(env), null, {
        units: testHost.units,
        agents: agentDirectory,
        tenantId: tenant.id,
        agentKey: FIXTURE_AGENT,
        input: { text: 'x' },
        userId: user.id,
      })
    ).rejects.toMatchObject({ statusCode: 503, code: 'agent_runs_not_configured' })
    const rows = await db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.tenantId, tenant.id), eq(agentRuns.agentKey, FIXTURE_AGENT)))
    expect(rows).toEqual([])
  })
})

describe('createAgentRunWorkflow(kit)', () => {
  it('builds the config and the platform from its host once per run(), and the body runs on them', async () => {
    const env = bindinglessEnv()
    const engine = new RecordingRunEngine()
    const config = vi.fn((e: TestEnv) => kit.config(e))
    const platform = vi.fn((e: TestEnv, _config: AppConfig) => platformWith(e, engine))
    const testHost: EnvHost<TestEnv> & CoreHost = {
      config,
      platform,
      database: kit.database,
      units: kit.units,
      contracts: kit.contracts,
    }
    class Workflow extends createAgentRunWorkflow(testHost) {}

    // A queued run, then its instance: the ask is answered before the instance waits, so the
    // second execute finds it — the fake step's wait returns the payload it is handed.
    const { run, user, tenant } = await startRun(env, engine)
    const { step, names } = createFakeWorkflowStep({
      onWait: async () => {
        const [ask] = await listInterrupts(db, tenant.id, run.id, 'pending')
        if (!ask) throw new Error('no ask')
        await resolveInterrupt(db, {
          tenantId: tenant.id,
          runId: run.id,
          interruptId: ask.id,
          status: 'resolved',
          payload: { approved: true },
          resolvedByUserId: user.id,
        })
        await resumeRun(db, tenant.id, run.id)
        return { interruptId: ask.id }
      },
    })
    const outcome = await new Workflow(createExecutionContext(), env).run(
      {
        payload: { runId: run.id, tenantId: tenant.id },
        timestamp: new Date(),
        instanceId: run.id,
        workflowName: 'rocketflare-agent-run',
      },
      // The fake step is the neutral recorder; the class's parameter is Cloudflare's `WorkflowStep`.
      step as never
    )
    expect(outcome.status).toBe('succeeded')
    expect(names).toEqual(['claim', 'execute#0', 'resume#0', 'execute#1', 'finish'])
    expect(config).toHaveBeenCalledTimes(1)
    expect(platform).toHaveBeenCalledTimes(1)
    expect(platform.mock.calls[0]?.[1]).toBe(config.mock.results[0]?.value)
  })
})
