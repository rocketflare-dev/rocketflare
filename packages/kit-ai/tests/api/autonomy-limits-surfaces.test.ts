/**
 * An organisation's autonomy limit on a unit reaches the surfaces with no agent behind them. Chat
 * and the MCP server cannot ask a person, so under `approve` or `suggest` a write or egress tool
 * of the limited unit is refused at call time, its handler never run: chat's model reads a typed
 * `autonomy_limited` result, an MCP client gets a 403 `autonomy_limited` tool error (logged in the
 * call log). Reads are untouched, other units are untouched, and another organisation's limit
 * changes nothing here. The tools arrive the way a real one would, from a plugin.
 */

import { conversationSchema } from '@rocketflare/kit-contracts/ai/chat'
import type { MaxAutonomy } from '@rocketflare/kit-contracts/ai/governance'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { aguiFrames, FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { callMcpTool } from '@rocketflare/kit-testkit/fixtures/mcp'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { autonomyLimits, mcpToolCalls } from '@/db/schema'
import type { AnyServerPlugin } from '@/plugins/server'
import { overrideResolveChatForTests } from '../../src/models/internal/resolve'
import type { Tool } from '../../src/tool-loop/agent-loop'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const LIMITED = 'limited-fixture'
const OTHER = 'other-fixture'

const handlers = {
  write: vi.fn(async () => JSON.stringify({ saved: true })),
  send: vi.fn(async () => JSON.stringify({ sent: true })),
  read: vi.fn(async () => JSON.stringify({ items: [] })),
  otherWrite: vi.fn(async () => JSON.stringify({ saved: true })),
}
const state: { client: FakeChatClient | null } = { client: null }

const schema = z.object({})
const limitedTools: Tool[] = [
  {
    name: 'limited_write',
    description: 'Save a record',
    schema,
    handler: handlers.write,
    sideEffects: true,
    egress: false,
  },
  {
    name: 'limited_send',
    description: 'Send a message out',
    schema,
    handler: handlers.send,
    egress: true,
    // Answers the trifecta (chat also holds the knowledge tools), so only the limit refuses it.
    egressAccepted: 'sends to the organisation’s own contracted endpoint',
  },
  {
    name: 'limited_read',
    description: 'Read records',
    schema,
    handler: handlers.read,
    egress: false,
  },
]
const otherTools: Tool[] = [
  {
    name: 'other_write',
    description: 'Save another record',
    schema,
    handler: handlers.otherWrite,
    sideEffects: true,
    egress: false,
  },
]

withServerPlugins([
  { shared: { id: LIMITED, label: 'Limited' }, tools: () => limitedTools },
  { shared: { id: OTHER, label: 'Other' }, tools: () => otherTools },
] as unknown as AnyServerPlugin[])

overrideResolveChatForTests(async () => ({
  client: state.client as FakeChatClient,
  provider: 'anthropic_compatible',
  model: 'fake-model',
  source: 'tenant',
  billedToPlatform: false,
  maxOutputTokens: 2048,
}))

const db = setupTestDatabase()

afterEach(() => {
  state.client = null
  vi.clearAllMocks()
})

async function limit(tenantId: string, key: string, maxAutonomy: MaxAutonomy) {
  await db.insert(autonomyLimits).values({ tenantId, scope: 'domain', key, maxAutonomy })
}

async function chatTurn(maxAutonomy: MaxAutonomy | null, toolNames: string[]) {
  const env = createTestEnv()
  const { user, tenant } = await createTestTenantWithUser(db, 'admin')
  if (maxAutonomy) await limit(tenant.id, LIMITED, maxAutonomy)
  const headers = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  const created = await request('/api/chat/conversations', { method: 'POST', headers }, { env })
  const conversation = conversationSchema.parse(await json(created))
  state.client = new FakeChatClient(
    [
      { toolUses: toolNames.map((name, i) => ({ id: `c${i}`, name, input: {} })) },
      { text: 'Done.' },
    ],
    'anthropic_compatible'
  )
  const res = await request(
    `/api/chat/conversations/${conversation.id}/messages`,
    { method: 'POST', headers },
    { env, json: { content: 'hello' } }
  )
  expect(res.status).toBe(200)
  const frames = await aguiFrames(res)
  const results = new Map<string, string>()
  for (const f of frames) {
    if (f.type === 'TOOL_CALL_RESULT') {
      const id = String((f as { toolCallId?: string }).toolCallId)
      results.set(toolNames[Number(id.slice(1))] ?? id, String((f as { content?: string }).content))
    }
  }
  return { results, tenant }
}

describe('autonomy limits in chat', () => {
  it.each(['approve', 'suggest'] as const)(
    'under %s, refuses the unit’s write and egress tools with a typed result',
    async maxAutonomy => {
      const { results } = await chatTurn(maxAutonomy, [
        'limited_write',
        'limited_send',
        'limited_read',
        'other_write',
      ])
      expect(handlers.write).not.toHaveBeenCalled()
      expect(handlers.send).not.toHaveBeenCalled()
      for (const name of ['limited_write', 'limited_send']) {
        const answer = JSON.parse(results.get(name) ?? 'null')
        expect(answer).toMatchObject({
          error: 'autonomy_limited',
          tool: name,
          unit: LIMITED,
          maxAutonomy,
        })
        expect(answer.message).toContain(name)
      }
      // Reads, and other units' tools, run as before.
      expect(handlers.read).toHaveBeenCalledOnce()
      expect(handlers.otherWrite).toHaveBeenCalledOnce()
    }
  )

  it('still offers the limited tools, so the refusal is said rather than a silent absence', async () => {
    await chatTurn('approve', [])
    const offered = (state.client?.calls[0]?.tools ?? []).map(t => t.name)
    expect(offered).toEqual(expect.arrayContaining(['limited_write', 'limited_send']))
  })

  it('runs every tool with no limit, and another organisation’s limit changes nothing', async () => {
    const other = await createTestTenantWithUser(db, 'admin')
    await limit(other.tenant.id, LIMITED, 'suggest')
    await chatTurn(null, ['limited_write', 'limited_send'])
    expect(handlers.write).toHaveBeenCalledOnce()
    expect(handlers.send).toHaveBeenCalledOnce()
  })
})

describe('autonomy limits over MCP', () => {
  it.each(['approve', 'suggest'] as const)(
    'under %s, answers a write tool with a 403 autonomy_limited tool error',
    async maxAutonomy => {
      const { user, tenant } = await createTestTenantWithUser(db, 'admin')
      await limit(tenant.id, LIMITED, maxAutonomy)
      const result = await callMcpTool(db, 'limited_write', { as: user.id, tenant: tenant.id })
      expect(result.listed).toBe(true)
      expect(result.isError).toBe(true)
      expect(result.json).toMatchObject({ error: 'autonomy_limited' })
      expect(handlers.write).not.toHaveBeenCalled()
      const [logged] = await db
        .select()
        .from(mcpToolCalls)
        .where(eq(mcpToolCalls.tenantId, tenant.id))
      expect(logged).toMatchObject({
        tool: 'limited_write',
        outcome: 'error',
        code: 'autonomy_limited',
      })
    }
  )

  it('refuses an egress tool too, and leaves reads and other units alone', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'admin')
    await limit(tenant.id, LIMITED, 'approve')
    const send = await callMcpTool(db, 'limited_send', { as: user.id, tenant: tenant.id })
    expect(send.isError).toBe(true)
    expect(handlers.send).not.toHaveBeenCalled()
    const read = await callMcpTool(db, 'limited_read', { as: user.id, tenant: tenant.id })
    expect(read.isError).toBe(false)
    expect(handlers.read).toHaveBeenCalledOnce()
    const other = await callMcpTool(db, 'other_write', { as: user.id, tenant: tenant.id })
    expect(other.isError).toBe(false)
    expect(handlers.otherWrite).toHaveBeenCalledOnce()
  })

  it('runs the write tool with no limit', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'admin')
    const result = await callMcpTool(db, 'limited_write', { as: user.id, tenant: tenant.id })
    expect(result.isError).toBe(false)
    expect(handlers.write).toHaveBeenCalledOnce()
  })
})
