/**
 * Replay: a `triage-research` run recorded through the real runtime, then replayed with the
 * current code — and with candidates that change one thing each — inside a read-only transaction.
 * The contract: a faithful replay matches and writes nothing; a reworded decision is `drift`; a new
 * one is a `decide` miss; a model call nothing recorded is a `chat` miss; a refused write is listed;
 * a live replay re-runs only `{ replay: 'rerun' }` effects and asks only what the record cannot answer.
 */

import {
  EXAMPLE_TRIAGE_RESEARCH_AGENT,
  type TriageResearchInput,
} from '@rocketflare/kit-examples/example-agents/shared'
import { triageResearchAgent } from '@rocketflare/kit-examples/example-agents/web/server/triage-research'
import { type AgentContext, type PluginAgent, recordUsage } from '@rocketflare/kit-sdk/ai'
import { type AllTables, allTables } from '@rocketflare/kit-sdk/db'
import { ingestDocument } from '@rocketflare/kit-sdk/knowledge'
import type { Logger } from '@rocketflare/kit-sdk/types'
import {
  continueRun,
  decideWithShapes,
  listReplayableRuns,
  liveReplayWarnings,
  readRun,
  replayRun,
  startRun,
} from '@rocketflare/kit-testkit/fixtures/agent-runs'
import {
  AiError,
  type DecisionAnswers,
  type DecisionRequest,
  FakeChatClient,
  type FakeScript,
  scriptChatClient,
  scriptDecisions,
} from '@rocketflare/kit-testkit/fixtures/ai'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { createTestEnv, type TestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { count, eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Decider = (request: DecisionRequest) => DecisionAnswers

const state: { client: FakeChatClient | null; decide: Decider | null; asks: number } = {
  client: null,
  decide: null,
  asks: 0,
}

scriptChatClient(() => state.client)

scriptDecisions(request => {
  state.asks += 1
  if (!state.decide) throw new AiError('auth', 'typesafe', 'no decider scripted')
  return state.decide(request)
})

const db = setupTestDatabase()
/** The kit's tables these assertions read, from the app's schema once the database is opened. */
const tables = new Proxy({} as AllTables, {
  get: (_, name) => allTables(db)[name as keyof AllTables],
})

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

function script(s: FakeScript) {
  const client = new FakeChatClient(s, 'anthropic_compatible')
  state.client = client
  return client
}

function answerAll(p: number): Decider {
  return req =>
    Object.fromEntries(
      Object.keys(req.questions).map(id => [
        id,
        { type: 'noul', noul: p, confidence: Math.abs(2 * p - 1) },
      ])
    ) as DecisionAnswers
}

const QUESTION = 'How long does an access request take?'

async function recordedRun(env: TestEnv) {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  // Indexed as a unit's ingest is (`ingestDocument`): what `search_knowledge` finds.
  const { documentId } = await ingestDocument(
    {
      db,
      config: testHost.config(env),
      platform: testPlatform(env),
      units: testHost.units,
      contracts: testHost.contracts,
      actor: { kind: 'public' },
    },
    {
      tenantId: tenant.id,
      userId: user.id,
      title: 'Onboarding handbook',
      text: 'Access requests are reviewed by a global admin within two working days.',
      source: 'test',
    }
  )
  const document = { id: documentId }
  state.decide = answerAll(0.95)
  script([
    {
      toolUses: [
        {
          name: 'submit_answer',
          input: { answer: 'Two working days.', documentIds: [document.id] },
        },
      ],
    },
  ])
  const { ref: params } = await startRun(env, db, {
    tenantId: tenant.id,
    agentKey: EXAMPLE_TRIAGE_RESEARCH_AGENT,
    input: { question: QUESTION },
    userId: user.id,
  })
  const outcome = await continueRun(env, db, params, {
    logger: fakeLogger(),
  })
  expect(outcome.status).toBe('succeeded')
  const row = (await readRun(db, tenant.id, params.runId)).run
  if (!row) throw new Error('run vanished')
  // From here on, any model or engine call is the replay's.
  state.asks = 0
  state.client = new FakeChatClient([], 'anthropic_compatible')
  return { row, tenantId: tenant.id, documentId: document.id }
}

/** `triage-research` with its `ctx.decide` rewritten by `rewrite` — one changed thing per test. */
function withDecide(
  rewrite: (key: string, request: DecisionRequest) => [string, DecisionRequest]
): PluginAgent {
  return {
    meta: triageResearchAgent.meta,
    run: (ctx: AgentContext<TriageResearchInput>) =>
      triageResearchAgent.run({
        ...ctx,
        decide: decideWithShapes((key, request) => ctx.decide(...rewrite(key, request))),
      }),
  }
}

async function rowCounts(runId: string, tenantId: string) {
  const runTables = [
    tables.agentRunDecisions,
    tables.agentRunEffects,
    tables.agentRunEvents,
    tables.agentRunArtifacts,
  ] as const
  const counts = await Promise.all(
    runTables.map(
      async t => (await db.select({ n: count() }).from(t).where(eq(t.runId, runId)))[0]?.n
    )
  )
  const [usage] = await db
    .select({ n: count() })
    .from(tables.aiUsage)
    .where(eq(tables.aiUsage.tenantId, tenantId))
  return [...counts, usage?.n]
}

beforeEach(() => {
  state.client = new FakeChatClient([], 'anthropic_compatible')
  state.decide = null
  state.asks = 0
})

describe('replay', () => {
  it('strict: the current code over its own record matches and writes nothing', async () => {
    const env = createTestEnv()
    const { row, tenantId } = await recordedRun(env)
    const before = await rowCounts(row.id, row.tenantId)

    const [listed] = await listReplayableRuns(db, {
      tenantId,
      agentKey: EXAMPLE_TRIAGE_RESEARCH_AGENT,
    })
    expect(listed?.id).toBe(row.id)
    const result = await replayRun(db, testHost.config(env), env, row, triageResearchAgent, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      logger: fakeLogger(),
    })

    expect(result).toMatchObject({
      replayStatus: 'succeeded',
      verdict: 'match',
      outputDiff: [],
      misses: [],
      writes: [],
      artifacts: ['triage:screen'],
    })
    expect(result.decisions.map(d => [d.key, d.status])).toEqual([
      ['relevant', 'served'],
      ['answerable', 'served'],
    ])
    expect(state.asks).toBe(0)
    expect(await rowCounts(row.id, row.tenantId)).toEqual(before)
  })

  it('a reworded decision is served from the record and reported as drift', async () => {
    const env = createTestEnv()
    const { row } = await recordedRun(env)
    const reworded = withDecide((key, request) => {
      if (key !== 'answerable') return [key, request]
      const q = request.questions.answerable
      if (!q) throw new Error('no answerable question')
      return [key, { ...request, questions: { answerable: { ...q, instructions: 'Reworded.' } } }]
    })
    const result = await replayRun(db, testHost.config(env), env, row, reworded, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      logger: fakeLogger(),
    })
    expect(result.replayStatus).toBe('succeeded')
    expect(result.verdict).toBe('differs')
    expect(result.decisions.find(d => d.key === 'answerable')?.status).toBe('drift')
    expect(state.asks).toBe(0)
  })

  it('the same questions about a different state are served but reported stale', async () => {
    const env = createTestEnv()
    const { row } = await recordedRun(env)
    // What upstream code hands the decision changed (a stricter screen keeps other passages).
    const narrowed = withDecide((key, request) => [
      key,
      key === 'answerable'
        ? { ...request, state: { ...(request.state as object), passages: [] } }
        : request,
    ])
    const result = await replayRun(db, testHost.config(env), env, row, narrowed, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      logger: fakeLogger(),
    })
    expect(result.replayStatus).toBe('succeeded')
    expect(result.decisions.find(d => d.key === 'answerable')?.status).toBe('stale')
    expect(result.verdict).toBe('differs')
  })

  it('a decision nothing recorded is a decide miss in strict mode', async () => {
    const env = createTestEnv()
    const { row } = await recordedRun(env)
    const renamed = withDecide((key, request) => [key === 'answerable' ? 'enough' : key, request])
    const result = await replayRun(db, testHost.config(env), env, row, renamed, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      logger: fakeLogger(),
    })
    expect(result).toMatchObject({
      replayStatus: 'miss',
      verdict: 'incomplete',
      misses: [{ kind: 'decide', key: 'enough' }],
    })
    // The recorded key the new code never asked.
    expect(result.decisions.find(d => d.key === 'answerable')?.status).toBe('unused')
  })

  it('a model call nothing recorded is a chat miss in strict mode', async () => {
    const env = createTestEnv()
    const { row } = await recordedRun(env)
    // Unsure now: the replayed code escalates to research-topic, whose loop is a model call.
    const unsure: PluginAgent = {
      meta: triageResearchAgent.meta,
      run: (ctx: AgentContext<TriageResearchInput>) =>
        triageResearchAgent.run({
          ...ctx,
          decide: decideWithShapes(async (key, request) => {
            const decision = await ctx.decide(key, request)
            if (key !== 'answerable') return decision
            return {
              ...decision,
              answers: { answerable: { type: 'noul', noul: 0.55, confidence: 0.1 } },
            }
          }),
        }),
    }
    const result = await replayRun(db, testHost.config(env), env, row, unsure, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      logger: fakeLogger(),
    })
    expect(result.replayStatus).toBe('miss')
    // The miss names the loop turn nothing recorded — research-topic's first.
    expect(result.misses).toContainEqual({ kind: 'chat', key: 'tool-loop turn 1' })
  })

  it('a write the agent makes is refused and listed; uncaught, it fails the replay', async () => {
    const env = createTestEnv()
    const { row } = await recordedRun(env)
    const writer: PluginAgent = {
      meta: triageResearchAgent.meta,
      run: async (ctx: AgentContext<TriageResearchInput>) => {
        await recordUsage(ctx.db, {
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          feature: `agent:${EXAMPLE_TRIAGE_RESEARCH_AGENT}`,
          provider: 'anthropic_compatible',
          model: 'fake-model',
          usage: { inputTokens: 1, outputTokens: 1 },
        })
        return triageResearchAgent.run(ctx)
      },
    }
    const before = await rowCounts(row.id, row.tenantId)
    const result = await replayRun(db, testHost.config(env), env, row, writer, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      logger: fakeLogger(),
    })
    expect(result.replayStatus).toBe('failed')
    expect(result.writes).toEqual(['insert ai_usage'])
    expect(await rowCounts(row.id, row.tenantId)).toEqual(before)
  })

  it('a raw SQL write reaches Postgres and is refused by the read-only transaction', async () => {
    const env = createTestEnv()
    const { row } = await recordedRun(env)
    const raw: PluginAgent = {
      meta: triageResearchAgent.meta,
      run: async (ctx: AgentContext<TriageResearchInput>) => {
        await ctx.db.execute(sql`DELETE FROM agent_run_effects WHERE run_id = ${ctx.runId}`)
        return triageResearchAgent.run(ctx)
      },
    }
    const before = await rowCounts(row.id, row.tenantId)
    const result = await replayRun(db, testHost.config(env), env, row, raw, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      logger: fakeLogger(),
    })
    expect(result.replayStatus).toBe('failed')
    expect(result.error).toContain('a write the replay refused')
    expect(await rowCounts(row.id, row.tenantId)).toEqual(before)
  })

  it('live: re-runs the rerun effect and asks only what the record cannot answer', async () => {
    const env = createTestEnv()
    const { row, documentId } = await recordedRun(env)
    const client = script([
      {
        toolUses: [
          {
            name: 'submit_answer',
            input: { answer: 'Two days, reviewed by a global admin.', documentIds: [documentId] },
          },
        ],
        usage: { inputTokens: 100, outputTokens: 10 },
      },
    ])
    const result = await replayRun(db, testHost.config(env), env, row, triageResearchAgent, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      mode: 'live',
      logger: fakeLogger(),
    })
    expect(result.replayStatus).toBe('succeeded')
    expect(result.reran).toEqual(['triage:answer'])
    expect(client.calls).toHaveLength(1)
    // Both decisions had the same questions: served, never asked.
    expect(state.asks).toBe(0)
    expect(result.outputDiff).toEqual([
      {
        path: '$.answer',
        recorded: 'Two working days.',
        replayed: 'Two days, reviewed by a global admin.',
      },
    ])
    expect(result.verdict).toBe('differs')
    expect(result.liveUsage?.inputTokens).toBe(100)
    // No write was even attempted: the ledger is the runtime's meter, which a replay has not.
    expect(result.writes).toEqual([])
  })
})

describe('liveReplayWarnings', () => {
  it('warns when knowledge search would be unavailable or embed with another model', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'member')
    const warn = (env: TestEnv, workerHasAi: boolean) =>
      liveReplayWarnings(db, testHost.config(env), testPlatform(env), tenant.id, { workerHasAi })

    // The Worker's own tier (the AI binding) is reachable: nothing to say.
    expect(await warn(createTestEnv(), true)).toEqual([])
    // No binding and no key: every search answers knowledge_search_unavailable.
    const none = await warn(createTestEnv({ AI: undefined, EMBEDDINGS_API_KEY: undefined }), true)
    expect(none).toHaveLength(1)
    expect(none[0]).toContain('no embeddings provider is reachable')
    // The key, where the Worker would use Workers AI: two models' vectors.
    const keyOnly = createTestEnv({ AI: undefined, EMBEDDINGS_API_KEY: 'sk-test' })
    expect((await warn(keyOnly, true))[0]).toContain('two models')
    // …but the key IS the Worker's tier when it has no [ai] block.
    expect(await warn(keyOnly, false)).toEqual([])
  })
})
