// @vitest-fixture-agents
/**
 * A run with NO chat provider at all — no tenant config, no platform key, no Workers AI binding —
 * through the real resolver and the real Workflow body:
 *
 * - an agent that calls no model runs to `succeeded`: no `ai_usage` row, a zero spend on its
 *   timeline, the audit record's settle row, and an execute span that names no model;
 * - an agent that uses the model fails exactly as it always has — `failed`, the resolver's own
 *   sentence on the row and on one non-retried `error` event with no code, no ledger row, its
 *   exclusive slot free for the next run — and nothing after its first model use runs.
 */

import type { AgentContext, AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import { enqueueRun, getRun, listEvents, runOnce } from '@rocketflare/kit-agents/runs/internal/runs'
import { AiNotConfiguredError } from '@rocketflare/kit-ai/models/internal/errors'
import { overrideResolveChatForTests } from '@rocketflare/kit-ai/models/internal/resolve'
import { createAgentRunWorkflow } from '@rocketflare/kit-platform-cloudflare/agent-run'
import {
  createExecutionContext,
  createTestEnv,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createFakeWorkflowStep } from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
import { agentCtx } from '@rocketflare/kit-sdk/ai'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { AGENTS, agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { agentRunEffects, aiSpans, aiUsage, auditEvents } from '@/db/schema'
import { kit } from '@/kit'
import { runTimeline } from '../../../../packages/kit-agents/src/runs/timeline'

class AgentRunWorkflow extends createAgentRunWorkflow(kit) {}

const db = setupTestDatabase()
const NO_PROVIDER = new AiNotConfiguredError('chat').message

/** Nothing resolves: no Workers AI binding, no platform key, and no tenant row (a new tenant). */
const bareEnv = () => createTestEnv({ AI: undefined, ANTHROPIC_API_KEY: '' })

const originalAgent = AGENTS[FIXTURE_AGENT]

function installAgent(run: (ctx: AgentContext) => Promise<unknown>): void {
  AGENTS[FIXTURE_AGENT] = {
    meta: { ...originalAgent.meta, inputSchema: z.any(), outputSchema: z.any() },
    run,
  } as AnyAgentDefinition
}

async function queuedRun(env: TestEnv) {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const start = () =>
    enqueueRun(db, loadConfig(env), testRuns(env), {
      units: testHost.units,
      agents: agentDirectory,
      tenantId: tenant.id,
      agentKey: FIXTURE_AGENT,
      input: { text: 'Score this.' },
      userId: user.id,
    })
  const { run } = await start()
  return { run, tenant, start }
}

async function drive(env: TestEnv, runId: string, tenantId: string) {
  const { step } = createFakeWorkflowStep()
  return new AgentRunWorkflow(createExecutionContext(), env).run(
    {
      payload: { runId, tenantId },
      timestamp: new Date(),
      instanceId: runId,
      workflowName: 'rocketflare-agent-run',
    },
    step as unknown as Parameters<AgentRunWorkflow['run']>[1]
  )
}

const ledger = (tenantId: string, runId: string) =>
  db
    .select()
    .from(aiUsage)
    .where(and(eq(aiUsage.tenantId, tenantId), eq(aiUsage.agentRunId, runId)))

beforeEach(() => {
  // The project shares one module graph: another file's scripted resolver must not answer here.
  overrideResolveChatForTests(null)
})

afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalAgent
})

describe('an agent that calls no model', () => {
  it('runs with no provider, and records no model and no spend', async () => {
    installAgent(async ctx => {
      await ctx.step('score', 'Scoring', 'running')
      const score = await ctx.once('score', async () => ({ score: 80 }))
      await ctx.step('score', 'Scoring', 'done')
      // The per-call cap is configuration, not the provider's: reading it is not a model use.
      return { ...score, maxTokens: ctx.chat.maxOutputTokens }
    })
    const env = bareEnv()
    const { run, tenant } = await queuedRun(env)

    const outcome = await drive(env, run.id, tenant.id)

    expect(outcome).toMatchObject({ status: 'succeeded' })
    const row = await getRun(db, tenant.id, run.id)
    expect(row).toMatchObject({ status: 'succeeded', error: null })
    expect(row?.output).toMatchObject({ score: 80 })
    expect(await ledger(tenant.id, run.id)).toEqual([])
    const events = await listEvents(db, tenant.id, run.id)
    expect(events.filter(e => e.type === 'error')).toEqual([])

    const timeline = await runTimeline(db, loadConfig(env), agentDirectory, row as never)
    expect(timeline.spend.own).toEqual({ calls: 0, tokens: 0, costUsd: 0 })
    expect(timeline.entries.filter(e => e.kind === 'turn')).toEqual([])

    const audit = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenant.id), eq(auditEvents.runId, run.id)))
    expect(audit.map(a => a.type)).toContain('run.settled')

    const spans = await db
      .select()
      .from(aiSpans)
      .where(and(eq(aiSpans.tenantId, tenant.id), eq(aiSpans.runId, run.id)))
    const step = spans.find(s => s.name === 'execute#0')
    expect(step).toMatchObject({ status: 'ok', model: null })
    expect(step?.attributes).not.toHaveProperty('rocketflare.model')
  })
})

describe('an agent that uses the model, with no provider', () => {
  const settledAsBefore = async (run: { id: string }, tenantId: string) => {
    const row = await getRun(db, tenantId, run.id)
    expect(row).toMatchObject({ status: 'failed', error: NO_PROVIDER })
    const errors = (await listEvents(db, tenantId, run.id)).filter(e => e.type === 'error')
    expect(errors.map(e => e.data)).toEqual([
      { message: NO_PROVIDER, attempt: 1, willRetry: false },
    ])
    expect(await ledger(tenantId, run.id)).toEqual([])
    // Nothing the agent meant to do after the model answered was done.
    const effects = await db
      .select()
      .from(agentRunEffects)
      .where(and(eq(agentRunEffects.tenantId, tenantId), eq(agentRunEffects.runId, run.id)))
    expect(effects).toEqual([])
  }

  it('fails with the resolver’s 503 sentence when it calls the client', async () => {
    installAgent(async ctx => {
      const answer = await ctx.chat.client.complete({
        model: 'any',
        maxTokens: 16,
        system: 'x',
        messages: [{ role: 'user', content: 'Score this.' }],
      })
      await ctx.once('write', async () => ({ model: answer.model }))
      return { ok: true }
    })
    const env = bareEnv()
    const { run, tenant, start } = await queuedRun(env)

    const outcome = await drive(env, run.id, tenant.id)

    expect(outcome).toMatchObject({ status: 'failed', error: NO_PROVIDER })
    await settledAsBefore(run, tenant.id)
    // The exclusive slot is free: the next start is a new run, not this one handed back.
    const next = await start()
    expect(next.deduplicated).toBe(false)
    expect(next.run.id).not.toBe(run.id)
  })

  const otherUses: [string, (ctx: AgentContext) => unknown][] = [
    ['reads the model id to pass it', ctx => ctx.chat.model],
    ['reads the client’s provider', ctx => ctx.chat.client.provider],
    ['reads the plugin context’s chat model', ctx => agentCtx(ctx).chatModel],
    [
      'asks through the plugin context',
      ctx =>
        agentCtx(ctx).structured({
          system: 'x',
          messages: [{ role: 'user', content: 'Score this.' }],
          tool: { name: 'submit', description: 'Submit.', schema: z.object({ n: z.number() }) },
        }),
    ],
    [
      'streams from the client',
      async ctx => {
        const stream = ctx.chat.client.stream({
          model: 'any',
          maxTokens: 16,
          system: 'x',
          messages: [],
        })
        for await (const delta of stream) return delta
      },
    ],
  ]

  it.each(otherUses)('fails the same way when it %s', async (_, use) => {
    installAgent(async ctx => {
      const used = await use(ctx)
      await runOnce(db, ctx.tenantId, ctx.runId, 'write', async () => ({ used: String(used) }))
      return { ok: true }
    })
    const env = bareEnv()
    const { run, tenant } = await queuedRun(env)

    const outcome = await drive(env, run.id, tenant.id)

    expect(outcome).toMatchObject({ status: 'failed', error: NO_PROVIDER })
    await settledAsBefore(run, tenant.id)
  })
})
