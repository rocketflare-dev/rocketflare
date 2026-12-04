// @vitest-fixture-agents
/**
 * The run engine seam (`platform.runs`), end to end against the real database, with a NEUTRAL
 * engine (`RecordingRunEngine`, `@testkit/unit`) serving the run's body over its neutral `Step` —
 * and an env WITHOUT the `AGENT_RUN_WORKFLOW` binding, so anything that still read the binding
 * would find nothing:
 *
 * - start → park → resume → finish: `enqueueRun` creates the instance and the engine runs the body;
 *   it parks on `resume#0`; the answer (`resolveInterrupt` → `resumeRun` → `nudgeOrRestartInstance`,
 *   the resolve route's own calls) wakes it through the engine, which REPLAYS the body from the top
 *   (`claim` and `execute#0` answer their recorded results, as Workflows' do) and the run settles
 *   `succeeded`; an invocation lost while parked replays the same way, claiming nothing twice;
 * - cancel: a parked run's cancel wakes its sleeping instance, a running run's second cancel
 *   terminates it — both through the engine;
 * - the active-run cap is a 429 before the engine is asked anything, and no engine is a 503 before
 *   any write, even when the env has the binding;
 * - the Workflow class: `createAgentRunWorkflow(kit)` builds the config and the platform from its
 *   host once per `run()` and hands them to the body.
 */

import type { AgentContext, AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import {
  type AgentRunParams,
  enqueueRun,
  getRun,
  nudgeOrRestartInstance,
  requestCancel,
  resumeRun,
} from '@rocketflare/kit-agents/runs/internal/runs'
import { runAgentRun } from '@rocketflare/kit-agents/runtime/internal/agent-run-body'
import { claimStep } from '@rocketflare/kit-agents/runtime/internal/runtime'
import { overrideResolveChatForTests } from '@rocketflare/kit-ai/models/internal/resolve'
import type { AgentInterruptSpec } from '@rocketflare/kit-contracts/ai/interrupts'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import type { CoreHost, EnvHost } from '@rocketflare/kit-core/platform/host'
import type { Platform, Step } from '@rocketflare/kit-core/platform/types'
import { createAgentRunWorkflow } from '@rocketflare/kit-platform-cloudflare/agent-run'
import {
  createExecutionContext,
  createTestEnv,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createFakeWorkflowStep,
  workflowStepOf,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { RecordingRunEngine } from '@rocketflare/kit-testkit/unit'
import { AGENT_RESUME_EVENT } from '@rocketflare/shared/ai/agents'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AGENTS, agentDirectory } from '@/api/services/agents/registry'
import { type AppConfig, loadConfig } from '@/config'
import { agentRuns } from '@/db/schema'
import { kit } from '@/kit'
import {
  listInterrupts,
  resolveInterrupt,
} from '../../../../packages/kit-agents/src/interrupts/interrupts'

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
 * A neutral engine that RUNS the app's run body for every instance it creates, replaying it from
 * the top on every wake, as a durable engine does.
 */
function servingEngine(env: TestEnv): RecordingRunEngine {
  const engine = new RecordingRunEngine()
  const config = loadConfig(env)
  return engine.serve<AgentRunParams>((params, step) =>
    runAgentRun(params, step, {
      env,
      openDatabase: () => kit.database(env, config),
      config,
      platform: platformWith(env, engine),
      units: kit.units,
      contracts: kit.contracts,
    })
  )
}

/** What the resolve route does, in its order: the answer, the transition, then the wake. */
async function answer(engine: RecordingRunEngine, tenantId: string, runId: string, userId: string) {
  const [ask] = await listInterrupts(db, tenantId, runId, 'pending')
  if (!ask) throw new Error('no ask')
  await resolveInterrupt(db, {
    tenantId,
    runId,
    interruptId: ask.id,
    status: 'resolved',
    payload: { approved: true },
    resolvedByUserId: userId,
    resolvedBy: null,
  })
  const resumed = await resumeRun(db, tenantId, runId)
  if (!resumed) throw new Error('the run was not parked')
  await nudgeOrRestartInstance(db, engine, resumed, { interruptId: ask.id })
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
  it('starts on the engine, parks, is woken through the engine by the answer, replays, and settles', async () => {
    const env = bindinglessEnv()
    const engine = servingEngine(env)
    const { run, user, tenant } = await startRun(env, engine)
    expect(engine.created).toEqual([{ id: run.id, params: { runId: run.id, tenantId: tenant.id } }])
    expect(run).toMatchObject({ instanceId: run.id })

    await engine.settled(run.id)
    expect((await (await engine.get(run.id)).status()).status).toBe('waiting')
    expect((await getRun(db, tenant.id, run.id))?.status).toBe('awaiting_input')
    expect(engine.stepsRun(run.id)).toEqual(['claim', 'execute#0'])

    await answer(engine, tenant.id, run.id, user.id)
    await engine.settled(run.id)

    // The wake re-ran the body from the top: `claim` and `execute#0` answered their recorded
    // results and ran once each.
    expect(engine.invocations(run.id)).toBe(2)
    expect(engine.stepsRun(run.id)).toEqual([
      'claim',
      'execute#0',
      'resume#0',
      'execute#1',
      'finish',
    ])
    expect(engine.events).toEqual([
      {
        instanceId: run.id,
        type: AGENT_RESUME_EVENT,
        payload: { interruptId: expect.any(String) },
      },
    ])
    expect((await (await engine.get(run.id)).status()).status).toBe('complete')
    expect(await getRun(db, tenant.id, run.id)).toMatchObject({
      status: 'succeeded',
      attempt: 1,
      output: { answer: 'resolved' },
    })
    // Nothing else was started: the body reached the engine only through the resolve path.
    expect(engine.created).toHaveLength(1)
  })

  it('an invocation lost while parked replays without claiming again, then settles on the answer', async () => {
    const env = bindinglessEnv()
    const engine = servingEngine(env)
    const { run, user, tenant } = await startRun(env, engine)
    await engine.settled(run.id)
    await engine.evict(run.id)
    await engine.settled(run.id)
    expect((await (await engine.get(run.id)).status()).status).toBe('waiting')
    expect(engine.stepsRun(run.id)).toEqual(['claim', 'execute#0'])
    expect(await listInterrupts(db, tenant.id, run.id, 'pending')).toHaveLength(1)

    await answer(engine, tenant.id, run.id, user.id)
    await engine.settled(run.id)
    expect(engine.invocations(run.id)).toBe(3)
    expect(await getRun(db, tenant.id, run.id)).toMatchObject({
      status: 'succeeded',
      attempt: 1,
      output: { answer: 'resolved' },
    })
  })

  it('a parked run’s cancel wakes the served instance, which settles the run cancelled', async () => {
    const env = bindinglessEnv()
    const engine = servingEngine(env)
    const { run, tenant } = await startRun(env, engine)
    await engine.settled(run.id)

    const cancelled = await requestCancel(db, tenant.id, run.id, undefined, engine, null, kitRoles)
    expect(cancelled?.status).toBe('cancelled')
    await engine.settled(run.id)
    expect((await (await engine.get(run.id)).status()).status).toBe('complete')
    expect((await getRun(db, tenant.id, run.id))?.status).toBe('cancelled')
  })

  it('a wake whose instance is gone restarts it on the engine as <runId>-r1', async () => {
    const env = bindinglessEnv()
    const engine = new RecordingRunEngine()
    const { run, tenant } = await startRun(env, engine)
    await claimStep(
      db,
      testPlatform(env),
      fakeLogger(),
      { runId: run.id, tenantId: tenant.id },
      { roles: kitRoles }
    )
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

    const settled = await requestCancel(db, tenant.id, run.id, undefined, engine, null, kitRoles)
    expect(settled?.status).toBe('cancelled')
    expect(engine.events).toEqual([
      { instanceId: run.id, type: AGENT_RESUME_EVENT, payload: { interruptId: null } },
    ])
  })

  it('a running run: the first cancel sets the flag, the second terminates the instance on the engine', async () => {
    const env = bindinglessEnv()
    const engine = new RecordingRunEngine()
    const { run, tenant } = await startRun(env, engine)
    await claimStep(
      db,
      testPlatform(env),
      fakeLogger(),
      { runId: run.id, tenantId: tenant.id },
      { roles: kitRoles }
    )

    const first = await requestCancel(db, tenant.id, run.id, undefined, engine, null, kitRoles)
    expect(first).toMatchObject({ status: 'running', cancelRequestedAt: expect.any(Date) })
    expect(engine.terminated).toEqual([])

    const forced = await requestCancel(db, tenant.id, run.id, undefined, engine, null, kitRoles)
    expect(forced?.status).toBe('cancelled')
    expect(engine.terminated).toEqual([run.id])
  })

  it('without an engine the force still settles the row, and nothing is terminated', async () => {
    const env = bindinglessEnv()
    const engine = new RecordingRunEngine()
    const { run, tenant } = await startRun(env, engine)
    await claimStep(
      db,
      testPlatform(env),
      fakeLogger(),
      { runId: run.id, tenantId: tenant.id },
      { roles: kitRoles }
    )
    await requestCancel(db, tenant.id, run.id, undefined, null, null, kitRoles)
    const forced = await requestCancel(db, tenant.id, run.id, undefined, null, null, kitRoles)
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
          resolvedBy: null,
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

  it('runs to succeeded over a WorkflowStep that replays, as Workflows hands one', async () => {
    const env = bindinglessEnv()
    const engine = new RecordingRunEngine()
    const host: EnvHost<TestEnv> & CoreHost = {
      config: e => kit.config(e),
      platform: e => platformWith(e, engine),
      database: kit.database,
      units: kit.units,
      contracts: kit.contracts,
    }
    class Workflow extends createAgentRunWorkflow(host) {}
    // Every invocation is a fresh `run()` of the class, handed Workflows' step over the journal.
    engine.serve<AgentRunParams>(
      (params, step, instanceId) =>
        new Workflow(createExecutionContext(), env).run(
          {
            payload: params,
            timestamp: new Date(),
            instanceId,
            workflowName: 'rocketflare-agent-run',
          },
          step as never
        ),
      invocation => workflowStepOf(invocation) as unknown as Step
    )
    const { run, user, tenant } = await startRun(env, engine)
    await engine.settled(run.id)
    expect((await getRun(db, tenant.id, run.id))?.status).toBe('awaiting_input')

    await answer(engine, tenant.id, run.id, user.id)
    await engine.settled(run.id)
    expect(engine.invocations(run.id)).toBe(2)
    expect(engine.stepsRun(run.id)).toEqual([
      'claim',
      'execute#0',
      'resume#0',
      'execute#1',
      'finish',
    ])
    expect((await (await engine.get(run.id)).status()).status).toBe('complete')
    expect(await getRun(db, tenant.id, run.id)).toMatchObject({
      status: 'succeeded',
      attempt: 1,
      output: { answer: 'resolved' },
    })
  })
})
