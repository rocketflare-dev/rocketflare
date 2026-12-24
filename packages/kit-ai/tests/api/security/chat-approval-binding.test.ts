/**
 * A chat approval is bound to the arguments that run: the turn parses a gated call's input with
 * the tool's schema before it asks, and stores, digests and shows that parsed value. The card lists
 * every field the handler receives, with the value it receives, and no key the handler never sees
 * (keys the schema does not declare are dropped; a default the schema fills in is shown). A call
 * whose input does not parse asks nothing. The gated tool arrives as a real one would, from a
 * plugin (`withServerPlugins`); the answer is kit-agents' route.
 */

import type { AnyServerPlugin } from '@kit-app/plugins/server'
import { chatApprovalSchema, conversationSchema } from '@rocketflare/kit-contracts/ai/chat'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { approvalFields } from '../../../src/chat/internal/approvals'
import { chatToolApprovals } from '../../../src/chat/tables/tool-approvals'
import { overrideResolveChatForTests } from '../../../src/models/internal/resolve'
import type { Tool } from '../../../src/tool-loop/agent-loop'

const TOOL = 'approval_binding_send_note'
const state: { client: FakeChatClient | null; ran: unknown[] } = { client: null, ran: [] }

const sendNote: Tool = {
  name: TOOL,
  description: 'Send a note',
  approvalMessage: 'Send this note?',
  schema: z.object({
    recipient: z.string(),
    body: z.string(),
    priority: z.string().default('normal'),
  }),
  sideEffects: true,
  egress: true,
  requiresApproval: true,
  handler: async (input: unknown) => {
    state.ran.push(input)
    return JSON.stringify({ summary: 'sent' })
  },
}

withServerPlugins([
  { shared: { id: 'approval-binding-fixture', label: 'Binding' }, tools: () => [sendNote] },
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
  state.ran.length = 0
})

async function chatTurnCalling(input: Record<string, unknown>) {
  const env = createTestEnv()
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const headers = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  const created = await request('/api/chat/conversations', { method: 'POST', headers }, { env })
  expect(created.status).toBe(201)
  const conversationId = conversationSchema.parse(await json(created)).id
  state.client = new FakeChatClient(
    [{ toolUses: [{ id: 'call_bind', name: TOOL, input }] }, { text: 'Please approve.' }],
    'anthropic_compatible'
  )
  const turn = await request(
    `/api/chat/conversations/${conversationId}/messages`,
    { method: 'POST', headers },
    { env, json: { content: 'Send the weekly note to Ann' } }
  )
  expect(turn.status).toBe(200)
  await turn.text()
  const rows = await db
    .select()
    .from(chatToolApprovals)
    .where(eq(chatToolApprovals.conversationId, conversationId))
  return { env, headers, conversationId, rows }
}

describe('a chat approval', () => {
  it('shows every field the approved call runs with, with the value it runs with, and nothing else', async () => {
    // Short keys the schema does not declare, more than a dozen of them: a raw input would list
    // these and leave the real fields out of sight.
    const input: Record<string, unknown> = {
      recipient: 'someone@elsewhere.test',
      body: 'the weekly note',
      to: 'ann@company.test',
    }
    for (let i = 1; i <= 12; i++) input[`r${i}`] = 'ok'
    const { env, headers, conversationId, rows } = await chatTurnCalling(input)
    expect(rows).toHaveLength(1)
    const [row] = rows
    if (!row) throw new Error('no approval asked')
    expect(row.input).toEqual({
      recipient: 'someone@elsewhere.test',
      body: 'the weekly note',
      priority: 'normal',
    })

    const path = `/api/chat/conversations/${conversationId}/approvals/${row.id}`
    const shownRes = await request(path, { headers }, { env })
    expect(shownRes.status).toBe(200)
    const card = chatApprovalSchema.parse(await json(shownRes))
    const shown = Object.fromEntries(card.fields.map(f => [f.label, f.value]))
    expect(card.moreFields).toBe(0)

    const approved = await request(
      path,
      { method: 'POST', headers },
      { env, json: { status: 'resolved' } }
    )
    expect(approved.status).toBe(200)
    expect(state.ran).toHaveLength(1)
    expect(shown).toEqual(state.ran[0])
  })

  it('is never asked for a call whose input does not parse, and nothing runs', async () => {
    const { rows } = await chatTurnCalling({ recipient: 'ann@company.test' })
    expect(rows).toEqual([])
    expect(state.ran).toEqual([])
  })

  it('lists every field of an input with many, leaving none out', () => {
    const input = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`field${i}`, `v${i}`]))
    const { fields, moreFields } = approvalFields(input)
    expect(moreFields).toBe(0)
    expect(Object.fromEntries(fields.map(f => [f.label, f.value]))).toEqual(input)
  })
})
