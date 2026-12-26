/**
 * A chat turn never runs a gated tool's handler: a tool that declares an approval gate
 * (`requiresApproval`, or `requiresApprovalWhen` answering yes) is offered, and its call is stored
 * as an ask the person answers later (the answer: kit-agents' `chat-approvals.test.ts`). The gated
 * tools arrive the way a real one would, from a plugin (`withServerPlugins`).
 */

import type { AnyServerPlugin } from '@kit-app/plugins/server'
import { conversationSchema } from '@rocketflare/kit-contracts/ai/chat'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { aguiFrames, FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { overrideResolveChatForTests } from '../../../src/models/internal/resolve'
import type { Tool } from '../../../src/tool-loop/agent-loop'
import { ToolAsks } from '../../../src/tool-loop/internal/question'

const handlers = {
  always: vi.fn(async () => 'written'),
  conditional: vi.fn(async () => 'written'),
  open: vi.fn(async () => 'read'),
}
const state: { client: FakeChatClient | null } = { client: null }

const schema = z.object({ value: z.string() })
const gatedTools: Tool<{ value: string }>[] = [
  {
    name: 'gated_write',
    description: 'A write a person must approve',
    schema,
    handler: handlers.always,
    egress: false,
    requiresApproval: true,
  },
  {
    name: 'conditionally_gated_write',
    description: 'A write a person must approve for some inputs',
    schema,
    handler: handlers.conditional,
    egress: false,
    requiresApprovalWhen: () => true,
  },
  { name: 'open_read', description: 'A read', schema, handler: handlers.open, egress: false },
  {
    name: 'service_asks',
    description: 'A write whose service asks the person itself',
    schema,
    async handler() {
      throw new ToolAsks({
        shown: { title: 'Go on?', text: 'x', choices: [{ value: 'y', label: 'Yes' }] },
        resume: 'SECRET-RESUME',
      })
    },
    egress: false,
  },
]

withServerPlugins([
  { shared: { id: 'gates-fixture', label: 'Gates' }, tools: () => gatedTools as Tool[] },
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

async function adminChat() {
  const env = createTestEnv()
  const { user, tenant } = await createTestTenantWithUser(db, 'admin')
  const headers = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  const created = await request('/api/chat/conversations', { method: 'POST', headers }, { env })
  expect(created.status).toBe(201)
  const conversation = conversationSchema.parse(await json(created))
  return { env, headers, conversation }
}

async function send(ctx: Awaited<ReturnType<typeof adminChat>>) {
  const res = await request(
    `/api/chat/conversations/${ctx.conversation.id}/messages`,
    { method: 'POST', headers: ctx.headers },
    { env: ctx.env, json: { content: 'hello' } }
  )
  expect(res.status).toBe(200)
  return aguiFrames(res)
}

describe('approval-gated tools in chat', () => {
  it('offers the model the tools that declare an approval gate, beside the others', async () => {
    state.client = new FakeChatClient([{ text: 'Hello.' }], 'anthropic_compatible')
    await send(await adminChat())
    const offered = (state.client.calls[0]?.tools ?? []).map(t => t.name)
    expect(offered).toContain('open_read')
    expect(offered).toContain('search_knowledge')
    expect(offered).toContain('gated_write')
    expect(offered).toContain('conditionally_gated_write')
  })

  it('never runs the handler of a gated tool in the turn: the call waits for the person', async () => {
    state.client = new FakeChatClient(
      [
        {
          toolUses: [
            { id: 'c1', name: 'gated_write', input: { value: 'x' } },
            { id: 'c2', name: 'conditionally_gated_write', input: { value: 'x' } },
            { id: 'c3', name: 'open_read', input: { value: 'x' } },
          ],
        },
        { text: 'Done.' },
      ],
      'anthropic_compatible'
    )
    const frames = await send(await adminChat())
    expect(handlers.always).not.toHaveBeenCalled()
    expect(handlers.conditional).not.toHaveBeenCalled()
    expect(handlers.open).toHaveBeenCalledOnce()
    const results = frames.filter(f => f.type === 'TOOL_CALL_RESULT') as { content: string }[]
    expect(results).toHaveLength(3)
    expect(results.slice(0, 2).map(r => JSON.parse(r.content).status)).toEqual([
      'awaiting_approval',
      'awaiting_approval',
    ])
  })

  it('shows one card, the service’s question, for an ungated tool whose service asks', async () => {
    state.client = new FakeChatClient(
      [
        { toolUses: [{ id: 'c1', name: 'service_asks', input: { value: 'x' } }] },
        { text: 'Waiting.' },
      ],
      'anthropic_compatible'
    )
    const ctx = await adminChat()
    const text = JSON.stringify(await send(ctx))
    const ids = new Set([...text.matchAll(/"approvalId":"([0-9a-f-]{36})"/g)].map(m => m[1]))
    expect(ids.size).toBe(1)
    const res = await request(
      `/api/chat/conversations/${ctx.conversation.id}/approvals/${[...ids][0]}`,
      { headers: ctx.headers },
      { env: ctx.env }
    )
    const ask = await json(res)
    expect(ask).toMatchObject({
      status: 'pending',
      question: { title: 'Go on?', choices: [{ value: 'y', label: 'Yes' }] },
    })
    expect(text + JSON.stringify(ask)).not.toContain('SECRET-RESUME')
  })
})
