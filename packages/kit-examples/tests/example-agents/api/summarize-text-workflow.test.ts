/**
 * `summarize-text` driven through the app's agent-run Workflow (the kit's class over the app's
 * host, as `worker.ts` declares it) against Postgres, with a scripted model: its steps and events,
 * the summary as output and usage under its key; with `index: true`, the approval it asks first,
 * the summary stored through the knowledge ingest and found by search in its own organisation only; a
 * declined approval that indexes nothing; and a retry after the ingest that does not index twice.
 */

import { EXAMPLE_SUMMARIZE_TEXT_AGENT } from '@rocketflare/kit-examples/example-agents/shared'
import { SUBMIT_SUMMARY_TOOL } from '@rocketflare/kit-examples/example-agents/web/server/summarize-text'
import { type AllTables, allTables } from '@rocketflare/kit-sdk/db'
import type { Logger } from '@rocketflare/kit-sdk/types'
import {
  answerRun,
  continueRun,
  readRun,
  startRun,
} from '@rocketflare/kit-testkit/fixtures/agent-runs'
import {
  FakeChatClient,
  type FakeScript,
  scriptChatClient,
} from '@rocketflare/kit-testkit/fixtures/ai'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import {
  createExecutionContext,
  createFakeWorkflowStep,
  createTestEnv,
  type FakeWorkflowStepOptions,
  type TestEnv,
} from '@rocketflare/kit-testkit/fixtures/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { searchOrganisation } from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { createAgentRunWorkflow } from '@rocketflare/kit-testkit/integration'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** The app's Workflow class, declared as `worker.ts` declares it, over the app's host. */
class AgentRunWorkflow extends createAgentRunWorkflow(testHost) {}

const state: { client: FakeChatClient | null } = { client: null }

scriptChatClient(() => state.client)

const db = setupTestDatabase()
/** The kit's tables these assertions read, from the app's schema once the database is opened. */
const tables = new Proxy({} as AllTables, {
  get: (_, name) => allTables(db)[name as keyof AllTables],
})

const TOOL_TURN = {
  toolUses: [
    {
      name: SUBMIT_SUMMARY_TOOL,
      input: { summary: 'Volcanoes are mountains that erupt.', keyPoints: ['Erupt', 'Mountains'] },
    },
  ],
  usage: { inputTokens: 33, outputTokens: 12 },
}

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

function script(s: FakeScript) {
  const client = new FakeChatClient(s, 'anthropic_compatible')
  state.client = client
  return client
}

async function queuedRun(
  env: TestEnv,
  input: Record<string, unknown> = { text: 'Volcanoes erupt.' },
  claim = false
) {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const { run } = await startRun(env, db, {
    tenantId: tenant.id,
    agentKey: EXAMPLE_SUMMARIZE_TEXT_AGENT,
    input,
    userId: user.id,
    claim,
  })
  return { run, user, tenant }
}

async function drive(
  env: TestEnv,
  runId: string,
  tenantId: string,
  stepOptions: FakeWorkflowStepOptions = {},
  maxInterruptRounds?: number
) {
  const { step, calls, waits, names } = createFakeWorkflowStep(stepOptions)
  const workflow = new AgentRunWorkflow(createExecutionContext(), env)
  if (maxInterruptRounds !== undefined) workflow.maxInterruptRounds = maxInterruptRounds
  // The fake covers `do`/`sleep`; the platform type also declares `sleepUntil`/`waitForEvent`.
  const outcome = await workflow.run(
    {
      payload: { runId, tenantId },
      timestamp: new Date(),
      instanceId: runId,
      workflowName: 'rocketflare-agent-run',
    },
    step as unknown as Parameters<AgentRunWorkflow['run']>[1]
  )
  return { outcome, calls, waits, names }
}

/**
 * Approve whatever the run is parked on, from inside the fake's `onWait` — the stand-in for a
 * person clicking Approve while the instance sits on `step.waitForEvent`. Returning a payload is
 * what makes the wait resolve rather than time out.
 */
function approveOnWait(tenantId: string, runId: string, userId: string) {
  return async () => {
    await answerAndResume(tenantId, runId, userId)
    return { interruptId: 'answered' }
  }
}

/** Answer everything this run is waiting on, then un-park it — what the resolve route does. */
async function answerAndResume(tenantId: string, runId: string, userId: string) {
  await answerRun(db, { tenantId, runId, userId, payload: { approved: true } })
}

beforeEach(() => {
  state.client = null
})

describe('summarize-text through the agent-run Workflow', () => {
  it('one forced submit_summary call, its steps and events, the summary as output, usage under its key', async () => {
    const env = createTestEnv()
    const client = script([TOOL_TURN])
    const { run, tenant, user } = await queuedRun(env)

    const { outcome } = await drive(env, run.id, tenant.id)

    expect(outcome).toEqual({ runId: run.id, status: 'succeeded' })
    const row = (await readRun(db, tenant.id, run.id)).run
    expect(row).toMatchObject({
      status: 'succeeded',
      output: { summary: 'Volcanoes are mountains that erupt.', keyPoints: ['Erupt', 'Mountains'] },
      error: null,
    })

    const events = (await readRun(db, tenant.id, run.id)).events
    const summary = (e: { type: string; data: unknown }) => {
      const d = e.data as Record<string, unknown>
      return e.type === 'step' ? [e.type, d.key, d.status] : [e.type, d.status ?? d.name]
    }
    expect(events.map(summary)).toEqual([
      ['status', 'running'],
      ['step', 'precheck', 'running'],
      ['step', 'precheck', 'done'],
      ['step', 'summarize', 'running'],
      // Written by the runtime, not the agent: the model call, inside the stage that made it.
      ['tool.start', 'fake-model'],
      ['tool.end', 'fake-model'],
      ['text', undefined],
      ['step', 'summarize', 'done'],
      ['artifact', undefined],
      ['status', 'succeeded'],
    ])
    expect(events.find(e => e.type === 'tool.start')?.data).toEqual({
      name: 'fake-model',
      kind: 'model',
      toolCallId: expect.stringMatching(/^model:0\.[0-9a-f]{8}:1$/),
      // The output cap is the agent's to choose (the example passes the resolved model's).
      input: { tool: SUBMIT_SUMMARY_TOOL, messages: 1, tools: 1, maxTokens: expect.any(Number) },
    })
    // The answer's SHAPE, never its text.
    expect(events.find(e => e.type === 'tool.end')?.data).toMatchObject({
      kind: 'model',
      toolCallId: (
        events.find(e => e.type === 'tool.start')?.data as { toolCallId?: string } | undefined
      )?.toolCallId,
      result: {
        model: 'fake-model',
        stopReason: 'tool_use',
        toolCalls: [SUBMIT_SUMMARY_TOOL],
        answer: { summary: '35 chars', keyPoints: '2 items' },
      },
    })
    expect(events.find(e => e.type === 'text')?.data).toEqual({
      text: 'Volcanoes are mountains that erupt.',
    })

    // The model was asked with a system prompt and a forced tool choice. The prompt's wording is
    // the app's (Settings → Prompts may override it), so only its presence is held here.
    const params = client.calls[0]
    expect(String(params?.system ?? '').trim()).not.toBe('')
    expect(params?.toolChoice).toEqual({ type: 'tool', name: SUBMIT_SUMMARY_TOOL })

    const ledger = await db
      .select()
      .from(tables.aiUsage)
      .where(eq(tables.aiUsage.tenantId, tenant.id))
    expect(ledger).toHaveLength(1)
    expect(ledger[0]).toMatchObject({
      userId: user.id,
      feature: `agent:${EXAMPLE_SUMMARIZE_TEXT_AGENT}`,
      inputTokens: 33,
      outputTokens: 12,
    })
  })

  it('index: true asks first, then stores the summary in the knowledge base; searchChunks finds it and another tenant finds nothing', async () => {
    const env = createTestEnv()
    script([TOOL_TURN])
    const { run, tenant, user } = await queuedRun(env, { text: 'Volcanoes erupt.', index: true })
    // The write is gated on a person: `execute#0` parks on `approve-index`, the wait is answered,
    // `execute#1` re-enters `run()` and finds the ANSWER on `(run_id, 'approve-index')` (T2).
    const { outcome, calls, waits } = await drive(env, run.id, tenant.id, {
      onWait: approveOnWait(tenant.id, run.id, user.id),
    })
    expect(outcome.status).toBe('succeeded')
    expect(calls.map(c => c.name)).toEqual(['claim', 'execute#0', 'execute#1', 'finish'])
    expect(waits.map(w => w.name)).toEqual(['resume#0'])
    // ONE model call across both attempts: the summarise phase is behind `ctx.once`, so a park is
    // not a second bill. (`script([TOOL_TURN])` would have thrown on a second call.)
    const interrupts = (await readRun(db, tenant.id, run.id)).interrupts
    expect(interrupts.map(i => [i.key, i.kind, i.status])).toEqual([
      ['approve-index', 'approval', 'resolved'],
    ])
    const row = (await readRun(db, tenant.id, run.id)).run
    const documentId = (row?.output as { documentId?: string } | null)?.documentId
    expect(documentId).toMatch(/^[0-9a-f-]{36}$/)
    const [doc] = await db
      .select()
      .from(tables.documents)
      .where(eq(tables.documents.id, documentId as string))
    expect(doc).toMatchObject({
      tenantId: tenant.id,
      // Indexed through the SDK, as any unit's ingest; `agent:` keeps it an agent's for trust.
      source: `agent:${EXAMPLE_SUMMARIZE_TEXT_AGENT}`,
      origin: 'integration',
      // Named for what it is about, not when it was written — research cites it by this title.
      title: 'Summary: Volcanoes erupt',
      status: 'indexed',
      chunkCount: 1,
      embeddingModel: '@cf/baai/bge-m3',
    })
    expect(
      await db
        .select()
        .from(tables.chunks)
        .where(
          and(
            eq(tables.chunks.documentId, documentId as string),
            eq(tables.chunks.tenantId, tenant.id)
          )
        )
    ).toHaveLength(1)
    const events = (await readRun(db, tenant.id, run.id)).events
    expect(
      events.filter(e => e.type === 'step' && (e.data as { key: string }).key === 'index')
    ).toHaveLength(2)
    // Two artifacts, each written exactly once despite `run()` being entered twice: `ctx.artifact`
    // upserts on `(run_id, key)`.
    expect(
      events.filter(e => e.type === 'artifact').map(e => (e.data as { key: string }).key)
    ).toEqual(['summary', 'summary-document'])
    const artifacts = (await readRun(db, tenant.id, run.id)).artifacts
    expect(artifacts.map(a => [a.key, a.kind])).toEqual([
      ['summary', 'markdown'],
      ['summary-document', 'document'],
    ])

    const hits = await searchOrganisation(db, env, tenant.id, 'volcanoes erupt')
    expect(hits[0]).toMatchObject({ documentId, rank: 1 })
    expect(hits[0]?.text).toContain('Volcanoes are mountains that erupt.')
    const other = await createTestTenantWithUser(db, 'owner')
    expect(await searchOrganisation(db, env, other.tenant.id, 'volcanoes erupt')).toEqual([])
  })

  it('a declined approval cancels the run with error NULL and indexes nothing', async () => {
    const env = createTestEnv()
    script([TOOL_TURN])
    const { run, tenant, user } = await queuedRun(env, { text: 'Volcanoes erupt.', index: true })
    const { outcome } = await drive(env, run.id, tenant.id, {
      onWait: async () => {
        await answerRun(db, {
          tenantId: tenant.id,
          runId: run.id,
          userId: user.id,
          status: 'cancelled',
          payload: { note: 'Not for the knowledge base' },
        })
        return { interruptId: 'declined' }
      },
    })

    // `approval` rejects as `cancel_run`, so `ctx.interrupt` throws `InterruptDeclinedError` and
    // the runtime settles the run. A refusal is a STATUS, not a fault: `error` stays NULL.
    expect(outcome.status).toBe('cancelled')
    const row = (await readRun(db, tenant.id, run.id)).run
    expect(row).toMatchObject({ status: 'cancelled', error: null })
    expect(
      await db.select().from(tables.documents).where(eq(tables.documents.tenantId, tenant.id))
    ).toEqual([])
    // The summary was still produced and is still readable — only the WRITE was refused.
    expect((await readRun(db, tenant.id, run.id)).artifacts.map(a => a.key)).toEqual(['summary'])
  })

  it('a retry after the ingest does not index the summary twice (ctx.once)', async () => {
    const env = createTestEnv()
    script([TOOL_TURN, TOOL_TURN])
    const { run, tenant, user } = await queuedRun(env, { text: 'Volcanoes erupt.', index: true })
    const { outcome } = await drive(env, run.id, tenant.id, {
      onWait: approveOnWait(tenant.id, run.id, user.id),
    })
    expect(outcome.status).toBe('succeeded')
    const documentIdOf = async () =>
      ((await readRun(db, tenant.id, run.id)).run?.output as { documentId?: string } | null)
        ?.documentId
    const firstDocumentId = await documentIdOf()
    expect(firstDocumentId).toMatch(/^[0-9a-f-]{36}$/)

    // Put the row back into the state a step retry re-enters with when the failure landed AFTER
    // the ingest committed: still `running`, no output. Without `ctx.once` the second attempt
    // would ingest again and leave the tenant with two copies of the same summary.
    await db
      .update(tables.agentRuns)
      .set({ status: 'running', output: null, finishedAt: null })
      .where(eq(tables.agentRuns.id, run.id))

    const second = await continueRun(
      env,
      db,
      {
        runId: run.id,
        tenantId: tenant.id,
      },
      { logger: fakeLogger() }
    )
    expect(second.status).toBe('succeeded')

    // Same document id replayed from the ledger, and exactly one document in the tenant.
    expect(await documentIdOf()).toBe(firstDocumentId)
    expect(
      await db.select().from(tables.documents).where(eq(tables.documents.tenantId, tenant.id))
    ).toHaveLength(1)
    const effects = await db.query.agentRunEffects.findMany({
      where: eq(tables.agentRunEffects.runId, run.id),
    })
    // `index-summary` and `summary` are the agent's; `notify:park:*` is the runtime's once-only
    // "the approvers have been told" claim over the same ledger.
    expect(effects.filter(e => e.key === 'index-summary')).toHaveLength(1)
    expect(effects.map(e => e.key).sort()).toEqual(
      expect.arrayContaining(['index-summary', 'summary'])
    )
    expect(effects.every(e => e.tenantId === tenant.id)).toBe(true)

    // A served `ctx.once` makes no model call, so it writes no model row: one call, one pair,
    // across the park, the resume and the retry.
    const modelStarts = (await readRun(db, tenant.id, run.id)).events.filter(
      e => e.type === 'tool.start' && (e.data as { kind?: string }).kind === 'model'
    )
    expect(modelStarts).toHaveLength(1)
  })
})
