// @vitest-isolate
/**
 * The card a gated tool writes for the person (`Tool.approvalCard`), through the kit's chat: what
 * they read is what the server worked out, never what the model wrote; working it out changes
 * nothing; and what they approve runs only while the card would still say the same.
 */
import { createApp } from '@kit-app/api/index'
import {
  chatToolApprovals,
  groupTypes,
  messages,
  tenantUsers,
  userSessions,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { chatApprovalSchema, conversationSchema } from '@rocketflare/kit-contracts/ai/chat'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient, scriptChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { defineTool, type Tool, type ToolApprovalCard, type ToolCtx, toolCtx } from '../../src/ai'

const UNIT = 'card-fixture'
type Input = { id: string; name: string }
interface State {
  client: FakeChatClient | null
  ran: Input[]
  /** Instead of the fixture's own card. `null`: the tool has none. */
  card: null | undefined | ((ctx: ToolCtx, input: Input) => Promise<ToolApprovalCard>)
  /** What the card does not print. */
  version: number
  /** Runs before the gated call, in the same turn. */
  before: (() => Promise<unknown>) | null
}
const state = {} as State
scriptChatClient(() => state.client)

const nameOf = async (ctx: ToolCtx, id: string) => {
  const mine = and(eq(groupTypes.id, id), eq(groupTypes.tenantId, ctx.tenantId))
  const [row] = await ctx.asPerson().db.select().from(groupTypes).where(mine)
  if (!row) throw new Error('There is no such type. List them first.')
  return row.name
}

function tools(ctx: ToolCtx): Tool[] {
  const card = async (input: Input): Promise<ToolApprovalCard> => {
    if (state.card) return state.card(ctx, input)
    const name = await nameOf(ctx, input.id)
    return {
      title: `Rename “${name}”?`,
      rows: [{ label: 'Name', before: name, after: input.name }],
      undo: 'Rename it back.',
      confirmLabel: 'Rename',
      state: { version: state.version },
    }
  }
  const rename = {
    description: 'Rename a type',
    schema: z.object({ id: z.string(), name: z.string() }),
    egress: false,
    sideEffects: true,
    approvalMessage: 'Rename a type?',
    handler: async (input: Input) => {
      state.ran.push(input)
      await ctx
        .asPerson()
        .db.update(groupTypes)
        .set({ name: input.name })
        .where(and(eq(groupTypes.id, input.id), eq(groupTypes.tenantId, ctx.tenantId)))
      return JSON.stringify({ summary: `Renamed to ${input.name}` })
    },
  }
  return [
    defineTool({
      ...rename,
      name: 'card_rename',
      requiresApproval: true,
      ...(state.card !== null && { approvalCard: card }),
    }),
    // Its author forgot the gate.
    defineTool({ ...rename, name: 'card_ungated', approvalCard: card }),
    defineTool({
      name: 'card_wait',
      description: 'A step',
      schema: z.object({}),
      egress: false,
      handler: async () => {
        await state.before?.()
        return 'ok'
      },
    }),
  ]
}

const app = createApp([
  ...kit.units,
  {
    id: UNIT,
    kind: 'plugin',
    shared: { id: UNIT, label: 'Card fixture' },
    tools: (raw: Parameters<typeof toolCtx>[0]) => tools(toolCtx(raw)),
  },
] as never) as never

const db = setupTestDatabase()
beforeEach(() => {
  Object.assign(state, { client: null, ran: [], card: undefined, version: 1, before: null })
})

type Mode = 'enforce' | 'off'

async function turn(mode: Mode = 'enforce', calls = ['card_rename'], tool = 'New name') {
  const tenant = await createTestTenant(db)
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenant.id, 'owner')
  const headers = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  const [type] = await db
    .insert(groupTypes)
    .values({ tenantId: tenant.id, name: 'A name only the server knows' })
    .returning()
  const id = type?.id as string
  const env = createTestEnv({ TENANT_SCOPE_MODE: mode })
  const at = { env, app }
  const post = { method: 'POST', headers }
  const client = new FakeChatClient(
    [
      ...calls.map((name, i) => ({
        toolUses: [{ id: `call_${i}`, name, input: { id, name: tool } }],
      })),
      { text: 'Done.' },
    ] as never,
    'anthropic_compatible'
  )
  state.client = client
  const made = await request('/api/chat/conversations', post, at)
  const conversation = conversationSchema.parse(await json(made)).id
  const start = async () => {
    const say = { ...at, json: { content: 'Rename it' } }
    const res = await request(`/api/chat/conversations/${conversation}/messages`, post, say)
    expect(res.status).toBe(200)
    await res.text()
  }
  const asks = () =>
    db.select().from(chatToolApprovals).where(eq(chatToolApprovals.conversationId, conversation))
  const path = async () =>
    `/api/chat/conversations/${conversation}/approvals/${(await asks())[0]?.id}`
  return {
    client,
    id,
    userId: user.id,
    tenantId: tenant.id,
    start,
    asks,
    shown: async () =>
      chatApprovalSchema.parse(await json(await request(await path(), { headers }, at))),
    answer: async (status = 'resolved') => {
      const res = await request(await path(), post, { ...at, json: { status } })
      return { status: res.status, body: (await res.json()) as Record<string, unknown> }
    },
    name: async () => (await db.select().from(groupTypes).where(eq(groupTypes.id, id)))[0]?.name,
    /** Everything the model was sent, and every message kept. */
    modelRead: async () =>
      JSON.stringify([
        client.calls,
        await db.select().from(messages).where(eq(messages.conversationId, conversation)),
      ]),
    /** What the model read of the call. */
    result: async () => {
      const [last] = await db
        .select()
        .from(messages)
        .where(and(eq(messages.conversationId, conversation), eq(messages.role, 'assistant')))
      return (last?.toolCalls ?? []).at(-1)
    },
  }
}

describe.each(['enforce', 'off'] as const)('a card, row-level security %s', mode => {
  it('says what the server worked out, and approving runs the call once', async () => {
    const t = await turn(mode)
    await t.start()
    const shown = await t.shown()
    expect(shown.card).toEqual({
      title: 'Rename “A name only the server knows”?',
      rows: [{ label: 'Name', before: 'A name only the server knows', after: 'New name' }],
      undo: 'Rename it back.',
      confirmLabel: 'Rename',
    })
    expect(state.ran).toEqual([])

    const answers = await Promise.all([t.answer(), t.answer()])
    expect(answers.map(a => a.status).sort()).toEqual([200, 409])
    expect(state.ran).toEqual([{ id: t.id, name: 'New name' }])
    expect(await t.name()).toBe('New name')
    const after = await t.shown()
    expect(after).toMatchObject({ status: 'resolved', outcome: 'Renamed to New name' })
    expect(after.card).toEqual(shown.card)
  })

  it('runs nothing when it would now say something else, and says why', async () => {
    const t = await turn(mode)
    await t.start()
    await db.update(groupTypes).set({ name: 'Renamed by another' }).where(eq(groupTypes.id, t.id))
    expect(await t.answer()).toMatchObject({
      status: 409,
      body: { code: 'approval_unavailable', details: { reason: 'card_changed' } },
    })
    expect(state.ran).toEqual([])
    expect((await t.shown()).status).toBe('pending')
  })
})

describe('approving a card', () => {
  it('runs nothing when only the state it does not print has changed', async () => {
    const t = await turn()
    await t.start()
    state.version = 2
    const refused = await t.answer()
    expect(refused.body).toMatchObject({ details: { reason: 'card_changed' } })
    state.version = 1
    expect((await t.answer()).status).toBe(200)
    expect(state.ran).toHaveLength(1)
  })

  it('runs nothing when the card can no longer be made, and passes the reason on', async () => {
    const t = await turn()
    await t.start()
    await db.delete(groupTypes).where(eq(groupTypes.id, t.id))
    const { status, body } = await t.answer()
    expect(status).toBe(409)
    expect(body).toMatchObject({ details: { reason: 'card_refused' } })
    expect(body.error).toContain('There is no such type.')
    expect(state.ran).toEqual([])
  })

  it('runs nothing when the tool gained or lost its card since', async () => {
    const lost = await turn()
    await lost.start()
    state.card = null
    expect((await lost.answer()).body).toMatchObject({ details: { reason: 'card_changed' } })

    const gained = await turn()
    await gained.start()
    expect((await gained.shown()).card).toBeNull()
    state.card = undefined
    expect((await gained.answer()).body).toMatchObject({ details: { reason: 'card_changed' } })
    expect(state.ran).toEqual([])
  })

  it('leaves a tool with no card as it was: its question and its input', async () => {
    state.card = null
    const t = await turn()
    await t.start()
    const shown = await t.shown()
    expect(shown.message).toBe('Rename a type?')
    expect(shown.fields.map(f => f.label).sort()).toEqual(['id', 'name'])
    expect((await t.answer()).status).toBe(200)
  })

  it.each(['resolved', 'cancelled'])('keeps the card from the model, %s', async status => {
    const t = await turn()
    await t.start()
    expect((await t.answer(status)).status).toBe(200)
    const read = await t.modelRead()
    expect(read).toContain('Rename a type?')
    expect(read).not.toContain('only the server knows')
  })
})

describe('making a card', () => {
  const refusals: [string, NonNullable<State['card']>, string][] = [
    [
      'the tool refuses',
      async () => Promise.reject(new Error('Say which one first.')),
      'which one',
    ],
    [
      'it holds more than a person is shown',
      async () => ({ title: 'T', undo: false, rows: [{ label: 'L', value: 'x'.repeat(2_001) }] }),
      'smaller steps',
    ],
    ['it is not a card', async () => ({ title: '', undo: false }), 'is not one'],
    [
      'it holds a part no card has',
      async () => ({ title: 'T', undo: false, html: '<b>' }) as ToolApprovalCard,
      'is not one',
    ],
  ]
  it.each(refusals)('asks nobody when %s, and the model reads why', async (_, card, why) => {
    state.card = card
    const t = await turn()
    await t.start()
    expect(await t.asks()).toEqual([])
    const result = await t.result()
    expect(result).toMatchObject({ isError: true })
    expect(result?.result).toContain(why)
    expect(result).not.toHaveProperty('cards')
  })

  const own = (ctx: ToolCtx) => ({ tenantId: ctx.tenantId, name: 'written by a card' })
  const writes: Record<string, (ctx: ToolCtx) => unknown> = {
    'the person’s database': ctx => ctx.asPerson().db.insert(groupTypes).values(own(ctx)),
    'the tool’s own database': ctx => ctx.db.insert(groupTypes).values(own(ctx)),
    'the tool’s own store': ctx =>
      ctx.storage().put(`tenants/${ctx.tenantId}/x`, 'x', { contentType: 'text/plain' }),
    'an event': ctx => ctx.asPerson().emit('kit.member.left' as never, {} as never),
    'a live refresh': ctx => ctx.asPerson().nudge('Group' as never),
  }
  it.each(Object.entries(writes))('changes nothing through %s', async (_, write) => {
    state.card = async ctx => {
      await write(ctx)
      return { title: 'Written', undo: false }
    }
    const t = await turn()
    await t.start()
    expect(await t.asks()).toEqual([])
    expect((await t.result())?.result).toContain('may only read')
    const all = await db.select().from(groupTypes).where(eq(groupTypes.tenantId, t.tenantId))
    expect(all).toHaveLength(1)
  })

  it('tells the model nothing of a database error', async () => {
    state.card = async ctx => {
      await ctx.db.select().from(groupTypes).where(eq(groupTypes.id, 'not-a-uuid'))
      return { title: 'T', undo: false }
    }
    const t = await turn()
    await t.start()
    expect((await t.result())?.result).toBe('card_rename could not work out what it would do.')
  })

  it('is for the person as they are at that call', async () => {
    const t = await turn('enforce', ['card_wait', 'card_rename'])
    state.before = () => db.delete(tenantUsers).where(eq(tenantUsers.userId, t.userId))
    await t.start()
    expect(await t.asks()).toEqual([])

    const out = await turn('enforce', ['card_wait', 'card_rename'])
    state.before = () => db.delete(userSessions).where(eq(userSessions.userId, out.userId))
    await out.start()
    expect(await out.asks()).toEqual([])
  })

  it('shows a character nobody would see, whole, and never a cut value', async () => {
    const long = `${'a-long-slug-'.repeat(30)}end`
    const t = await turn('enforce', ['card_rename'], `evil\u202egpj ${long}`)
    await t.start()
    const row = (await t.shown()).card?.rows?.[0]
    expect(row).toMatchObject({ after: `evil\ufffdgpj ${long}` })
  })

  it('leaves out a tool that has a card and never asks', async () => {
    const t = await turn('enforce', ['card_ungated'])
    await t.start()
    expect((await t.result())?.result).toContain('Unknown tool')
    expect(state.ran).toEqual([])
  })
})
