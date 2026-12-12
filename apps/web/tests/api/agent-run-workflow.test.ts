import type { ChatClient, ChatParams } from '@rocketflare/kit-ai/models/types'
import { chunks, documents } from '@rocketflare/kit-ai/schema'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { createAgentRunWorkflow } from '@rocketflare/kit-platform-cloudflare/agent-run'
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
import {
  createExecutionContext,
  createFakeWorkflowStep,
  createTestEnv,
  type FakeWorkflowStepOptions,
  type TestEnv,
} from '@rocketflare/kit-testkit/fixtures/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { searchOrganisation } from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SUBMIT_SUMMARY_TOOL } from '@/api/services/agents/examples/summarize-text'
import { agentDirectory } from '@/api/services/agents/registry'
import { agentRunEffects, agentRuns, aiUsage } from '@/db/schema'
import { kit } from '@/kit'

/** The app's Workflow class, declared as `worker.ts` declares it. */
class AgentRunWorkflow extends createAgentRunWorkflow(kit) {}

const state: { client: ChatClient | null } = { client: null }

scriptChatClient(() => state.client)

const db = setupTestDatabase()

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
    agents: agentDirectory,
    tenantId: tenant.id,
    agentKey: 'summarize-text',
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

describe('AgentRunWorkflow', () => {
  it('summarize-text: one forced submit_summary call, its steps and events, the summary as output, usage under its key', async () => {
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
    const params: ChatParams | undefined = client.calls[0]
    expect(String(params?.system ?? '').trim()).not.toBe('')
    expect(params?.toolChoice).toEqual({ type: 'tool', name: SUBMIT_SUMMARY_TOOL })

    const ledger = await db.select().from(aiUsage).where(eq(aiUsage.tenantId, tenant.id))
    expect(ledger).toHaveLength(1)
    expect(ledger[0]).toMatchObject({
      userId: user.id,
      feature: 'agent:summarize-text',
      inputTokens: 33,
      outputTokens: 12,
    })
  })

  it('index: true asks first, then stores the summary through ingestText; searchChunks finds it and another tenant finds nothing', async () => {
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
      .from(documents)
      .where(eq(documents.id, documentId as string))
    expect(doc).toMatchObject({
      tenantId: tenant.id,
      source: 'agent:summarize-text',
      // Named for what it is about, not when it was written — research cites it by this title.
      title: 'Summary: Volcanoes erupt',
      status: 'indexed',
      chunkCount: 1,
      embeddingModel: '@cf/baai/bge-m3',
    })
    expect(
      await db
        .select()
        .from(chunks)
        .where(and(eq(chunks.documentId, documentId as string), eq(chunks.tenantId, tenant.id)))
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
    expect(await db.select().from(documents).where(eq(documents.tenantId, tenant.id))).toEqual([])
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
    // would call `ingestText` again and leave the tenant with two copies of the same summary.
    await db
      .update(agentRuns)
      .set({ status: 'running', output: null, finishedAt: null })
      .where(eq(agentRuns.id, run.id))

    const second = await continueRun(
      env,
      db,
      {
        runId: run.id,
        tenantId: tenant.id,
      },
      { agents: agentDirectory, logger: fakeLogger() }
    )
    expect(second.status).toBe('succeeded')

    // Same document id replayed from the ledger, and exactly one document in the tenant.
    expect(await documentIdOf()).toBe(firstDocumentId)
    expect(await db.select().from(documents).where(eq(documents.tenantId, tenant.id))).toHaveLength(
      1
    )
    const effects = await db.query.agentRunEffects.findMany({
      where: eq(agentRunEffects.runId, run.id),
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

  it('a model call that fails closes its row as an error; the retry records its own', async () => {
    const env = createTestEnv()
    script([{ error: new AiError('unavailable', 'anthropic_compatible', 'overloaded') }, TOOL_TURN])
    const { run, tenant } = await queuedRun(env, undefined, true)
    const params = { runId: run.id, tenantId: tenant.id }
    // The step retry, as Workflows runs it: the same round again, `run.attempt` unchanged.
    await expect(
      continueRun(env, db, params, { agents: agentDirectory, logger: fakeLogger() })
    ).rejects.toThrow('overloaded')
    expect(
      (await continueRun(env, db, params, { agents: agentDirectory, logger: fakeLogger() })).status
    ).toBe('succeeded')

    const rows = (await readRun(db, tenant.id, run.id)).events
      .filter(
        e =>
          (e.type === 'tool.start' || e.type === 'tool.end') &&
          (e.data as { kind?: string }).kind === 'model'
      )
      .map(e => {
        const d = e.data as { toolCallId: string; isError?: boolean; result?: { error?: string } }
        return [e.type, d.toolCallId, d.isError ?? false, d.result?.error]
      })
    // Every start has its end — the failed one too — and the retry's id never pairs with the
    // first invocation's.
    const [failed, retried] = [rows[0]?.[1], rows[2]?.[1]]
    expect(failed).not.toBe(retried)
    expect(rows).toEqual([
      ['tool.start', failed, false, undefined],
      ['tool.end', failed, true, expect.stringContaining('did not answer')],
      ['tool.start', retried, false, undefined],
      ['tool.end', retried, false, undefined],
    ])
  })
})
