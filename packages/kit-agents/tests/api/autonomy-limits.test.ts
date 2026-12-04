// @vitest-fixture-agents
/**
 * An organisation lowering an agent's autonomy (`autonomy_limits`):
 *   - over the API: admin+ sets and removes a limit on an agent or a unit, each change an
 *     `autonomy.changed` audit row in the same transaction; a value above the agent's own
 *     `maxAutonomy` is a 400, an unknown target a 404, a member a 403; the inventory shows it;
 *   - at run time: `approve` makes an unapproved write tool ask a person (the run parks instead of
 *     writing), `suggest` refuses the loop before its first turn with `agent_autonomy_exceeded`,
 *     a unit's limit holds its agents, and another organisation's limit changes nothing here.
 */

import { overrideResolveChatForTests } from '@rocketflare/kit-ai/models/internal/resolve'
import type { ChatClient } from '@rocketflare/kit-ai/models/types'
import { runToolLoop, type Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import {
  createTestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AGENTS, agentDirectory, unitOfAgent } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { auditEvents, autonomyLimits } from '@/db/schema'
import type { AgentContext, AnyAgentDefinition } from '../../src/definition'
import { enqueueRun, listEvents } from '../../src/runs/internal/runs'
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
const originalAgent = AGENTS[FIXTURE_AGENT]

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

const written: string[] = []
const writer = {
  name: 'save_note',
  description: 'Save a note',
  schema: z.object({}),
  sideEffects: true,
  egress: false,
  readsContent: false,
  handler: async () => {
    written.push('save_note')
    return 'saved'
  },
} as Tool
const submit = {
  name: 'submit',
  description: 'Submit',
  schema: z.object({ answer: z.string() }),
  egress: false,
  readsContent: false,
} as Tool

function loopAgent(meta: Partial<AnyAgentDefinition['meta']> = {}) {
  AGENTS[FIXTURE_AGENT] = {
    meta: { ...originalAgent.meta, inputSchema: z.any(), outputSchema: z.any(), ...meta },
    run: async (ctx: AgentContext) => {
      const loop = await runToolLoop(ctx.chat.client, {
        model: ctx.chat.model,
        system: 'sys',
        messages: [{ role: 'user', content: 'go' }],
        tools: [writer, submit],
        journal: ctx.journal,
        admission: ctx.admission,
        approvals: ctx.approvals,
        runApproved: ctx.once,
      })
      return loop.terminalInput
    },
  } as AnyAgentDefinition
}

async function runIn(
  tenantId: string,
  userId: string,
  env = createTestEnv(),
  logger = fakeLogger()
) {
  const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId,
    agentKey: FIXTURE_AGENT,
    input: {},
    userId,
  })
  const params = { runId: run.id, tenantId }
  expect(await claimStep(db, testPlatform(env), logger, params, { roles: kitRoles })).toBe(true)
  const outcome = await executeRun(db, loadConfig(env), env, logger, params, {
    units: testHost.units,
    contracts: testHost.contracts,
    platform: testPlatform(env),
    agents: agentDirectory,
  })
  return { outcome, events: await listEvents(db, tenantId, run.id) }
}

async function limit(tenantId: string, scope: 'agent' | 'domain', key: string, value: string) {
  await db
    .insert(autonomyLimits)
    .values({ tenantId, scope, key, maxAutonomy: value as 'approve' | 'suggest' })
}

beforeEach(() => {
  written.length = 0
  state.client = new FakeChatClient([
    { toolUses: [{ name: 'save_note', input: {} }] },
    { toolUses: [{ name: 'submit', input: { answer: 'ok' } }] },
  ])
})

afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalAgent
})

describe('an autonomy limit at run time', () => {
  it('with no limit, the write runs without asking', async () => {
    loopAgent()
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const { outcome } = await runIn(tenant.id, user.id)
    expect(outcome.status).toBe('succeeded')
    expect(written).toEqual(['save_note'])
  })

  it("'approve' makes the unapproved write ask a person: the run parks and nothing is written", async () => {
    loopAgent()
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    await limit(tenant.id, 'agent', FIXTURE_AGENT, 'approve')
    const { outcome } = await runIn(tenant.id, user.id)
    expect(outcome.status).toBe('awaiting_input')
    expect(written).toEqual([])
  })

  it("'suggest' refuses the loop before its first turn, naming the organisation's limit", async () => {
    loopAgent()
    const client = state.client as FakeChatClient
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    await limit(tenant.id, 'domain', unitOfAgent(FIXTURE_AGENT), 'suggest')
    const { outcome, events } = await runIn(tenant.id, user.id)
    expect(outcome.status).toBe('failed')
    expect(events.find(e => e.type === 'error')?.data).toMatchObject({
      code: 'agent_autonomy_exceeded',
      willRetry: false,
      details: { maxAutonomy: 'suggest', raisedBy: ['save_note'], limitedBy: 'organisation' },
    })
    expect(client.calls).toHaveLength(0)
    expect(written).toEqual([])
  })

  it("another organisation's limit changes nothing here", async () => {
    loopAgent()
    const other = await createTestTenantWithUser(db, 'member')
    await limit(other.tenant.id, 'agent', FIXTURE_AGENT, 'suggest')
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const { outcome } = await runIn(tenant.id, user.id)
    expect(outcome.status).toBe('succeeded')
  })
})

describe('PUT|DELETE /api/agents/autonomy-limits/:scope/:key', () => {
  const path = `/api/agents/autonomy-limits/agent/${FIXTURE_AGENT}`

  it('sets and removes a limit, each change in the audit record, and the inventory shows it', async () => {
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'admin')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const put = (body: unknown) =>
      request(
        path,
        {
          method: 'PUT',
          headers: { ...cookie, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        { env }
      )
    expect((await put({ maxAutonomy: 'approve' })).status).toBe(200)
    const set = await put({ maxAutonomy: 'suggest' })
    expect(await json(set)).toMatchObject({
      scope: 'agent',
      key: FIXTURE_AGENT,
      maxAutonomy: 'suggest',
    })

    const inventory = await json<{
      units: { agents: { key: string; tenantMaxAutonomy: string | null }[] }[]
    }>(await request('/api/agents/inventory', { headers: cookie }, { env }))
    const agent = inventory.units.flatMap(u => u.agents).find(a => a.key === FIXTURE_AGENT)
    expect(agent?.tenantMaxAutonomy).toBe('suggest')

    const removed = await request(path, { method: 'DELETE', headers: cookie }, { env })
    expect(removed.status).toBe(204)
    const again = await request(path, { method: 'DELETE', headers: cookie }, { env })
    expect(again.status).toBe(404)
    expect(await json(again)).toMatchObject({ code: 'autonomy_limit_not_found' })

    const audit = await db
      .select({ data: auditEvents.data, agentKey: auditEvents.agentKey })
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenant.id), eq(auditEvents.type, 'autonomy.changed')))
      .orderBy(auditEvents.at, auditEvents.id)
    expect(audit.map(a => a.data)).toEqual([
      { scope: 'agent', key: FIXTURE_AGENT, from: null, to: 'approve' },
      { scope: 'agent', key: FIXTURE_AGENT, from: 'approve', to: 'suggest' },
      { scope: 'agent', key: FIXTURE_AGENT, from: 'suggest', to: null },
    ])
    expect(audit.every(a => a.agentKey === FIXTURE_AGENT)).toBe(true)
  })

  it('refuses to raise an agent above its own maxAutonomy, an unknown target, and a member', async () => {
    AGENTS[FIXTURE_AGENT] = {
      ...originalAgent,
      meta: { ...originalAgent.meta, maxAutonomy: 'suggest' },
    } as AnyAgentDefinition
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'admin')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const put = (p: string, c: Record<string, string>) =>
      request(
        p,
        {
          method: 'PUT',
          headers: { ...c, 'content-type': 'application/json' },
          body: JSON.stringify({ maxAutonomy: 'approve' }),
        },
        { env }
      )
    const above = await put(path, cookie)
    expect(above.status).toBe(400)
    expect(await json(above)).toMatchObject({ code: 'autonomy_above_ceiling' })

    const unknown = await put('/api/agents/autonomy-limits/domain/no-such-unit', cookie)
    expect(unknown.status).toBe(404)
    expect(await json(unknown)).toMatchObject({ code: 'autonomy_target_not_found' })

    const member = await createTestTenantWithUser(db, 'member')
    const memberCookie = sessionCookieHeader(
      await createTestSession(db, member.user.id, member.tenant.id)
    )
    expect((await put('/api/agents/autonomy-limits/domain/core', memberCookie)).status).toBe(403)
    expect(
      await db.select().from(autonomyLimits).where(eq(autonomyLimits.tenantId, tenant.id))
    ).toEqual([])
  })
})
