// @vitest-fixture-agents
/**
 * `AgentToolContext.actor` — who a unit's tools act for — on every context the kit builds for tools
 * that run: the chatting person, the MCP client's person, and an agent run's actor (its requester
 * while their grant holds, else its unit). A plugin reads it as `toolCtx(ctx).actor`.
 */

import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { agentRuns } from '@kit-app/db/schema'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import type { AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import { claimStep, executeRun } from '@rocketflare/kit-agents/runtime/internal/runtime'
import { conversationSchema } from '@rocketflare/kit-contracts/ai/chat'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import {
  createTestEnv,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { agentRunStarter } from '@rocketflare/kit-sdk/agent-runs'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { connectMcp, enableMcp, mcpClient, mcpTestEnv } from '@rocketflare/kit-testkit/fixtures/mcp'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { AgentToolContext } from '../../src/knowledge/tools'
import { AiNotConfiguredError } from '../../src/models/internal/errors'
import { overrideResolveChatForTests } from '../../src/models/internal/resolve'

const state: { client: FakeChatClient | null; built: AgentToolContext[] } = {
  client: null,
  built: [],
}

overrideResolveChatForTests(async () => {
  if (!state.client) throw new AiNotConfiguredError('chat')
  return {
    client: state.client,
    provider: 'anthropic_compatible',
    model: 'fake-model',
    source: 'tenant',
    maxOutputTokens: 2048,
    billedToPlatform: false,
  }
})
// Records the context every tool is built from: the one a plugin's tools are handed.
withServerPlugins([
  {
    shared: { id: 'tool-actor-fixture', label: 'Tool actor' },
    tools: (ctx: AgentToolContext) => {
      state.built.push(ctx)
      return []
    },
  },
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()
const originalAgent = AGENTS[FIXTURE_AGENT]

const logger = () => {
  const noop = () => undefined
  const l = { info: noop, warn: noop, error: noop, debug: noop, child: () => l }
  return l as unknown as Logger
}

beforeEach(() => {
  state.client = new FakeChatClient([{ text: 'Done.' }])
  state.built = []
  AGENTS[FIXTURE_AGENT] = {
    meta: {
      ...originalAgent.meta,
      exclusive: false,
      inputSchema: z.object({ text: z.string() }),
      outputSchema: z.any(),
    },
    run: async () => ({}),
  } as AnyAgentDefinition
})
afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalAgent
})

const lastActor = () => state.built.at(-1)?.actor

async function member() {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  return {
    user,
    tenant,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
}

async function execute(env: TestEnv, runId: string, tenantId: string) {
  expect(
    await claimStep(db, testPlatform(env), logger(), { runId, tenantId }, { roles: kitRoles })
  ).toBe(true)
  await executeRun(
    db,
    loadConfig(env),
    env,
    logger(),
    { runId, tenantId },
    {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      agents: agentDirectory,
    }
  )
}

describe('the actor tools are built with', () => {
  it('chat: the signed-in person', async () => {
    const env = createTestEnv()
    const { user, tenant, cookie } = await member()
    const created = await request(
      '/api/chat/conversations',
      { method: 'POST', headers: cookie },
      { env }
    )
    const { id } = conversationSchema.parse(await json(created))
    const res = await request(
      `/api/chat/conversations/${id}/messages`,
      { method: 'POST', headers: cookie },
      { env, json: { content: 'Hello' } }
    )
    expect(res.status).toBe(200)
    await res.text()
    expect(lastActor()).toMatchObject({
      kind: 'person',
      via: 'session',
      userId: user.id,
      tenantId: tenant.id,
    })
  })

  it('MCP: the client’s person', async () => {
    const env = mcpTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    await enableMcp(db, tenant.id, user.id)
    const { accessToken } = await connectMcp(db, env, { tenantId: tenant.id, userId: user.id })
    const client = await mcpClient(env, accessToken)
    await client.listTools()
    await client.close()
    expect(lastActor()).toMatchObject({ kind: 'person', via: 'mcp', userId: user.id })
  })

  it('an agent run a person requested: that person, re-derived at execute time', async () => {
    const env = createTestEnv()
    const { user, tenant, cookie } = await member()
    const res = await request(
      '/api/agents/runs',
      { method: 'POST', headers: cookie },
      { env, json: { agentKey: FIXTURE_AGENT, input: { text: 'Go' } } }
    )
    expect(res.status).toBe(202)
    const { id } = await json<{ id: string }>(res)
    await execute(env, id, tenant.id)
    expect(lastActor()).toMatchObject({ kind: 'person', via: 'runRequester', userId: user.id })
  })

  it('an agent run nobody requested: the run’s unit', async () => {
    const env = createTestEnv()
    const { tenant } = await member()
    const start = agentRunStarter({
      units: testHost.units,
      contracts: testHost.contracts,
      actor: systemActor(KIT_UNIT_IDS.core),
      db,
      config: loadConfig(env),
      env,
      logger: logger(),
      platform: testPlatform(env),
    })
    const { runId } = await start({
      agentKey: FIXTURE_AGENT,
      tenantId: tenant.id,
      input: { text: 'Go' },
    })
    await execute(env, runId, tenant.id)
    const [row] = await db.select().from(agentRuns).where(eq(agentRuns.id, runId))
    // The fixture agent belongs to the fixture unit; a core agent's would be `kit:agents`.
    expect(row?.domain).not.toBe(CORE_UNIT_ID)
    expect(lastActor()).toMatchObject({ kind: 'system', unit: row?.domain })
    expect(lastActor()).not.toHaveProperty('onBehalfOf')
  })
})
