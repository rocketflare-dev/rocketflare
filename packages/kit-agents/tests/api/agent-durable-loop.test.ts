// @vitest-fixture-agents
/**
 * The durable loop through the real runtime and database (`executeRun`, `agent_run_turns`):
 *   - a retry after a crash part-way through a turn is billed only for the turns it still owes,
 *     and re-runs no tool that had finished; the settled run keeps its journal while its
 *     checkpoint is cleared, and a STRICT replay answers it from the journal with no model call;
 *   - a tool loop inside a `ctx.map` item — which has no checkpoint — resumes from its own scoped
 *     journal;
 *   - key safety: `ctx.once` twice under one key in one attempt fails the run with
 *     `agent_effect_key_conflict`; `{ inputs }` makes one record per input, served on a retry;
 *   - the nightly prune drops the journals of runs settled past the retention, nothing else;
 *   - cancel reaches the model call IN FLIGHT: a request settles the run `cancelled` while the
 *     call is still hanging, without waiting for it — and never as a retryable failure.
 */

import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { agentRunEffects, agentRuns, agentRunTurns, aiUsage } from '@kit-app/db/schema'
import { AiError } from '@rocketflare/kit-ai/models/internal/errors'
import { overrideResolveChatForTests } from '@rocketflare/kit-ai/models/internal/resolve'
import type { ChatClient } from '@rocketflare/kit-ai/models/types'
import { runToolLoop, type Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import {
  createTestEnv,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient, type FakeScript } from '@rocketflare/kit-testkit/fixtures/ai'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { AgentContext, AnyAgentDefinition } from '../../src/definition'
import {
  AgentCancelledError,
  enqueueRun,
  getRun,
  listEvents,
  requestCancel,
} from '../../src/runs/internal/runs'
import { runPruneAgentTurns } from '../../src/runs/sweeps'
import { abortableChatClient, watchCancel } from '../../src/runtime/cancel'
import { replayRun } from '../../src/runtime/internal/replay'
import { claimStep, executeRun } from '../../src/runtime/internal/runtime'

const state: { client: ChatClient | null } = { client: null }

overrideResolveChatForTests(async () => ({
  client: state.client as ChatClient,
  provider: 'anthropic' as const,
  model: 'claude-sonnet-4-5',
  source: 'tenant' as const,
  billedToPlatform: false,
  maxOutputTokens: 2048,
}))

const db = setupTestDatabase()

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

const originalAgent = AGENTS[FIXTURE_AGENT]

function installAgent(run: (ctx: AgentContext) => Promise<unknown>): AnyAgentDefinition {
  const agent = {
    meta: { ...originalAgent.meta, inputSchema: z.any(), outputSchema: z.any() },
    run,
  } as AnyAgentDefinition
  AGENTS[FIXTURE_AGENT] = agent
  return agent
}

function script(turns: FakeScript) {
  const client = new FakeChatClient(turns, 'anthropic')
  state.client = client
  return client
}

async function enqueueAndClaim(env: TestEnv) {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId: tenant.id,
    agentKey: FIXTURE_AGENT,
    input: {},
    userId: user.id,
  })
  const params = { runId: run.id, tenantId: tenant.id }
  expect(await claimStep(db, testPlatform(env), fakeLogger(), params, { roles: kitRoles })).toBe(
    true
  )
  return params
}

/** A retried `execute` step: claimed again through the row, then run. */
async function attempt(env: TestEnv, params: { runId: string; tenantId: string }) {
  return executeRun(db, loadConfig(env), env, fakeLogger(), params, {
    units: testHost.units,
    contracts: testHost.contracts,
    platform: testPlatform(env),
    agents: agentDirectory,
  })
}

const answerTool: Tool<{ answer: string }> = {
  name: 'answer',
  egress: false,
  description: 'terminal',
  schema: z.object({ answer: z.string() }),
}

function counted(name: string) {
  const calls: string[] = []
  const tool: Tool<{ q: string }> = {
    name,
    egress: false,
    description: 'read',
    schema: z.object({ q: z.string() }),
    handler: async input => {
      calls.push(input.q)
      return `${name}: ${input.q}`
    },
  }
  return { tool, calls }
}

const usageRows = async (runId: string) =>
  db.select().from(aiUsage).where(eq(aiUsage.agentRunId, runId))

beforeEach(() => {
  // An agent that never calls the model still gets a client resolved for it.
  script([{ text: 'unused' }])
})

afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalAgent
})

describe('the durable tool loop', () => {
  it('a mid-turn crash costs no second model call and re-runs no finished tool; replay is strict', async () => {
    const env = createTestEnv()
    const a = counted('a')
    const b = counted('b')
    let crash = true
    installAgent(async ctx => {
      const loop = await runToolLoop(ctx.chat.client, {
        model: ctx.chat.model,
        system: 'research',
        messages: [{ role: 'user', content: 'go' }],
        tools: [a.tool, b.tool, answerTool as Tool],
        policy: { maxConcurrentToolCalls: 1 },
        resume: (await ctx.checkpoint.load()) ?? undefined,
        onCheckpoint: ctx.checkpoint.save,
        journal: ctx.journal,
        admission: ctx.admission,
        onEvent: async event => {
          // The isolate dies between b's result settling and the turn finishing.
          if (event.kind === 'tool_result' && event.name === 'b' && crash) {
            crash = false
            throw new AiError('unavailable', 'anthropic', 'connection reset')
          }
          await ctx.emit({ type: 'text', data: { text: event.kind } })
        },
      })
      return loop.terminalInput
    })
    const client = script([
      {
        toolUses: [
          { id: 'call-a', name: 'a', input: { q: '1' } },
          { id: 'call-b', name: 'b', input: { q: '2' } },
        ],
      },
      { toolUses: [{ id: 'call-z', name: 'answer', input: { answer: 'done' } }] },
    ])
    const params = await enqueueAndClaim(env)

    await expect(attempt(env, params)).rejects.toThrow(/connection reset/)
    expect(client.calls).toHaveLength(1)
    expect(await claimStep(db, testPlatform(env), fakeLogger(), params, { roles: kitRoles })).toBe(
      true
    )
    const outcome = await attempt(env, params)

    expect(outcome.status).toBe('succeeded')
    expect((await getRun(db, params.tenantId, params.runId))?.output).toEqual({ answer: 'done' })
    expect(a.calls).toEqual(['1'])
    expect(b.calls).toEqual(['2'])
    // Two model calls in all — turn 1 once, turn 2 once — and one usage row each.
    expect(client.calls).toHaveLength(2)
    expect(await usageRows(params.runId)).toHaveLength(2)

    // Settling clears the checkpoint and keeps the journal: two model turns, two tool results.
    const row = await getRun(db, params.tenantId, params.runId)
    expect(row?.checkpoint).toBeNull()
    const turns = await db.select().from(agentRunTurns).where(eq(agentRunTurns.runId, params.runId))
    expect(turns.filter(t => t.role === 'model').map(t => t.turn)).toEqual(
      expect.arrayContaining([1, 2])
    )
    expect(
      turns
        .filter(t => t.role === 'tool')
        .map(t => [t.toolCallId, t.status])
        .sort()
    ).toEqual([
      ['call-a', 'settled'],
      ['call-b', 'settled'],
    ])

    // A strict replay of the settled run: answered from the journal, no model call at all.
    const replayClient = script([])
    if (!row) throw new Error('run vanished')
    const replay = await replayRun(db, loadConfig(env), env, row, AGENTS[FIXTURE_AGENT], {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      logger: fakeLogger(),
    })
    expect(replay).toMatchObject({ verdict: 'match', replayStatus: 'succeeded', misses: [] })
    expect(replay.turns).toEqual([
      { loop: 'tool-loop', turn: 1, status: 'served' },
      { loop: 'tool-loop', turn: 2, status: 'served' },
    ])
    expect(replayClient.calls).toHaveLength(0)

    // Today's code sends a different seed: strict still answers from the journal, and says so.
    const reworded = installAgent(async ctx => {
      const loop = await runToolLoop(ctx.chat.client, {
        model: ctx.chat.model,
        system: 'research',
        messages: [{ role: 'user', content: 'go, and be thorough' }],
        tools: [a.tool, b.tool, answerTool as Tool],
        journal: ctx.journal,
        admission: ctx.admission,
      })
      return loop.terminalInput
    })
    const drift = await replayRun(db, loadConfig(env), env, row, reworded, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      logger: fakeLogger(),
    })
    expect(drift.verdict).toBe('differs')
    expect(drift.turns.map(t => t.status)).toEqual(['drift', 'drift'])
    expect(replayClient.calls).toHaveLength(0)
  })

  it('a tool loop inside a ctx.map item resumes from its own scoped journal', async () => {
    const env = createTestEnv()
    const search = counted('search')
    let crash = true
    installAgent(async ctx =>
      ctx.map(
        'items',
        ['only'],
        async (_item, scope) => {
          const loop = await runToolLoop(scope.chat.client, {
            model: scope.chat.model,
            system: 'item',
            messages: [{ role: 'user', content: 'go' }],
            tools: [search.tool, answerTool as Tool],
            journal: scope.journal,
            admission: scope.admission,
            onStep: async step => {
              if (step.turn === 2 && crash) {
                crash = false
                throw new AiError('unavailable', 'anthropic', 'overloaded')
              }
            },
          })
          return loop.terminalInput
        },
        { concurrency: 1 }
      )
    )
    const client = script([
      { toolUses: [{ id: 's-1', name: 'search', input: { q: 'x' } }] },
      { toolUses: [{ id: 'z-1', name: 'answer', input: { answer: 'ok' } }] },
    ])
    const params = await enqueueAndClaim(env)
    await expect(attempt(env, params)).rejects.toThrow(/overloaded/)
    expect(await claimStep(db, testPlatform(env), fakeLogger(), params, { roles: kitRoles })).toBe(
      true
    )
    expect((await attempt(env, params)).status).toBe('succeeded')

    // Both turns were recorded by attempt 1 (turn 2 before `onStep` threw); attempt 2 was served
    // both — the item restarted from its seed with no checkpoint, and paid for nothing.
    expect(client.calls).toHaveLength(2)
    expect(search.calls).toEqual(['x'])
    const loops = await db
      .selectDistinct({ loopKey: agentRunTurns.loopKey })
      .from(agentRunTurns)
      .where(eq(agentRunTurns.runId, params.runId))
    expect(loops).toEqual([{ loopKey: 'items[0]/tool-loop' }])
  })
})

describe('ctx.once key safety', () => {
  it('the same key twice in one attempt fails the run with agent_effect_key_conflict', async () => {
    const env = createTestEnv()
    installAgent(async ctx => {
      const out = []
      for (const q of ['alpha', 'beta']) out.push(await ctx.once('search', async () => q))
      return out
    })
    const params = await enqueueAndClaim(env)
    const outcome = await attempt(env, params)
    expect(outcome.status).toBe('failed')
    expect(outcome.errorCode).toBe('agent_effect_key_conflict')
    expect((await getRun(db, params.tenantId, params.runId))?.error).toMatch(
      /ctx\.once\("search"\) was called twice/
    )
    const events = await listEvents(db, params.tenantId, params.runId)
    expect(events.find(e => e.type === 'error')?.data).toMatchObject({
      code: ERROR_CODES.agentEffectKeyConflict,
      details: { primitive: 'once', key: 'search' },
    })
  })

  it('{ inputs } gives every call its own record, and a retry is served them', async () => {
    const env = createTestEnv()
    const ran: string[] = []
    let crash = true
    installAgent(async ctx => {
      const out = []
      for (const q of ['alpha', 'beta']) {
        out.push(
          await ctx.once(
            'search',
            async () => {
              ran.push(q)
              return q.toUpperCase()
            },
            { inputs: { q } }
          )
        )
      }
      if (crash) {
        crash = false
        throw new AiError('rate_limit', 'anthropic', 'slow down')
      }
      return out
    })
    const params = await enqueueAndClaim(env)
    await expect(attempt(env, params)).rejects.toThrow(/slow down/)
    expect(await claimStep(db, testPlatform(env), fakeLogger(), params, { roles: kitRoles })).toBe(
      true
    )
    expect((await attempt(env, params)).status).toBe('succeeded')

    expect((await getRun(db, params.tenantId, params.runId))?.output).toEqual(['ALPHA', 'BETA'])
    expect(ran).toEqual(['alpha', 'beta'])
    const keys = (
      await db
        .select({ key: agentRunEffects.key })
        .from(agentRunEffects)
        .where(eq(agentRunEffects.runId, params.runId))
    ).map(r => r.key)
    expect(keys).toHaveLength(2)
    for (const key of keys) expect(key).toMatch(/^search#[0-9a-f]{12}$/)
  })
})

describe('runPruneAgentTurns', () => {
  it('drops journals of runs settled past the cutoff, and keeps active and recent ones', async () => {
    const env = createTestEnv()
    installAgent(async ctx => {
      const loop = await runToolLoop(ctx.chat.client, {
        model: ctx.chat.model,
        system: 's',
        messages: [{ role: 'user', content: 'go' }],
        tools: [answerTool as Tool],
        journal: ctx.journal,
        admission: ctx.admission,
      })
      return loop.terminalInput
    })
    const finished = async () => {
      script([{ toolUses: [{ id: crypto.randomUUID(), name: 'answer', input: { answer: 'x' } }] }])
      const params = await enqueueAndClaim(env)
      expect((await attempt(env, params)).status).toBe('succeeded')
      return params.runId
    }
    const old = await finished()
    const recent = await finished()
    // An ACTIVE run whose journal rows are old: a parked run resumes from them.
    const parkedRun = await finished()
    await db
      .update(agentRuns)
      .set({ status: 'awaiting_input', finishedAt: null })
      .where(eq(agentRuns.id, parkedRun))

    const now = new Date()
    const longAgo = new Date(now.getTime() - 40 * 24 * 60 * 60 * 1000)
    await db.update(agentRuns).set({ finishedAt: longAgo }).where(eq(agentRuns.id, old))
    for (const runId of [old, parkedRun]) {
      await db
        .update(agentRunTurns)
        .set({ updatedAt: longAgo })
        .where(eq(agentRunTurns.runId, runId))
    }

    // The prune is cross-tenant, and another file's prune may take `old`'s rows first: its total
    // is shared, so only our own rows are asserted.
    await runPruneAgentTurns(db, 30, now)
    const left = async (runId: string) =>
      (
        await db
          .select({ id: agentRunTurns.id })
          .from(agentRunTurns)
          .where(and(eq(agentRunTurns.runId, runId)))
      ).length
    expect(await left(old)).toBe(0)
    expect(await left(recent)).toBe(1)
    expect(await left(parkedRun)).toBe(1)
    // The run itself is kept: only its transcript ages out.
    expect(await db.select().from(agentRuns).where(eq(agentRuns.id, old))).toHaveLength(1)
  })
})

describe('cancel reaches the call in flight', () => {
  it('a cancel requested mid-call settles the run cancelled without waiting for the call', async () => {
    const env = createTestEnv()
    let sawSignal: AbortSignal | undefined
    // Resolved when the call starts: the test waits for the call itself, not for a time budget.
    let started: () => void = () => {}
    const callStarted = new Promise<void>(resolve => {
      started = resolve
    })
    // A provider that never answers and ignores its signal — Workers AI's `env.AI.run`.
    state.client = {
      provider: 'anthropic',
      complete: params => {
        sawSignal = params.signal
        started()
        return new Promise(() => {})
      },
      // biome-ignore lint/correctness/useYield: never reached — this test only calls complete.
      async *stream() {
        throw new Error('unused')
      },
    }
    installAgent(async ctx => {
      await ctx.chat.client.complete({ model: ctx.chat.model, maxTokens: 64, messages: [] })
      return 'never'
    })
    const params = await enqueueAndClaim(env)
    const running = executeRun(db, loadConfig(env), env, fakeLogger(), params, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      agents: agentDirectory,
      cancelPollMs: 20,
    })
    await callStarted
    await requestCancel(db, params.tenantId, params.runId, undefined, null, null, kitRoles)

    const outcome = await running
    expect(outcome.status).toBe('cancelled')
    expect(sawSignal?.aborted).toBe(true)
    expect((await getRun(db, params.tenantId, params.runId))?.status).toBe('cancelled')
    const events = await listEvents(db, params.tenantId, params.runId)
    expect(events.filter(e => e.type === 'error')).toEqual([])
  })

  it('abortableChatClient rejects at once on abort; watchCancel aborts when asked, once', async () => {
    const controller = new AbortController()
    const hanging = abortableChatClient(
      {
        provider: 'anthropic',
        complete: () => new Promise(() => {}),
        stream: async function* () {},
      },
      controller.signal
    )
    const call = hanging.complete({ model: 'm', maxTokens: 1, messages: [] })
    controller.abort()
    await expect(call).rejects.toBeInstanceOf(AgentCancelledError)
    await expect(
      hanging.complete({ model: 'm', maxTokens: 1, messages: [] })
    ).rejects.toBeInstanceOf(AgentCancelledError)

    let asks = 0
    const watch = watchCancel(async () => ++asks >= 2, { intervalMs: 5 })
    // The abort event itself, not a time budget.
    await new Promise<void>(resolve => {
      if (watch.signal.aborted) resolve()
      else watch.signal.addEventListener('abort', () => resolve(), { once: true })
    })
    expect(watch.signal.aborted).toBe(true)
    const seen = asks
    await new Promise(resolve => setTimeout(resolve, 25))
    expect(asks).toBe(seen)
    watch.stop()
  })
})
