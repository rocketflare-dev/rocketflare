/**
 * `research-topic` — the agentic agent, driven through the real runtime against Postgres
 * with a `FakeChatClient` scripting the turns and a really-ingested document behind
 * `search_knowledge`: the loop searches, then calls the terminal `submit_answer`; the run succeeds
 * with the answer, the citation resolved to the real document, one `ai_usage` row per turn carrying
 * the run id (the runtime's meter, not the agent, writes them)
 * and the tool events persisted. Also the two decisions in the agent's header: a citation naming a
 * document search never returned is DROPPED, and a loop that ends in prose is salvaged by one
 * forced `submit_answer` call instead of failing.
 *
 * Plus the resume contract: a retryable failure mid-loop leaves a checkpoint on `agent_runs`, and
 * the next `execute` attempt continues that conversation instead of replaying (and re-billing) it —
 * including the documents the first attempt's searches found, which are folded back out of the
 * stored transcript so their citations are not dropped as hallucinations.
 *
 * And the two human-in-the-loop shapes this agent exists to demonstrate: `ask_human`
 * raising a `choice` interrupt from INSIDE a tool handler, and `index_finding` gated by
 * `Tool.requiresApproval` — where the point of the second is that the gate raises before the
 * handler ever runs, so a parked run has written nothing.
 */

import {
  EXAMPLE_RESEARCH_TOPIC_AGENT,
  researchTopicOutputSchema,
} from '@rocketflare/kit-examples/example-agents/shared'
import { type AllTables, allTables } from '@rocketflare/kit-sdk/db'
import { ingestDocument } from '@rocketflare/kit-sdk/knowledge'
import type { Logger } from '@rocketflare/kit-sdk/types'
import {
  answerRun,
  continueRun,
  readRun,
  startRun,
} from '@rocketflare/kit-testkit/fixtures/agent-runs'
import {
  AiError,
  FakeChatClient,
  type FakeScript,
  scriptChatClient,
} from '@rocketflare/kit-testkit/fixtures/ai'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { createTestEnv, type TestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { and, eq, isNotNull } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state: { client: FakeChatClient | null } = { client: null }

scriptChatClient(() => state.client)

const db = setupTestDatabase()
/** The kit's tables these assertions read, from the app's schema once the database is opened. */
const tables = new Proxy({} as AllTables, {
  get: (_, name) => allTables(db)[name as keyof AllTables],
})

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

/** A tenant with one indexed document — what `search_knowledge` will find. */
async function tenantWithDocument(env: TestEnv) {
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
  return { user, tenant, document }
}

/** Enqueue and run the agent through claim → execute (the workflow steps' bodies). */
async function runResearch(env: TestEnv, tenantId: string, userId: string, topic: string) {
  const logger = fakeLogger()
  const { ref: params } = await startRun(env, db, {
    tenantId,
    agentKey: EXAMPLE_RESEARCH_TOPIC_AGENT,
    input: { topic },
    userId,
    logger,
  })
  const outcome = await continueRun(env, db, params, { logger })
  return { outcome, runId: params.runId }
}

function script(s: FakeScript) {
  const client = new FakeChatClient(s, 'anthropic_compatible')
  state.client = client
  return client
}

/** Answer the run's one pending ask and re-enter `execute` — what the route + workflow do. */
async function answerAndReExecute(
  env: TestEnv,
  tenantId: string,
  runId: string,
  userId: string,
  payload: unknown,
  status: 'resolved' | 'cancelled' = 'resolved'
) {
  const [pending] = await answerRun(db, { tenantId, runId, userId, payload, status })
  return {
    pending,
    outcome: await continueRun(env, db, { runId, tenantId }, { logger: fakeLogger() }),
  }
}

beforeEach(() => {
  state.client = null
})

describe('research-topic agent', () => {
  it('searches the knowledge base, then answers through the terminal tool with a verified citation', async () => {
    const env = createTestEnv()
    const { tenant, user, document } = await tenantWithDocument(env)
    const client = script([
      {
        toolUses: [{ name: 'search_knowledge', input: { query: 'access requests' } }],
        usage: { inputTokens: 40, outputTokens: 10 },
      },
      {
        toolUses: [
          {
            name: 'submit_answer',
            input: {
              answer: 'A global admin reviews them within two working days.',
              citations: [{ documentId: document.id, title: 'whatever the model called it' }],
            },
          },
        ],
        usage: { inputTokens: 60, outputTokens: 20 },
      },
    ])

    const { outcome, runId } = await runResearch(
      env,
      tenant.id,
      user.id,
      'Who reviews access requests?'
    )

    expect(outcome.status).toBe('succeeded')
    const row = (await readRun(db, tenant.id, runId)).run
    const output = researchTopicOutputSchema.parse(row?.output)
    expect(output.answer).toContain('two working days')
    // The title comes from the search hit, never from the model.
    expect(output.citations).toEqual([{ documentId: document.id, title: 'Onboarding handbook' }])
    expect(output.turns).toBe(2)

    // The search really ran: the model was given the built-in tools and got hits back. An
    // installed plugin's tools arrive on `ctx.tools` too, and the app may give the agent more of
    // its own, so the assertion is "these all present" rather than equality or position.
    const offered = client.calls[0]?.tools?.map(t => t.name) ?? []
    for (const tool of [
      'search_knowledge',
      'get_document',
      'list_documents',
      'ask_human',
      'index_finding',
      'submit_answer',
    ])
      expect(offered, tool).toContain(tool)
    const events = (await readRun(db, tenant.id, runId)).events
    const toolRows = events.filter(e => e.type === 'tool.start' || e.type === 'tool.end')
    const toolNames = toolRows
      .filter(e => (e.data as { kind?: string }).kind !== 'model')
      .map(e => (e.data as { name: string }).name)
    // One start + one end for the real tool; the TERMINAL tool emits nothing (its call is the
    // answer, which the output panel renders — emitting it showed the answer three times over).
    expect(toolNames).toEqual(['search_knowledge', 'search_knowledge'])
    // …and each of the two model turns is a recorded model call around them, paired by its id.
    const modelRows = toolRows
      .filter(e => (e.data as { kind?: string }).kind === 'model')
      .map(e => [e.type, (e.data as { toolCallId: string }).toolCallId])
    const first = modelRows[0]?.[1]
    expect(first).toMatch(/^model:0\.[0-9a-f]{8}:1$/)
    const second = first?.replace(/:1$/, ':2')
    expect(modelRows).toEqual([
      ['tool.start', first],
      ['tool.end', first],
      ['tool.start', second],
      ['tool.end', second],
    ])
    expect(events.some(e => e.type === 'text')).toBe(false)

    // One row per turn, each billed to the run under the agent's feature key.
    // The run's own rows: the knowledge base meters its embeddings separately (`knowledge.*`).
    const usage = await db.query.aiUsage.findMany({
      where: and(eq(tables.aiUsage.tenantId, tenant.id), isNotNull(tables.aiUsage.agentRunId)),
    })
    expect(usage).toHaveLength(2)
    expect(
      usage.every(
        u => u.feature === `agent:${EXAMPLE_RESEARCH_TOPIC_AGENT}` && u.agentRunId === runId
      )
    ).toBe(true)
    expect(usage.reduce((n, u) => n + u.inputTokens, 0)).toBe(100)
    expect(usage.reduce((n, u) => n + u.outputTokens, 0)).toBe(30)
  })

  it('drops a citation naming a document the search never returned', async () => {
    const env = createTestEnv()
    const { tenant, user } = await tenantWithDocument(env)
    script([
      {
        toolUses: [
          {
            name: 'submit_answer',
            input: {
              answer: 'Answered without looking anything up.',
              citations: [{ documentId: crypto.randomUUID(), title: 'Invented source' }],
            },
          },
        ],
      },
    ])

    const { outcome, runId } = await runResearch(env, tenant.id, user.id, 'Anything at all?')

    expect(outcome.status).toBe('succeeded')
    const output = researchTopicOutputSchema.parse(
      (await readRun(db, tenant.id, runId)).run?.output
    )
    expect(output.citations).toEqual([])
  })

  it('salvages a loop that ends in prose with one forced submit_answer call', async () => {
    const env = createTestEnv()
    const { tenant, user } = await tenantWithDocument(env)
    // Turn 1: prose, no tool call — `runToolLoop` returns `no_tool_call`. Turn 2 is the forced
    // recovery call `callStructuredTool` makes with `toolChoice: { type: 'tool' }`.
    const client = script([
      { text: 'Global admins review them within two working days.' },
      {
        toolUses: [
          {
            name: 'submit_answer',
            input: { answer: 'Global admins review them within two working days.', citations: [] },
          },
        ],
      },
    ])

    const { outcome, runId } = await runResearch(
      env,
      tenant.id,
      user.id,
      'Who reviews access requests?'
    )

    expect(outcome.status).toBe('succeeded')
    expect(client.calls[1]?.toolChoice).toEqual({ type: 'tool', name: 'submit_answer' })
    // Two ledger rows, one per call: the loop's turn and the recovery — each written by the meter
    // as it returned, so a recovery that FAILED would still leave the loop's tokens recorded.
    // The run's own rows: the knowledge base meters its embeddings separately (`knowledge.*`).
    const usage = await db.query.aiUsage.findMany({
      where: and(eq(tables.aiUsage.tenantId, tenant.id), isNotNull(tables.aiUsage.agentRunId)),
    })
    expect(usage).toHaveLength(2)
    expect(usage.every(u => u.feature === `agent:${EXAMPLE_RESEARCH_TOPIC_AGENT}`)).toBe(true)
    const output = researchTopicOutputSchema.parse(
      (await readRun(db, tenant.id, runId)).run?.output
    )
    expect(output.answer).toContain('two working days')
    expect(output.turns).toBe(2) // the loop's one turn plus the recovery call

    const steps = (await readRun(db, tenant.id, runId)).events
      .filter(e => e.type === 'step')
      .map(e => e.data as { key: string; status: string; detail?: string })
    expect(steps.some(s => s.key === 'answer' && s.detail?.includes('no_tool_call'))).toBe(true)
  })

  it('resumes a retried run from its checkpoint instead of replaying the conversation', async () => {
    const env = createTestEnv()
    const { tenant, user, document } = await tenantWithDocument(env)
    const logger = fakeLogger()

    // Attempt 1: one real search turn, then the provider falls over with a RETRYABLE fault, which
    // is the only way `executeRun` rethrows for a Workflow step retry.
    const first = script([
      {
        toolUses: [{ name: 'search_knowledge', input: { query: 'access requests' } }],
        usage: { inputTokens: 40, outputTokens: 10 },
      },
      { error: new AiError('unavailable', 'anthropic_compatible', 'provider overloaded') },
    ])
    const { run, ref: params } = await startRun(env, db, {
      tenantId: tenant.id,
      agentKey: EXAMPLE_RESEARCH_TOPIC_AGENT,
      input: { topic: 'Who reviews access requests?' },
      userId: user.id,
      logger: logger,
    })
    await expect(continueRun(env, db, params, { logger })).rejects.toThrow(/overloaded/)
    expect(first.calls).toHaveLength(2)

    // The row is still active and now carries the resume point for the one completed turn.
    const afterFailure = await db.query.agentRuns.findFirst({
      where: eq(tables.agentRuns.id, run.id),
    })
    expect(afterFailure?.status).toBe('running')
    const checkpoint = afterFailure?.checkpoint as { turns?: number; messages?: unknown[] } | null
    expect(checkpoint?.turns).toBe(1)
    expect(checkpoint?.messages).toHaveLength(3)

    // Attempt 2: the model answers straight away, citing the document the FIRST attempt found.
    const second = script([
      {
        toolUses: [
          {
            name: 'submit_answer',
            input: {
              answer: 'A global admin reviews them within two working days.',
              citations: [{ documentId: document.id, title: 'the model’s own wording' }],
            },
          },
        ],
        usage: { inputTokens: 60, outputTokens: 20 },
      },
    ])
    const outcome = await continueRun(env, db, params, { logger })
    expect(outcome.status).toBe('succeeded')

    // It did NOT replay turn 1: the very first request already carries the stored transcript.
    expect(second.calls[0]?.messages.slice(0, 3)).toEqual(checkpoint?.messages)
    const output = researchTopicOutputSchema.parse(
      (await readRun(db, tenant.id, run.id)).run?.output
    )
    // Turns carry forward, so `maxTurns` stays a budget for the RUN, not for each attempt.
    expect(output.turns).toBe(2)
    // The citation survives: `seen` was rebuilt from the resumed transcript's tool results, so a
    // document found before the retry is not mistaken for a hallucination.
    expect(output.citations).toEqual([{ documentId: document.id, title: 'Onboarding handbook' }])

    // One row per call that RETURNED, across both attempts: attempt 1's turn was ledgered
    // the moment it came back, the failed call cost nothing, and the resumed attempt's turn is the
    // second row — the carried-forward checkpoint usage is never written again.
    // The run's own rows: the knowledge base meters its embeddings separately (`knowledge.*`).
    const usage = await db.query.aiUsage.findMany({
      where: and(eq(tables.aiUsage.tenantId, tenant.id), isNotNull(tables.aiUsage.agentRunId)),
    })
    expect(
      usage.map(u => [u.inputTokens, u.outputTokens]).sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0))
    ).toEqual([
      [40, 10],
      [60, 20],
    ])
    expect(usage.every(u => u.agentRunId === run.id)).toBe(true)
    const effects = await db.query.agentRunEffects.findMany({
      where: eq(tables.agentRunEffects.runId, run.id),
    })
    expect(effects).toEqual([])

    // Settling drops the checkpoint: nothing will resume, and the transcript is not a record.
    const settled = await db.query.agentRuns.findFirst({ where: eq(tables.agentRuns.id, run.id) })
    expect(settled?.checkpoint).toBeNull()
  })

  it('starts fresh when the stored checkpoint cannot be parsed, rather than failing the run', async () => {
    const env = createTestEnv()
    const { tenant, user, document } = await tenantWithDocument(env)
    const logger = fakeLogger()
    const client = script([
      {
        toolUses: [
          {
            name: 'submit_answer',
            input: { answer: 'Fresh start.', citations: [{ documentId: document.id, title: 't' }] },
          },
        ],
      },
    ])
    const { run, ref: params } = await startRun(env, db, {
      tenantId: tenant.id,
      agentKey: EXAMPLE_RESEARCH_TOPIC_AGENT,
      input: { topic: 'Anything?' },
      userId: user.id,
      logger: logger,
    })
    // A shape an older build might have written, or a corrupted value.
    await db
      .update(tables.agentRuns)
      .set({ checkpoint: { nonsense: true } })
      .where(eq(tables.agentRuns.id, run.id))

    const outcome = await continueRun(env, db, params, { logger })
    expect(outcome.status).toBe('succeeded')
    // Fresh start = the seed only, not a resumed transcript.
    expect(client.calls[0]?.messages.slice(0, 1)).toEqual([
      { role: 'user', content: 'Research this: Anything?' },
    ])
    // A citation still needs a document the tools returned THIS attempt; none were called, so it
    // is dropped. The run is correct — just as expensive as before checkpoints existed.
    const output = researchTopicOutputSchema.parse(
      (await readRun(db, tenant.id, run.id)).run?.output
    )
    expect(output.citations).toEqual([])
  })

  it('ask_human raises a choice interrupt from inside its handler, and the re-entered handler finds the ANSWER', async () => {
    const env = createTestEnv()
    const { tenant, user } = await tenantWithDocument(env)
    const question = 'Do you mean the UK onboarding process or the US one?'
    const ask = {
      toolUses: [{ name: 'ask_human', input: { question, options: ['UK', 'US'] } }],
      usage: { inputTokens: 10, outputTokens: 4 },
    }
    // Turn 1 asks. The park loses the turn's checkpoint (a handler-raised interrupt throws before
    // the loop checkpoints), so the resumed attempt asks the model again and it asks again too —
    // which is exactly the case `(run_id, key)` exists for.
    const client = script([
      ask,
      ask,
      {
        toolUses: [
          {
            name: 'submit_answer',
            input: { answer: 'The US process.', citations: [] },
          },
        ],
        usage: { inputTokens: 12, outputTokens: 6 },
      },
    ])

    const { outcome, runId } = await runResearch(env, tenant.id, user.id, 'onboarding')
    expect(outcome.status).toBe('awaiting_input')
    const [parked] = (await readRun(db, tenant.id, runId)).interrupts.filter(
      a => a.status === 'pending'
    )
    expect(parked).toMatchObject({
      key: `ask-human:${question}`,
      kind: 'choice',
      status: 'pending',
    })
    const spec = parked?.spec as { options: { value: string }[] } | undefined
    expect(spec?.options.map(o => o.value)).toEqual(['UK', 'US'])
    expect((await readRun(db, tenant.id, runId)).run).toMatchObject({ status: 'awaiting_input' })

    const { outcome: resumed } = await answerAndReExecute(env, tenant.id, runId, user.id, {
      value: 'US',
    })
    expect(resumed.status).toBe('succeeded')
    // ONE row, not two: the second `ask_human` call landed on the same `(run_id, key)` and read the
    // answer instead of opening a second question (T2).
    expect((await readRun(db, tenant.id, runId)).interrupts).toHaveLength(1)
    // …and the model was told what the person said.
    const transcript = JSON.stringify(client.calls[2]?.messages ?? [])
    expect(transcript).toContain('The person answered: US.')
  })

  it('index_finding is gated: the run parks with NOTHING written, then the approved call runs once', async () => {
    const env = createTestEnv()
    const { tenant, user } = await tenantWithDocument(env)
    const client = script([
      {
        toolUses: [
          {
            name: 'index_finding',
            input: { title: 'Access SLA', text: 'Access requests take two working days.' },
          },
        ],
        usage: { inputTokens: 9, outputTokens: 3 },
      },
      {
        toolUses: [{ name: 'submit_answer', input: { answer: 'Saved.', citations: [] } }],
        usage: { inputTokens: 4, outputTokens: 2 },
      },
    ])
    const before = await db
      .select()
      .from(tables.documents)
      .where(eq(tables.documents.tenantId, tenant.id))

    const { outcome, runId } = await runResearch(env, tenant.id, user.id, 'access SLA')
    expect(outcome.status).toBe('awaiting_input')
    const [gate] = (await readRun(db, tenant.id, runId)).interrupts.filter(
      a => a.status === 'pending'
    )
    expect(gate).toMatchObject({ kind: 'approval', status: 'pending' })
    expect(gate?.key).toMatch(/^tool:/)
    expect(gate?.spec).toMatchObject({
      kind: 'approval',
      tool: { name: 'index_finding', allowEdits: true },
      onReject: 'tell_model',
    })
    // The gate raises BEFORE any handler runs: the write has not happened.
    expect(
      await db.select().from(tables.documents).where(eq(tables.documents.tenantId, tenant.id))
    ).toHaveLength(before.length)
    expect(client.calls).toHaveLength(1)

    // Approve, with the arguments edited — `allowEdits` is why that is allowed at all.
    const { outcome: resumed } = await answerAndReExecute(env, tenant.id, runId, user.id, {
      editedInput: { title: 'Access SLA (checked)', text: 'Two working days.' },
    })
    expect(resumed.status).toBe('succeeded')

    const after = await db
      .select()
      .from(tables.documents)
      .where(eq(tables.documents.tenantId, tenant.id))
    expect(after).toHaveLength(before.length + 1)
    const saved = after.find(d => !before.some(b => b.id === d.id))
    expect(saved).toMatchObject({
      title: 'Access SLA (checked)',
      source: `agent:${EXAMPLE_RESEARCH_TOPIC_AGENT}`,
    })
    // `runApproved: ctx.once` is the ledger entry that stops a step retry writing it twice.
    const effects = await db.query.agentRunEffects.findMany({
      where: eq(tables.agentRunEffects.runId, runId),
    })
    expect(effects.filter(e => e.key.startsWith('tool:'))).toHaveLength(1)
    const artifacts = (await readRun(db, tenant.id, runId)).artifacts
    expect(artifacts.map(a => [a.key, a.kind])).toEqual([
      [`finding:${saved?.id}`, 'document'],
      ['answer', 'markdown'],
    ])
  })
})
