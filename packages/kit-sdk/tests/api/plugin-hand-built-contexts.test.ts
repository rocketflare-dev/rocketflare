// @vitest-fixture-agents
/**
 * Agent contexts a plugin assembles by hand — the way a published plugin's own tests build one, as
 * a plain object literal rather than through the runtime — never become a way to run tools
 * unchecked.
 *
 * - `agentCtx(hosted).toolLoop(...)`: a context that carries the app's units but no admission is
 *   judged with the runtime's own check (the trifecta refused, the organisation's autonomy limit,
 *   the run's agent's `maxAutonomy` when the context names a real run, every call audited). It is
 *   never refused as `tool_loop_unadmitted`, and never run open.
 * - One with no units, which it would be judged by, is refused outright.
 */

import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { auditEvents, autonomyLimits } from '@kit-app/db/schema'
import type { AgentContext, AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import { OUTSIDE_RUN_AGENT_KEY } from '@rocketflare/kit-agents/governance/internal/loop-admission'
import { enqueueRun } from '@rocketflare/kit-agents/runs/internal/runs'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import {
  createTestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { agentCtx } from '../../src/ai'

const db = setupTestDatabase()
const originalAgent = AGENTS[FIXTURE_AGENT]

const calls: string[] = []
const reader = {
  name: 'read_notes',
  description: 'Read notes',
  schema: z.object({}),
  egress: false,
  handler: async () => {
    calls.push('read_notes')
    return 'a note'
  },
} as Tool
const fetchPage = {
  name: 'fetch_page',
  description: 'Fetch a web page',
  schema: z.object({ url: z.string() }),
  egress: true,
  readsContent: false,
  handler: async () => {
    calls.push('fetch_page')
    return '<html>'
  },
} as Tool
const accepted = { ...fetchPage, egressAccepted: 'the organisation’s own site' } as Tool
const submit = {
  name: 'submit',
  description: 'Submit',
  schema: z.object({ answer: z.string() }),
  egress: false,
  readsContent: false,
} as Tool

let client: FakeChatClient

beforeEach(() => {
  calls.length = 0
  client = new FakeChatClient([
    {
      toolUses: [
        { name: 'read_notes', input: {} },
        { name: 'fetch_page', input: { url: 'https://example.test/' } },
      ],
    },
    { toolUses: [{ name: 'submit', input: { answer: 'ok' } }] },
  ])
})

afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalAgent
})

function quietLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

/** An agent context as a plugin's test writes one: no admission, no journal, no platform. */
function handBuilt(tenantId: string, over: { runId?: string; userId?: string | null } = {}) {
  const ctx = {
    db,
    cfg: { AGENT_MAX_OUTPUT_TOKENS: 2048, AGENT_MAX_TURNS: 30 },
    env: {},
    logger: quietLogger(),
    tenantId,
    runId: over.runId ?? crypto.randomUUID(),
    userId: over.userId ?? null,
    input: {},
    tools: [],
    chat: { model: 'stub', maxOutputTokens: 2048, client },
    once: async <T>(_key: string, fn: () => Promise<T>) => fn(),
    approvals: new Map(),
  }
  return ctx as unknown as AgentContext
}

/** The same, carrying the app's units and contracts, as every context the kit builds does. */
function hosted(tenantId: string, over: { runId?: string; userId?: string | null } = {}) {
  return {
    ...handBuilt(tenantId, over),
    units: testHost.units,
    contracts: testHost.contracts,
  } as AgentContext
}

const loop = (tools: Tool[]) => ({
  system: 'sys',
  messages: [{ role: 'user' as const, content: 'go' }],
  tools,
})

async function toolRows(tenantId: string) {
  return db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.type, 'tool.called')))
}

describe('a hand-built agent context with the host parts', () => {
  it('refuses the trifecta before the first turn, as the runtime does', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'member')
    const run = agentCtx(hosted(tenant.id)).toolLoop(loop([reader, fetchPage, submit]))
    await expect(run).rejects.toMatchObject({ code: 'trifecta_refused' })
    expect(client.calls).toHaveLength(0)
    expect(calls).toEqual([])
  })

  it('runs a legal loop, every call audited', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'member')
    const result = await agentCtx(hosted(tenant.id, { userId: user.id })).toolLoop(
      loop([reader, accepted, submit])
    )
    expect(result.terminalInput).toEqual({ answer: 'ok' })
    // One turn's calls run on concurrent workers, so their order is not the loop's to promise.
    expect([...calls].sort()).toEqual(['fetch_page', 'read_notes'])
    const rows = await toolRows(tenant.id)
    expect(rows.map(r => (r.data as { tool: string }).tool).sort()).toEqual([
      'fetch_page',
      'read_notes',
    ])
    expect(rows.every(r => r.agentKey === OUTSIDE_RUN_AGENT_KEY)).toBe(true)
    expect(rows.every(r => r.actorUserId === user.id)).toBe(true)
  })

  it('holds a loop outside any run to the strictest limit the organisation set', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'member')
    await db
      .insert(autonomyLimits)
      .values({ tenantId: tenant.id, scope: 'domain', key: 'core', maxAutonomy: 'suggest' })
    const run = agentCtx(hosted(tenant.id)).toolLoop(loop([accepted, submit]))
    await expect(run).rejects.toMatchObject({ code: 'agent_autonomy_exceeded' })
    expect(client.calls).toHaveLength(0)
    expect(calls).toEqual([])
  })

  it('holds a context naming a real run to that run’s agent and its audit facts', async () => {
    AGENTS[FIXTURE_AGENT] = {
      ...originalAgent,
      meta: { ...originalAgent.meta, maxAutonomy: 'suggest' },
    } as AnyAgentDefinition
    const env = createTestEnv()
    const { tenant, user } = await createTestTenantWithUser(db, 'member')
    const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
      units: testHost.units,
      agents: agentDirectory,
      tenantId: tenant.id,
      agentKey: FIXTURE_AGENT,
      input: { text: 'x' },
      userId: user.id,
    })
    const refused = agentCtx(hosted(tenant.id, { runId: run.id })).toolLoop(
      loop([accepted, submit])
    )
    await expect(refused).rejects.toMatchObject({ code: 'agent_autonomy_exceeded' })
    expect(calls).toEqual([])

    AGENTS[FIXTURE_AGENT] = originalAgent
    await agentCtx(hosted(tenant.id, { runId: run.id })).toolLoop(loop([reader, submit]))
    const rows = await toolRows(tenant.id)
    expect(rows.map(r => [r.runId, r.agentKey, r.actorUserId])).toEqual([
      [run.id, FIXTURE_AGENT, user.id],
    ])
  })

  it('judges a look-alike admission instead of trusting it', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'member')
    const forged = { admit: () => {}, toolsToRun: (tools: Tool[]) => tools }
    const ctx = { ...hosted(tenant.id), admission: forged } as unknown as AgentContext
    await expect(agentCtx(ctx).toolLoop(loop([reader, fetchPage, submit]))).rejects.toMatchObject({
      code: 'trifecta_refused',
    })
    expect(calls).toEqual([])
  })

  it('is judged by the SDK adapter over the context’s own units, as the runtime judges it', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'member')
    const withUnits = { ...handBuilt(tenant.id), units: testHost.units } as AgentContext
    await expect(
      agentCtx(withUnits).toolLoop(loop([reader, fetchPage, submit]))
    ).rejects.toMatchObject({ code: 'trifecta_refused' })
    expect(client.calls).toHaveLength(0)
    expect(calls).toEqual([])
  })

  it('is refused outright by the SDK adapter with no units, which it would judge by', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'member')
    await expect(
      agentCtx(handBuilt(tenant.id)).toolLoop(loop([reader, accepted, submit]))
    ).rejects.toMatchObject({ code: 'tool_loop_unadmitted' })
    expect(client.calls).toHaveLength(0)
    expect(calls).toEqual([])
  })
})
