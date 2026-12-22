/**
 * Chat asks a person before a gated tool call runs (`chat_tool_approvals`, `answerChatApproval`),
 * over the fixture app's real routes. The gated tools arrive the way a real one would, from a
 * plugin (`withServerPlugins`); the model is scripted (`scriptChatClient`).
 *
 * - R1 the foundation: a gated tool is offered in chat, its call shows a card and never runs in
 *   the turn; Approve runs it once, as the person, and the next turn reads the outcome; Cancel never
 *   runs it and the model is told; expiry, a later message, a second answer, a swapped input and a
 *   tool the organisation withdrew or limited are all refused with nothing run.
 * - R2 manageable: the card's read says what will be sent (capped, secrets hidden) and the outcome;
 *   only the person asked, in their own organisation, can read or answer it.
 * - R3 who it ran as: one `tool.called` row naming the person and the approval, and a trace naming
 *   who asked and who approved.
 */
import {
  aiSpans,
  auditEvents,
  autonomyLimits,
  chatToolApprovals,
  messages,
} from '@kit-app/db/schema'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { chatApprovalSchema, conversationSchema } from '@rocketflare/kit-contracts/ai/chat'
import {
  createTestEnv,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  aguiFrames,
  customEvents,
  FakeChatClient,
  type FakeScript,
  scriptChatClient,
} from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { callMcpTool, mcpTestEnv } from '@rocketflare/kit-testkit/fixtures/mcp'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

const UNIT = 'approve-fixture'
const CARD = `${UNIT}.approve-tool-call`

interface Ran {
  tool: string
  input: unknown
  requester: string | null
}
const state: { client: FakeChatClient | null; withdrawn: boolean; ran: Ran[] } = {
  client: null,
  withdrawn: false,
  ran: [],
}

const noteSchema = z.object({ note: z.string(), apiKey: z.string().optional() })

function fixtureTools(ctx: AgentToolContext): Tool[] {
  if (state.withdrawn) return []
  const run = (tool: string) => async (input: unknown) => {
    state.ran.push({ tool, input, requester: ctx.requester?.userId ?? null })
    return JSON.stringify({ sent: true })
  }
  return [
    {
      name: 'approve_fixture_send',
      description: 'Send a note out',
      label: 'Sending a note',
      approvalMessage: 'Send this note?',
      schema: noteSchema,
      sideEffects: true,
      egress: true,
      requiresApproval: true,
      handler: run('approve_fixture_send'),
    },
    {
      name: 'approve_fixture_maybe',
      description: 'Save a note; asks only for some',
      schema: noteSchema,
      sideEffects: true,
      egress: false,
      requiresApprovalWhen: (input: { note: string }) => input.note === 'ask',
      handler: run('approve_fixture_maybe'),
    } as Tool,
    {
      name: 'approve_fixture_read',
      description: 'Count notes',
      schema: z.object({}),
      egress: false,
      readsContent: false,
      handler: async () => JSON.stringify({ count: 0 }),
    },
  ] as Tool[]
}

withServerPlugins([
  { shared: { id: UNIT, label: 'Approve fixture' }, tools: fixtureTools },
] as unknown as AnyServerPlugin[])

scriptChatClient(() => state.client)

const db = setupTestDatabase()

beforeEach(() => {
  state.client = null
  state.withdrawn = false
  state.ran = []
})
afterEach(() => {
  state.client = null
})

function script(turns: FakeScript) {
  state.client = new FakeChatClient(turns, 'anthropic_compatible')
  return state.client
}

interface Person {
  userId: string
  tenantId: string
  headers: Record<string, string>
}

async function person(role: 'owner' | 'admin' | 'member' = 'member'): Promise<Person> {
  const { user, tenant } = await createTestTenantWithUser(db, role)
  return {
    userId: user.id,
    tenantId: tenant.id,
    headers: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
}

async function colleague(of: Person): Promise<Person> {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, of.tenantId, 'admin')
  return {
    userId: user.id,
    tenantId: of.tenantId,
    headers: sessionCookieHeader(await createTestSession(db, user.id, of.tenantId)),
  }
}

async function conversation(p: Person, env: TestEnv): Promise<string> {
  // A conversation is created on the model chat resolves to now.
  state.client ??= new FakeChatClient([{ text: 'Hello.' }], 'anthropic_compatible')
  const res = await request(
    '/api/chat/conversations',
    { method: 'POST', headers: p.headers },
    { env }
  )
  expect(res.status).toBe(201)
  return conversationSchema.parse(await json(res)).id
}

async function say(p: Person, env: TestEnv, id: string, content = 'Please send it') {
  const res = await request(
    `/api/chat/conversations/${id}/messages`,
    { method: 'POST', headers: p.headers },
    { env, json: { content } }
  )
  expect(res.status).toBe(200)
  return aguiFrames(res)
}

/** A turn where the model calls `approve_fixture_send` once, and the approval it asked for. */
async function asked(p: Person, input: object = { note: 'hello' }) {
  const env = createTestEnv()
  const id = await conversation(p, env)
  script([
    { toolUses: [{ id: 'call_1', name: 'approve_fixture_send', input }] },
    { text: 'I asked you to approve it.' },
  ])
  const frames = await say(p, env, id)
  const [row] = await db
    .select()
    .from(chatToolApprovals)
    .where(eq(chatToolApprovals.conversationId, id))
  if (!row) throw new Error('no approval asked')
  return { env, id, frames, approval: row }
}

const url = (id: string, approvalId: string) =>
  `/api/chat/conversations/${id}/approvals/${approvalId}`

function answer(
  p: Person,
  env: TestEnv,
  id: string,
  approvalId: string,
  body: object = { status: 'resolved' }
) {
  return request(url(id, approvalId), { method: 'POST', headers: p.headers }, { env, json: body })
}

const read = (p: Person, env: TestEnv, id: string, approvalId: string) =>
  request(url(id, approvalId), { headers: p.headers }, { env })

async function errorCode(res: Response) {
  return ((await json(res)) as { code?: string; details?: { reason?: string } }) ?? {}
}

describe('R1 chat asks a person before a gated tool call runs', () => {
  it('R1 a gated tool in chat is offered, its call yields the approval card, and it does not run', async () => {
    const p = await person()
    const { id, frames, approval } = await asked(p)
    const offered = (state.client?.calls[0]?.tools ?? []).map(t => t.name)
    expect(offered).toContain('approve_fixture_send')
    expect(offered).toContain('approve_fixture_maybe')
    expect(state.ran).toEqual([])
    expect(customEvents(frames)).toContainEqual({ name: CARD, value: { approvalId: approval.id } })
    const result = frames.find(f => f.type === 'TOOL_CALL_RESULT') as { content: string }
    expect(JSON.parse(result.content)).toMatchObject({ status: 'awaiting_approval' })
    expect(approval).toMatchObject({
      status: 'pending',
      toolName: 'approve_fixture_send',
      requestedByUserId: p.userId,
      reason: 'tool_call',
      message: 'Send this note?',
      unit: UNIT,
      input: { note: 'hello' },
    })
    expect(approval.expiresAt.getTime() - approval.createdAt.getTime()).toBeGreaterThan(60_000)
    // The card is kept on the turn, so a reloaded thread shows it again.
    const [assistant] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, id), eq(messages.role, 'assistant')))
    expect(assistant?.toolCalls?.[0]?.cards).toEqual([
      { name: CARD, value: { approvalId: approval.id } },
    ])
  })

  it('R1 requiresApprovalWhen asks only for the calls it names; the others run in the turn', async () => {
    const p = await person()
    const env = createTestEnv()
    const id = await conversation(p, env)
    script([
      {
        toolUses: [
          { id: 'a', name: 'approve_fixture_maybe', input: { note: 'ask' } },
          { id: 'b', name: 'approve_fixture_maybe', input: { note: 'just do it' } },
        ],
      },
      { text: 'Done.' },
    ])
    await say(p, env, id)
    expect(state.ran).toEqual([
      { tool: 'approve_fixture_maybe', input: { note: 'just do it' }, requester: p.userId },
    ])
    const rows = await db
      .select()
      .from(chatToolApprovals)
      .where(eq(chatToolApprovals.conversationId, id))
    expect(rows.map(r => r.toolCallId)).toEqual(['a'])
  })

  it('R1 Approve runs it once, as the person, and the next turn reads its result', async () => {
    const p = await person()
    const { env, id, approval } = await asked(p)
    const res = await answer(p, env, id, approval.id)
    expect(res.status).toBe(200)
    expect(chatApprovalSchema.parse(await json(res))).toMatchObject({
      status: 'resolved',
      failed: false,
    })
    expect(state.ran).toEqual([
      { tool: 'approve_fixture_send', input: { note: 'hello' }, requester: p.userId },
    ])
    const next = script([{ text: 'It was sent.' }])
    await say(p, env, id, 'Thanks, what happened?')
    const sent = JSON.stringify(next.calls[0]?.messages)
    expect(sent).toContain('The person approved the call to approve_fixture_send')
    expect(sent).toContain('{\\"sent\\":true}')
    expect(state.ran).toHaveLength(1)
  })

  it('R1 a second Approve is a 409, and two at once are one 200 and one 409: the call runs once', async () => {
    const p = await person()
    const { env, id, approval } = await asked(p)
    expect((await answer(p, env, id, approval.id)).status).toBe(200)
    const again = await answer(p, env, id, approval.id)
    expect(again.status).toBe(409)
    expect((await errorCode(again)).code).toBe('approval_not_pending')
    expect(state.ran).toHaveLength(1)

    const second = await asked(p)
    state.ran = []
    const both = await Promise.all([
      answer(p, second.env, second.id, second.approval.id),
      answer(p, second.env, second.id, second.approval.id),
    ])
    expect(both.map(r => r.status).sort()).toEqual([200, 409])
    expect(state.ran).toHaveLength(1)
  })

  it('R1 Cancel means it never runs, and the model is told the person declined', async () => {
    const p = await person()
    const { env, id, approval } = await asked(p)
    const res = await answer(p, env, id, approval.id, { status: 'cancelled' })
    expect(res.status).toBe(200)
    expect(chatApprovalSchema.parse(await json(res)).status).toBe('cancelled')
    expect((await answer(p, env, id, approval.id)).status).toBe(409)
    expect(state.ran).toEqual([])
    const next = script([{ text: 'Understood.' }])
    await say(p, env, id, 'Never mind')
    expect(JSON.stringify(next.calls[0]?.messages)).toContain(
      'The person declined the call to approve_fixture_send'
    )
  })

  it('R1 an expired approval is refused and marked expired', async () => {
    const p = await person()
    const { env, id, approval } = await asked(p)
    await db
      .update(chatToolApprovals)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(chatToolApprovals.id, approval.id))
    const res = await answer(p, env, id, approval.id)
    expect(res.status).toBe(409)
    expect((await errorCode(res)).code).toBe('approval_expired')
    expect(state.ran).toEqual([])
    const [row] = await db
      .select()
      .from(chatToolApprovals)
      .where(eq(chatToolApprovals.id, approval.id))
    expect(row?.status).toBe('expired')
  })

  it('R1 an approval lapses once the person writes again before answering it', async () => {
    const p = await person()
    const { env, id, approval } = await asked(p)
    script([{ text: 'Sure.' }])
    await say(p, env, id, 'Actually, something else')
    const res = await answer(p, env, id, approval.id)
    expect(res.status).toBe(409)
    expect((await errorCode(res)).code).toBe('approval_expired')
    expect(state.ran).toEqual([])
  })

  it('R1 the input approved is the input run: a request cannot carry another, and a changed row is refused', async () => {
    const p = await person()
    const { env, id, approval } = await asked(p)
    const swapped = await answer(p, env, id, approval.id, {
      status: 'resolved',
      input: { note: 'something else' },
    })
    expect(swapped.status).toBe(400)
    await db
      .update(chatToolApprovals)
      .set({ input: { note: 'something else' } })
      .where(eq(chatToolApprovals.id, approval.id))
    const res = await answer(p, env, id, approval.id)
    expect(res.status).toBe(409)
    expect(await errorCode(res)).toMatchObject({
      code: 'approval_unavailable',
      details: { reason: 'input_changed' },
    })
    expect(state.ran).toEqual([])
  })

  it('R1 approving rebuilds the tool for the person: one no longer offered is refused, nothing run', async () => {
    const p = await person()
    const { env, id, approval } = await asked(p)
    state.withdrawn = true
    const res = await answer(p, env, id, approval.id)
    expect(res.status).toBe(409)
    expect(await errorCode(res)).toMatchObject({
      code: 'approval_unavailable',
      details: { reason: 'not_offered' },
    })
    expect(state.ran).toEqual([])
    // Left pending: the organisation's change is not the person's answer.
    state.withdrawn = false
    expect((await answer(p, env, id, approval.id)).status).toBe(200)
  })

  it('R1 approving re-checks the organisation’s autonomy limit: suggest refuses, approve lets an always-asking tool run', async () => {
    const p = await person()
    const { env, id, approval } = await asked(p)
    await db
      .insert(autonomyLimits)
      .values({ tenantId: p.tenantId, scope: 'domain', key: UNIT, maxAutonomy: 'suggest' })
    const res = await answer(p, env, id, approval.id)
    expect(res.status).toBe(409)
    expect(await errorCode(res)).toMatchObject({ details: { reason: 'not_offered' } })
    expect(state.ran).toEqual([])
    await db
      .update(autonomyLimits)
      .set({ maxAutonomy: 'approve' })
      .where(eq(autonomyLimits.tenantId, p.tenantId))
    expect((await answer(p, env, id, approval.id)).status).toBe(200)
    expect(state.ran).toHaveLength(1)
  })
  it('R1 MCP still never offers a gated tool: there is nobody to ask', async () => {
    const p = await person()
    const env = mcpTestEnv({ FEATURES_ENABLED: 'mcp' })
    const opts = { as: p.userId, tenant: p.tenantId, env, args: { note: 'hello' } }
    expect((await callMcpTool(db as never, 'approve_fixture_send', opts)).listed).toBe(false)
    expect((await callMcpTool(db as never, 'approve_fixture_maybe', opts)).listed).toBe(false)
    // The same plugin's ungated tool is listed: the gate, not the door, keeps the others off.
    expect(
      (await callMcpTool(db as never, 'approve_fixture_read', { ...opts, args: {} })).listed
    ).toBe(true)
    expect(state.ran).toEqual([])
  })
})

describe('R2 an approval is manageable: what it sends, and who may answer it', () => {
  it('R2 the card’s read shows what will be sent, capped, a secret never shown, and the outcome once answered', async () => {
    const p = await person()
    const long = 'x'.repeat(1000)
    const { env, id, approval } = await asked(p, { note: long, apiKey: 'sk-live-abcdef' })
    const res = await read(p, env, id, approval.id)
    expect(res.status).toBe(200)
    const shown = chatApprovalSchema.parse(await json(res))
    expect(shown).toMatchObject({ status: 'pending', message: 'Send this note?', moreFields: 0 })
    const byLabel = new Map(shown.fields.map(f => [f.label, f.value]))
    expect(byLabel.get('apiKey')).toBe('(hidden)')
    expect(byLabel.get('note')?.length).toBeLessThan(300)
    expect(JSON.stringify(shown)).not.toContain('sk-live-abcdef')
    await answer(p, env, id, approval.id, { status: 'cancelled' })
    const after = chatApprovalSchema.parse(await json(await read(p, env, id, approval.id)))
    expect(after.status).toBe('cancelled')
    expect(after.answeredAt).not.toBeNull()
  })

  it('R2 another person in the organisation, or another organisation, can neither read nor answer it', async () => {
    const p = await person()
    const { env, id, approval } = await asked(p)
    const sameOrg = await colleague(p)
    const otherOrg = await person('owner')
    for (const who of [sameOrg, otherOrg]) {
      expect((await read(who, env, id, approval.id)).status).toBe(404)
      expect((await answer(who, env, id, approval.id)).status).toBe(404)
      expect((await answer(who, env, id, approval.id, { status: 'cancelled' })).status).toBe(404)
    }
    expect(state.ran).toEqual([])
    const [row] = await db
      .select()
      .from(chatToolApprovals)
      .where(eq(chatToolApprovals.id, approval.id))
    expect(row?.status).toBe('pending')
  })

  it('R2 the same person signed in to another of their organisations can neither read nor answer it', async () => {
    const p = await person()
    const { env, id, approval } = await asked(p)
    const elsewhere = await person('owner')
    await linkUserToTenant(db, p.userId, elsewhere.tenantId, 'owner')
    const there: Person = {
      userId: p.userId,
      tenantId: elsewhere.tenantId,
      headers: sessionCookieHeader(await createTestSession(db, p.userId, elsewhere.tenantId)),
    }
    expect((await read(there, env, id, approval.id)).status).toBe(404)
    expect((await answer(there, env, id, approval.id)).status).toBe(404)
    expect(state.ran).toEqual([])
  })

  it('R2 an approval answered under another conversation of the person’s is not found', async () => {
    const p = await person()
    const { env, approval } = await asked(p)
    const other = await conversation(p, env)
    expect((await answer(p, env, other, approval.id)).status).toBe(404)
    expect(state.ran).toEqual([])
  })
})

describe('R3 who it ran as is always captured', () => {
  it('R3 one tool.called row names the person it ran as and the approval, and a trace names who asked and who approved', async () => {
    const p = await person()
    const { env, id, approval } = await asked(p)
    expect((await answer(p, env, id, approval.id)).status).toBe(200)
    const rows = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, p.tenantId), eq(auditEvents.type, 'tool.called')))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      actorUserId: p.userId,
      runId: null,
      domain: UNIT,
      data: {
        tool: 'approve_fixture_send',
        toolCallId: 'call_1',
        sideEffects: true,
        outcome: 'ok',
        approval: { approvalId: approval.id, approvedByUserId: p.userId, surface: 'chat' },
      },
    })
    expect(rows[0]?.actorKind).toBe('person')
    const spans = await db.select().from(aiSpans).where(eq(aiSpans.tenantId, p.tenantId))
    const root = spans.find(
      s => s.parentSpanId === null && s.attributes['rocketflare.approvalId'] === approval.id
    )
    expect(root).toMatchObject({ conversationId: id, userId: p.userId })
    expect(root?.attributes).toMatchObject({
      'rocketflare.requestedBy': p.userId,
      'rocketflare.approvedBy': p.userId,
    })
    expect(spans.find(s => s.kind === 'tool' && s.parentSpanId === root?.spanId)?.toolName).toBe(
      'approve_fixture_send'
    )
  })
})
