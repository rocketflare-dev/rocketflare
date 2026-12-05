// @vitest-fixture-agents
/**
 * Contexts a plugin assembles by hand — the way a published plugin's own tests build an agent or a
 * tool context, as a plain object literal rather than through the runtime — keep working through
 * the plugin API, and never become a way to run tools unchecked.
 *
 * - `agentCtx(handBuilt).toolLoop(...)`: a context that carries no admission is judged by the
 *   plugin API with the runtime's own check (the trifecta refused, the organisation's autonomy
 *   limit, the run's agent's `maxAutonomy` when the context names a real run, every call audited).
 *   It is never refused as `tool_loop_unadmitted`, and never run open.
 * - A hand-written tool context with no `platform` compiles against the published slot type, and
 *   `toolCtx` from `@/plugins/api` gives it the app's; one with no `contracts` reads the app's
 *   flags, in `toolCtx` and in `memberCan`.
 */

import type { AgentContext, AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import { OUTSIDE_RUN_AGENT_KEY } from '@rocketflare/kit-agents/governance/loop-admission'
import { enqueueRun } from '@rocketflare/kit-agents/runs/internal/runs'
import type { AgentToolContext as CoreAgentToolContext } from '@rocketflare/kit-ai/knowledge/tools'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { featureSubject } from '@rocketflare/kit-contracts/registry/permissions'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import {
  createTestEnv,
  stubs,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT, FIXTURE_FLAG } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { z } from 'zod'
import { AGENTS, agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { auditEvents, autonomyLimits } from '@/db/schema'
import { agentCtx, memberCan, type PluginContext, toolCtx } from '@/plugins/api'
import type { AnyServerPlugin } from '@/plugins/server'
import { agentCtx as sdkAgentCtx } from '../../src/ai'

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

describe('a hand-built agent context, through the plugin API', () => {
  it('refuses the trifecta before the first turn, as the runtime does', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'member')
    const run = agentCtx(handBuilt(tenant.id)).toolLoop(loop([reader, fetchPage, submit]))
    await expect(run).rejects.toMatchObject({ code: 'trifecta_refused' })
    expect(client.calls).toHaveLength(0)
    expect(calls).toEqual([])
  })

  it('runs a legal loop, every call audited', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'member')
    const result = await agentCtx(handBuilt(tenant.id, { userId: user.id })).toolLoop(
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
    const run = agentCtx(handBuilt(tenant.id)).toolLoop(loop([accepted, submit]))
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
    const refused = agentCtx(handBuilt(tenant.id, { runId: run.id })).toolLoop(
      loop([accepted, submit])
    )
    await expect(refused).rejects.toMatchObject({ code: 'agent_autonomy_exceeded' })
    expect(calls).toEqual([])

    AGENTS[FIXTURE_AGENT] = originalAgent
    await agentCtx(handBuilt(tenant.id, { runId: run.id })).toolLoop(loop([reader, submit]))
    const rows = await toolRows(tenant.id)
    expect(rows.map(r => [r.runId, r.agentKey, r.actorUserId])).toEqual([
      [run.id, FIXTURE_AGENT, user.id],
    ])
  })

  it('judges a look-alike admission instead of trusting it', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'member')
    const forged = { admit: () => {}, toolsToRun: (tools: Tool[]) => tools }
    const ctx = { ...handBuilt(tenant.id), admission: forged } as unknown as AgentContext
    await expect(agentCtx(ctx).toolLoop(loop([reader, fetchPage, submit]))).rejects.toMatchObject({
      code: 'trifecta_refused',
    })
    expect(calls).toEqual([])
  })

  it('is judged by the SDK adapter over the context’s own units, as the runtime judges it', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'member')
    const withUnits = { ...handBuilt(tenant.id), units: testHost.units } as AgentContext
    await expect(
      sdkAgentCtx(withUnits).toolLoop(loop([reader, fetchPage, submit]))
    ).rejects.toMatchObject({ code: 'trifecta_refused' })
    expect(client.calls).toHaveLength(0)
    expect(calls).toEqual([])
  })

  it('is refused outright by the SDK adapter with no units, which it would judge by', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'member')
    await expect(
      sdkAgentCtx(handBuilt(tenant.id)).toolLoop(loop([reader, accepted, submit]))
    ).rejects.toMatchObject({ code: 'tool_loop_unadmitted' })
    expect(client.calls).toHaveLength(0)
    expect(calls).toEqual([])
  })
})

/** What a plugin's `tools(ctx)` builder receives: the published slot type. */
type PluginToolContext = Parameters<NonNullable<AnyServerPlugin['tools']>>[0]

describe('a hand-written tool context with no platform', () => {
  it('compiles against the published slot, while the kit’s own type still requires it', () => {
    expectTypeOf<PluginToolContext['platform']>().toEqualTypeOf<
      CoreAgentToolContext['platform'] | undefined
    >()
    expectTypeOf<CoreAgentToolContext>().toHaveProperty('platform')
    // @ts-expect-error: the kit's internal context requires `platform`; only the published one widens it.
    const internal: CoreAgentToolContext = {
      db,
      cfg: loadConfig(createTestEnv()),
      env: {},
      scope: { tenantId: crypto.randomUUID(), userId: null, groupIds: [], bypass: true },
    }
    expect(internal).toBeDefined()
  })

  it('runs a plugin builder that reaches the store through `toolCtx`', async () => {
    const env = createTestEnv()
    const tenantId = crypto.randomUUID()
    const tools: NonNullable<AnyServerPlugin['tools']> = ctx => [
      {
        name: 'save_note',
        description: 'Save a note',
        schema: z.object({}),
        egress: false,
        readsContent: false,
        handler: async () => {
          const store = toolCtx(ctx).storage()
          await store.put(`tenants/${ctx.scope.tenantId}/notes/a.txt`, 'hi', {
            contentType: 'text/plain',
          })
          return 'saved'
        },
      },
    ]
    const literal: PluginToolContext = {
      db,
      cfg: loadConfig(env),
      env,
      scope: { tenantId, userId: null, groupIds: [], bypass: true },
    }
    const [tool] = await tools(literal)
    expect(await tool?.handler?.({}, { toolCallId: 't-1', idempotencyKey: 'k-1' })).toBe('saved')
    expect([...(stubs(env).files?.objects.keys() ?? [])]).toContain(
      `tenants/${tenantId}/notes/a.txt`
    )
  })
})

describe('a hand-built context with no contracts', () => {
  // The fixture unit's flag is declared by a unit, so only the app's contracts know it: a fallback
  // to anything narrower would answer it off.
  async function tenantWithFlagOn() {
    const { tenant, user } = await createTestTenantWithUser(db, 'member')
    await setTenantOverride(db, testHost.contracts, FIXTURE_FLAG as never, tenant.id, true, user.id)
    return { tenantId: tenant.id, userId: user.id }
  }

  it("reads the tenant's flags through the app's contracts in `toolCtx`", async () => {
    const env = createTestEnv()
    const { tenantId } = await tenantWithFlagOn()
    const literal: PluginToolContext = {
      db,
      cfg: loadConfig(env),
      env,
      scope: { tenantId, userId: null, groupIds: [], bypass: true },
    }
    expect(await toolCtx(literal).features()).toContain(FIXTURE_FLAG)
  })

  it("answers `memberCan` through the app's contracts", async () => {
    const env = createTestEnv()
    const who = await tenantWithFlagOn()
    const ctx = {
      db,
      config: loadConfig(env),
      env,
      logger: quietLogger(),
    } as unknown as PluginContext
    expect(await memberCan(ctx, who, 'access', featureSubject(FIXTURE_FLAG))).toBe(true)
  })
})
