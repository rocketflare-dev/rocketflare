// @vitest-fixture-agents
/**
 * The agent audit record (`audit_events`, `services/agents/audit.ts`):
 *
 * - a run through the real runtime records each tool call (a digest of its arguments and result,
 *   never the arguments unless `AGENT_AUDIT_FULL_ARGS`) and the run as it settled, with its spend;
 * - a call whose record cannot be written does not run, and a tool wrapped twice is recorded once;
 * - a decision, an answered ask and an expired ask are each recorded once, whoever retries;
 * - an admin's budget override is recorded in the same transaction as the change;
 * - `GET /api/agents/audit/export` is admin-only, NDJSON with a trailer, the caller's tenant only,
 *   complete and oldest first — or the newest `limit`;
 * - the record outlives the transcript prune and the run itself; the nightly prune drops only what
 *   is past `AGENT_AUDIT_RETENTION_DAYS`; deleting the tenant removes it.
 */

import { overrideResolveChatForTests } from '@rocketflare/kit-ai/models/internal/resolve'
import type { ChatClient } from '@rocketflare/kit-ai/models/types'
import { runToolLoop, type Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { auditExportLineSchema } from '@rocketflare/kit-contracts/ai/audit'
import type { AgentInterruptSpec } from '@rocketflare/kit-contracts/ai/interrupts'
import type { Database } from '@rocketflare/kit-core/db/client'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import {
  createTestEnv,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient, type FakeScript } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AGENTS, agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import {
  type AgentRunDecisionRow,
  agentRuns,
  agentRunTurns,
  auditEvents,
  tenants,
} from '@/db/schema'
import type { AgentContext, AnyAgentDefinition } from '../../src/definition'
import {
  auditedTools,
  recordAudit,
  recordDecision,
  type ToolAuditDeps,
  UNRECORDED_TOOL_CALL,
} from '../../src/governance/audit'
import { runPruneAuditEvents } from '../../src/governance/audit-retention'
import {
  expireInterrupts,
  requestInterrupt,
  resolveInterrupt,
} from '../../src/interrupts/internal/interrupts'
import { enqueueRun } from '../../src/runs/internal/runs'
import { runPruneAgentTurns } from '../../src/runs/sweeps'
import { claimStep, executeRun } from '../../src/runtime/internal/runtime'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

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
function installAgent(run: (ctx: AgentContext) => Promise<unknown>) {
  AGENTS[FIXTURE_AGENT] = {
    meta: { ...originalAgent.meta, inputSchema: z.any(), outputSchema: z.any() },
    run,
  } as AnyAgentDefinition
}
function script(turns: FakeScript) {
  state.client = new FakeChatClient(turns, 'anthropic')
}

beforeEach(() => script([{ text: 'unused' }]))
afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalAgent
})

const answerTool: Tool<{ answer: string }> = {
  name: 'answer',
  egress: false,
  description: 'terminal',
  schema: z.object({ answer: z.string() }),
}
const lookupTool: Tool<{ q: string }> = {
  name: 'lookup',
  description: 'read',
  schema: z.object({ q: z.string() }),
  egress: false,
  handler: async input => `found ${input.q}`,
}

async function runOnce(env: TestEnv) {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId: tenant.id,
    agentKey: FIXTURE_AGENT,
    input: { topic: 'x' },
    userId: user.id,
  })
  const params = { runId: run.id, tenantId: tenant.id }
  expect(await claimStep(db, testPlatform(env), fakeLogger(), params, { roles: kitRoles })).toBe(
    true
  )
  const result = await executeRun(db, loadConfig(env), env, fakeLogger(), params, {
    units: testHost.units,
    contracts: testHost.contracts,
    platform: testPlatform(env),
    agents: agentDirectory,
  })
  return { ...params, userId: user.id, status: result.status }
}

/** An agent whose loop calls `lookup` once (with a key in its arguments), then answers. */
function lookupAgent() {
  script([
    {
      toolUses: [
        {
          id: 'call-1',
          name: 'lookup',
          input: { q: 'token sk-ant-api03-abcdefghijklmnopqrstuvwxyz' },
        },
      ],
    },
    { toolUses: [{ id: 'call-2', name: 'answer', input: { answer: 'done' } }] },
  ])
  installAgent(async ctx => {
    const loop = await runToolLoop(ctx.chat.client, {
      model: ctx.chat.model,
      system: 's',
      messages: [{ role: 'user', content: 'go' }],
      tools: [...ctx.tools, lookupTool as Tool, answerTool as Tool],
      journal: ctx.journal,
      admission: ctx.admission,
    })
    return loop.terminalInput
  })
}

const eventsOf = (tenantId: string, type?: string) =>
  db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.tenantId, tenantId),
        type ? eq(auditEvents.type, type as never) : undefined
      )
    )

describe('what a run records', () => {
  it('each tool call as digests, and the run as it settled', async () => {
    lookupAgent()
    const run = await runOnce(createTestEnv())
    expect(run.status).toBe('succeeded')

    const calls = await eventsOf(run.tenantId, 'tool.called')
    expect(calls).toHaveLength(1)
    const [call] = calls
    expect(call).toMatchObject({
      runId: run.runId,
      agentKey: FIXTURE_AGENT,
      actorUserId: run.userId,
    })
    expect(call?.data).toMatchObject({
      tool: 'lookup',
      toolCallId: 'call-1',
      outcome: 'ok',
      egress: false,
      approval: null,
    })
    expect(call?.data.argsDigest).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(call?.data.resultDigest).toMatch(/^sha256:[0-9a-f]{64}$/)
    // Digests only: nothing the model sent is in the row.
    expect(call?.data).not.toHaveProperty('args')
    expect(JSON.stringify(call?.data)).not.toContain('sk-ant')

    const settled = await eventsOf(run.tenantId, 'run.settled')
    expect(settled).toHaveLength(1)
    expect(settled[0]?.data).toMatchObject({ status: 'succeeded', usage: { calls: 2 } })
  })

  it('keeps the arguments, redacted, under AGENT_AUDIT_FULL_ARGS', async () => {
    lookupAgent()
    const run = await runOnce(createTestEnv({ AGENT_AUDIT_FULL_ARGS: 'true' }))
    const [call] = await eventsOf(run.tenantId, 'tool.called')
    expect(call?.data.args).toContain('token')
    expect(call?.data.args).not.toContain('sk-ant-api03')
  })
})

describe('the tool wrapper', () => {
  const deps = (
    over: Partial<ToolAuditDeps> & { tenantId: string; runId: string }
  ): ToolAuditDeps => ({
    db,
    agentKey: FIXTURE_AGENT,
    domain: 'core',
    actorUserId: null,
    actor: null,
    approvals: new Map(),
    fullArgs: false,
    logger: fakeLogger(),
    ...over,
  })

  it('does not run a call whose record cannot be written', async () => {
    const handler = vi.fn(async () => 'ran')
    const failing = {
      insert: () => {
        throw new Error('db down')
      },
    } as unknown as Database
    const [tool] = auditedTools([{ ...lookupTool, handler } as Tool], {
      ...deps({ tenantId: crypto.randomUUID(), runId: crypto.randomUUID() }),
      db: failing,
    })
    await expect(tool?.handler?.({ q: 'x' }, { toolCallId: 'c' })).rejects.toThrow(
      UNRECORDED_TOOL_CALL
    )
    expect(handler).not.toHaveBeenCalled()
  })

  it('records a tool wrapped twice once', async () => {
    const { tenant } = await createTestTenantWithUser(db)
    const d = deps({ tenantId: tenant.id, runId: crypto.randomUUID() })
    const once = auditedTools([lookupTool as Tool], d)
    const twice = auditedTools(once, d)
    expect(twice[0]).toBe(once[0])
    await twice[0]?.handler?.({ q: 'x' }, { toolCallId: 'c' })
    expect(await eventsOf(tenant.id, 'tool.called')).toHaveLength(1)
  })
})

describe('decisions and asks', () => {
  it('records a decision once, however often it is replayed', async () => {
    const { tenant } = await createTestTenantWithUser(db)
    const row = {
      tenantId: tenant.id,
      runId: crypto.randomUUID(),
      key: 'triage',
      provider: 'typesafe',
      method: 'typesafe',
      model: 'jev',
      request: { state: { email: 'private' }, questions: {} },
      answers: { urgent: { answer: true } },
      usage: { inputTokens: 1, outputTokens: 1 },
      questionsHash: 'abc',
      latencyMs: 5,
    } as unknown as AgentRunDecisionRow
    const run = { agentKey: FIXTURE_AGENT, actorUserId: null, actor: null }
    await recordDecision(db, row, run)
    await recordDecision(db, row, run)
    const rows = await eventsOf(tenant.id, 'decision.made')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.data).toMatchObject({ key: 'triage', model: 'jev', questionsHash: 'abc' })
    expect(rows[0]?.data.inputsHash).toMatch(/^sha256:/)
    expect(JSON.stringify(rows[0]?.data)).not.toContain('private')
  })

  it('records who answered an ask, and an ask that expired', async () => {
    installAgent(async () => ({}))
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db)
    const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
      units: testHost.units,
      agents: agentDirectory,
      tenantId: tenant.id,
      agentKey: FIXTURE_AGENT,
      input: {},
      userId: user.id,
    })
    const spec: AgentInterruptSpec = { kind: 'approval', message: 'Send it?' }
    const ask = await requestInterrupt(db, { tenantId: tenant.id, runId: run.id, key: 'a', spec })
    await requestInterrupt(db, { tenantId: tenant.id, runId: run.id, key: 'b', spec })
    await resolveInterrupt(db, {
      tenantId: tenant.id,
      runId: run.id,
      interruptId: ask.id,
      status: 'resolved',
      resolvedByUserId: user.id,
      resolvedBy: null,
    })
    await expireInterrupts(db, tenant.id, run.id)
    const rows = await eventsOf(tenant.id, 'approval.settled')
    expect(rows.map(r => [r.data.key, r.data.status, r.actorUserId]).sort()).toEqual([
      ['a', 'resolved', user.id],
      ['b', 'expired', null],
    ])
  })
})

describe('admin changes', () => {
  it('records a budget override with the change', async () => {
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'admin')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request(
      '/api/budget-overrides/domain/fixture',
      { method: 'PUT', headers: cookie },
      { env, json: { maxActiveRuns: 2 } }
    )
    expect(res.status).toBe(200)
    const rows = await eventsOf(tenant.id, 'budget_override.set')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ actorUserId: user.id, domain: 'fixture' })
    expect(rows[0]?.data).toMatchObject({ scope: 'domain', key: 'fixture', maxActiveRuns: 2 })
  })
})

async function exportLines(env: TestEnv, cookie: Record<string, string>, query = '') {
  const res = await request(`/api/agents/audit/export${query}`, { headers: cookie }, { env })
  return {
    res,
    lines: res.ok
      ? (await res.text())
          .trim()
          .split('\n')
          .map(l => JSON.parse(l))
      : [],
  }
}

describe('GET /api/agents/audit/export', () => {
  it("streams the caller's tenant only, oldest first, with a trailer; admin-only", async () => {
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'admin')
    const other = await createTestTenantWithUser(db, 'admin')
    const base = Date.now() - 60_000
    for (const [i, type] of (['run.settled', 'tool.called', 'run.settled'] as const).entries()) {
      await db
        .insert(auditEvents)
        .values({ tenantId: tenant.id, type, data: { i }, at: new Date(base + i * 1000) })
    }
    await recordAudit(db, {
      tenantId: other.tenant.id,
      type: 'run.settled',
      data: { foreign: true },
      actor: null,
    })

    const admin = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const { res, lines } = await exportLines(env, admin)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/x-ndjson')
    for (const line of lines) expect(auditExportLineSchema.safeParse(line).success).toBe(true)
    expect(lines.slice(0, -1).map(l => l.data.i)).toEqual([0, 1, 2])
    expect(lines.at(-1)).toEqual({ end: true, count: 3 })

    const newest = await exportLines(env, admin, '?limit=1&type=run.settled')
    expect(newest.lines).toEqual([
      expect.objectContaining({ data: { i: 2 } }),
      { end: true, count: 1 },
    ])

    const member = await createTestUser(db)
    await linkUserToTenant(db, member.id, tenant.id, 'member')
    const memberCookie = sessionCookieHeader(await createTestSession(db, member.id, tenant.id))
    expect((await exportLines(env, memberCookie)).res.status).toBe(403)
    expect((await exportLines(env, admin, '?type=nope')).res.status).toBe(400)
  })
})

describe('retention', () => {
  it('outlives the transcript prune and the run; drops only what is past the window', async () => {
    lookupAgent()
    const run = await runOnce(createTestEnv())
    const longAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000)
    await db.update(agentRuns).set({ finishedAt: longAgo }).where(eq(agentRuns.id, run.runId))
    await db
      .update(agentRunTurns)
      .set({ updatedAt: longAgo })
      .where(eq(agentRunTurns.runId, run.runId))
    await runPruneAgentTurns(db, 30)
    expect(
      await db.select().from(agentRunTurns).where(eq(agentRunTurns.runId, run.runId))
    ).toHaveLength(0)
    await db.delete(agentRuns).where(eq(agentRuns.id, run.runId))
    const kept = await eventsOf(run.tenantId)
    expect(kept.map(e => e.type).sort()).toEqual(['run.settled', 'tool.called'])

    const now = new Date()
    const old = await db
      .insert(auditEvents)
      .values({
        tenantId: run.tenantId,
        type: 'run.settled',
        at: new Date(now.getTime() - 191 * 24 * 60 * 60 * 1000),
      })
      .returning()
    const result = await runPruneAuditEvents(
      db,
      loadConfig(createTestEnv()).AGENT_AUDIT_RETENTION_DAYS,
      now
    )
    expect(result.events).toBeGreaterThanOrEqual(1)
    const left = await eventsOf(run.tenantId)
    expect(left.map(e => e.id)).not.toContain(old[0]?.id)
    expect(left).toHaveLength(2)

    await db.delete(tenants).where(eq(tenants.id, run.tenantId))
    expect(await eventsOf(run.tenantId)).toHaveLength(0)
  })
})
