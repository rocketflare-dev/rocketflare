// @vitest-fixture-agents
/**
 * Governance at run time and over the API:
 *   - a tool loop whose tools compute above the agent's `maxAutonomy` is refused before its first
 *     turn — the run settles `failed`, event code `agent_autonomy_exceeded`, never retried, and
 *     the model was never asked; adding `requiresApproval` to the write tool lets the same loop
 *     run;
 *   - a loop holding organisation content and unanswered egress (the trifecta) is REFUSED
 *     in this release, not refused;
 *   - `GET /api/agents/inventory` answers admin+ with every unit, core first, and 403 below.
 */

import { overrideResolveChatForTests } from '@rocketflare/kit-ai/models/internal/resolve'
import type { ChatClient } from '@rocketflare/kit-ai/models/types'
import { runToolLoop, type Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import {
  createTestEnv,
  type TestEnv,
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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AGENTS, agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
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

const reader = {
  name: 'read_notes',
  description: 'Read notes',
  schema: z.object({}),
  egress: false,
  handler: async () => 'a note',
} as Tool
const writer = (extra: Partial<Tool> = {}) =>
  ({
    name: 'save_note',
    description: 'Save a note',
    schema: z.object({}),
    sideEffects: true,
    egress: false,
    readsContent: false,
    handler: async () => 'saved',
    ...extra,
  }) as Tool
const sender = {
  name: 'post_webhook',
  description: 'Post to a webhook',
  schema: z.object({}),
  egress: true,
  readsContent: false,
  handler: async () => 'sent',
} as Tool
const submit = {
  name: 'submit',
  description: 'Submit',
  schema: z.object({ answer: z.string() }),
  egress: false,
  readsContent: false,
} as Tool

function loopAgent(tools: Tool[], meta: Partial<AnyAgentDefinition['meta']> = {}) {
  AGENTS[FIXTURE_AGENT] = {
    meta: { ...originalAgent.meta, inputSchema: z.any(), outputSchema: z.any(), ...meta },
    run: async (ctx: AgentContext) => {
      const loop = await runToolLoop(ctx.chat.client, {
        model: ctx.chat.model,
        system: 'sys',
        messages: [{ role: 'user', content: 'go' }],
        tools: [...tools, submit],
        journal: ctx.journal,
        admission: ctx.admission,
      })
      return loop.terminalInput
    },
  } as AnyAgentDefinition
}

async function runOnce(env: TestEnv, logger = fakeLogger()) {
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
  expect(await claimStep(db, testPlatform(env), logger, params, { roles: kitRoles })).toBe(true)
  const outcome = await executeRun(db, loadConfig(env), env, logger, params, {
    units: testHost.units,
    contracts: testHost.contracts,
    platform: testPlatform(env),
    agents: agentDirectory,
  })
  return { outcome, events: await listEvents(db, tenant.id, run.id), logger }
}

beforeEach(() => {
  state.client = new FakeChatClient([{ toolUses: [{ name: 'submit', input: { answer: 'ok' } }] }])
})

afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalAgent
})

describe('maxAutonomy at run time', () => {
  it("refuses a loop with an unapproved write under maxAutonomy 'approve', before any turn", async () => {
    loopAgent([reader, writer()], { maxAutonomy: 'approve' })
    const client = state.client as FakeChatClient
    const { outcome, events } = await runOnce(createTestEnv())
    expect(outcome.status).toBe('failed')
    expect(events.find(e => e.type === 'error')?.data).toMatchObject({
      code: 'agent_autonomy_exceeded',
      willRetry: false,
      details: { tier: 'act', maxAutonomy: 'approve', raisedBy: ['save_note'] },
    })
    expect(client.calls).toHaveLength(0)
  })

  it('runs the same loop once the write tool asks a person first', async () => {
    loopAgent([reader, writer({ requiresApproval: true })], { maxAutonomy: 'approve' })
    const { outcome } = await runOnce(createTestEnv())
    expect(outcome.status).toBe('succeeded')
  })

  it("refuses an approved write under maxAutonomy 'suggest'", async () => {
    loopAgent([writer({ requiresApproval: true })], { maxAutonomy: 'suggest' })
    const { outcome, events } = await runOnce(createTestEnv())
    expect(outcome.status).toBe('failed')
    expect(events.find(e => e.type === 'error')?.data).toMatchObject({
      code: 'agent_autonomy_exceeded',
      details: { tier: 'approve', maxAutonomy: 'suggest' },
    })
  })
})

describe('the trifecta at run time', () => {
  it('refuses a loop with organisation content and unanswered egress before its first turn', async () => {
    loopAgent([reader, sender])
    const { outcome, events } = await runOnce(createTestEnv())
    expect(outcome.status).toBe('failed')
    expect(events.find(e => e.type === 'error')?.data).toMatchObject({
      code: 'trifecta_refused',
      willRetry: false,
      details: { readers: ['read_notes'], egress: ['post_webhook'] },
    })
  })

  it('runs once the egress tool asks first, or records why its egress is acceptable', async () => {
    for (const answered of [
      { ...sender, requiresApproval: true },
      { ...sender, egressAccepted: 'posts to the organisation’s own contracted CRM' },
    ] as Tool[]) {
      loopAgent([reader, answered])
      state.client = new FakeChatClient([
        { toolUses: [{ name: 'submit', input: { answer: 'x' } }] },
      ])
      const { outcome } = await runOnce(createTestEnv())
      expect(outcome.status).toBe('succeeded')
    }
  })
})

describe('GET /api/agents/inventory', () => {
  it('lists core first with its agents and tools to an admin, and refuses a member', async () => {
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'admin')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request('/api/agents/inventory', { headers: cookie }, { env })
    expect(res.status).toBe(200)
    const body = await json<{
      units: { id: string; kind: string; tools: { name: string }[]; agents: { key: string }[] }[]
      surfaces: { chat: { tier: string } }
      trifectaEnforcement: string
    }>(res)
    expect(body.units[0]).toMatchObject({ id: 'core', kind: 'core' })
    expect(body.units[0]?.tools.map(t => t.name)).toContain('search_knowledge')
    expect(body.units.flatMap(u => u.agents.map(a => a.key))).toContain(FIXTURE_AGENT)
    expect(body.trifectaEnforcement).toBe('refuse')

    const member = await createTestTenantWithUser(db, 'member')
    const memberCookie = sessionCookieHeader(
      await createTestSession(db, member.user.id, member.tenant.id)
    )
    const refused = await request('/api/agents/inventory', { headers: memberCookie }, { env })
    expect(refused.status).toBe(403)
  })
})
