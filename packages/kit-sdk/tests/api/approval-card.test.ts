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
import { rows } from '@rocketflare/kit-core/db/client'
import {
  createExecutionContext,
  createTestEnv,
  waitOnExecutionContext,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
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
import { and, eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  defineTool,
  sameApprovalState,
  type Tool,
  type ToolApprovalCard,
  type ToolCallInfo,
  type ToolCtx,
  toolCtx,
} from '../../src/ai'

const UNIT = 'card-fixture'
type Input = { id: string; name: string }
interface State {
  client: FakeChatClient | null
  ran: Input[]
  /** What the kit told each handler that ran. */
  told: (ToolCallInfo | undefined)[]
  /** Runs as the handler starts, before it compares. */
  late: (() => unknown) | null
  /** The role it ran with. */
  role: string | null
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
  if (!row) return ctx.asPerson().notFound('There is no such type. List them first.')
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
    // Loose, so whatever the model adds reaches the handler as input.
    schema: z.looseObject({ id: z.string(), name: z.string() }),
    egress: false,
    sideEffects: true,
    approvalMessage: 'Rename a type?',
    handler: async (input: Input, call?: ToolCallInfo) => {
      state.told.push(call)
      await state.late?.()
      if (state.late && !sameApprovalState(call?.approvedState, { version: state.version })) {
        return ctx.asPerson().conflict('It changed as this was approved.')
      }
      state.ran.push(input)
      state.role = ctx.asPerson().role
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
  Object.assign(state, {
    client: null,
    ran: [],
    told: [],
    late: null,
    role: null,
    card: undefined,
    version: 1,
    before: null,
  })
})

type Mode = 'enforce' | 'off'

async function turn(
  mode: Mode = 'enforce',
  calls: (string | string[])[] = ['card_rename'],
  tool = 'New name',
  extra: object = {}
) {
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
  const again = () =>
    new FakeChatClient(
      [
        // Each entry is one step of the reply: a call, or several made together.
        ...calls.map((names, i) => ({
          toolUses: [names].flat().map((name, n) => ({
            id: `call_${i}_${n}`,
            name,
            input: { id, name: tool, ...extra },
          })),
        })),
        { text: 'Done.' },
      ] as never,
      'anthropic_compatible'
    )
  const client = again()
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
    again,
    id,
    userId: user.id,
    tenantId: tenant.id,
    env,
    headers,
    path,
    start,
    asks,
    shown: async () =>
      chatApprovalSchema.parse(await json(await request(await path(), { headers }, at))),
    /** As the kit's card answers: with the digest it read, unless the test sends another body. */
    answer: async (status = 'resolved', body?: object) => {
      const read = await json<{ cardDigest: string | null }>(
        await request(await path(), { headers }, at)
      )
      const { cardDigest } = read
      const sent = body ?? { status, ...(cardDigest && { cardDigest }) }
      const res = await request(await path(), post, { ...at, json: sent })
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
    expect((await t.shown()).status).toBe('expired')
  })
})

describe('approving a call and going away', () => {
  /** Approve as the runtime sees it: the answer, and what it was asked to keep alive. */
  async function approving(signal?: AbortSignal) {
    const t = await turn()
    await t.start()
    const { cardDigest } = await t.shown()
    const path = await t.path()
    const kept = createExecutionContext()
    const answer = () =>
      (app as { request: (...args: unknown[]) => Promise<Response> }).request(
        path,
        {
          method: 'POST',
          headers: { ...t.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'resolved', ...(cardDigest && { cardDigest }) }),
          ...(signal && { signal }),
        },
        t.env,
        kept
      )
    return { t, kept, answer }
  }
  /** Whether all the runtime was asked to keep has settled: it may stop the rest then. */
  const mayStop = (kept: Promise<unknown>[]) =>
    Promise.race([
      Promise.allSettled(kept).then(() => true),
      new Promise<boolean>(resolve => setTimeout(() => resolve(false), 100)),
    ])

  const gate = () => {
    let resolve = () => {}
    const promise = new Promise<void>(done => {
      resolve = done
    })
    return { promise, resolve }
  }

  it('keeps the call going until its outcome is stored, and runs it once', async () => {
    const { t, kept, answer } = await approving()
    const entered = gate()
    const handler = gate()
    state.late = async () => {
      entered.resolve()
      await handler.promise
    }
    // Nobody waits for this one: its client is gone.
    const gone = answer()
    await entered.promise
    // What is registered by now is all a runtime would wait for once the client has gone.
    const asked = [...kept.pending]
    expect(await mayStop(asked)).toBe(false)

    // The outcome's row, held by another: the handler is done and its outcome is not yet stored.
    const row = (await t.asks())[0]?.id as string
    await db.transaction(async tx => {
      await tx.select().from(chatToolApprovals).where(eq(chatToolApprovals.id, row)).for('update')
      handler.resolve()
      await vi.waitFor(() => expect(state.ran).toHaveLength(1))
      expect(await mayStop(asked)).toBe(false)
    })
    await Promise.allSettled(asked)
    expect((await t.asks())[0]).toMatchObject({ status: 'resolved', failed: false })
    expect(await t.modelRead()).toContain('and it ran')

    expect((await t.answer()).status).toBe(409)
    expect(state.ran).toHaveLength(1)
    await gone
    await waitOnExecutionContext(kept)
  })

  it('is kept from the claim on, so none is claimed and never run', async () => {
    const { t, kept, answer } = await approving()
    const row = (await t.asks())[0]?.id as string
    let gone: Promise<Response> | undefined
    await db.transaction(async tx => {
      await tx.select().from(chatToolApprovals).where(eq(chatToolApprovals.id, row)).for('update')
      gone = answer()
      // The claim waits for the row: all that has settled by now is what the request did before it.
      await vi.waitFor(async () => {
        const waiting = sql`select 1 from pg_stat_activity where wait_event_type = 'Lock'
          and query like 'update "chat_tool_approvals"%' and datname = current_database()`
        expect(rows(await db.execute(waiting)).length).toBeGreaterThan(0)
      })
      expect(await mayStop([...kept.pending])).toBe(false)
    })
    expect((await gone)?.status).toBe(200)
    await waitOnExecutionContext(kept)
    expect(state.ran).toHaveLength(1)
  })

  it('runs nothing for a client that went away before the claim', async () => {
    const client = new AbortController()
    const { t, kept, answer } = await approving(client.signal)
    state.card = async () => {
      client.abort()
      return { title: 'Never read', undo: false }
    }
    await answer().catch(() => {})
    await waitOnExecutionContext(kept)
    expect(state.ran).toEqual([])
    expect((await t.asks())[0]).toMatchObject({ status: 'pending', failed: null })
    // Still theirs to answer.
    state.card = undefined
    expect((await t.answer()).status).toBe(200)
    expect(state.ran).toHaveLength(1)
  })

  it('nor of a call without a card', async () => {
    state.card = null
    const { t, kept, answer } = await approving(AbortSignal.abort())
    await answer().catch(() => {})
    await waitOnExecutionContext(kept)
    expect(state.ran).toEqual([])
    expect((await t.asks())[0]).toMatchObject({ status: 'pending' })
  })
})

describe('approving a card', () => {
  it('tells the handler the state that was approved, for it to compare again', async () => {
    const t = await turn()
    state.card = async () => ({
      title: 'T',
      undo: false,
      state: { version: state.version, at: new Date(0) },
    })
    await t.start()
    expect((await t.answer()).status).toBe(200)
    expect(state.told[0]?.surface).toBe('chat')
    expect(state.told[0]?.approvedState).toEqual({ version: 1, at: '1970-01-01T00:00:00.000Z' })
    expect(await t.modelRead()).not.toContain('1970-01-01')
  })

  it('lets the handler refuse what changed after the kit last looked', async () => {
    const t = await turn()
    await t.start()
    state.late = () => {}
    expect((await t.answer()).body).toMatchObject({ failed: false })
    expect(state.ran).toHaveLength(1)

    const late = await turn()
    await late.start()
    state.late = () => {
      state.version = 2
    }
    expect((await late.answer()).body).toMatchObject({
      failed: true,
      outcome: 'It changed as this was approved.',
    })
    expect(state.ran).toHaveLength(1)
  })

  it('tells the handler of no approved state but its card’s own, whoever claims one', async () => {
    const claims = { approvedState: { version: 1 } }
    const cards: State['card'][] = [null, async () => ({ title: 'T', undo: false })]
    for (const card of cards) {
      state.card = card
      const t = await turn('enforce', ['card_rename'], 'New name', claims)
      await t.start()
      const { cardDigest } = await t.shown()
      const sent = { status: 'resolved', ...(cardDigest && { cardDigest }) }
      expect((await t.answer('resolved', { ...sent, ...claims })).status).toBe(400)
      expect((await t.answer('resolved', sent)).status).toBe(200)
      expect(state.ran.at(-1)).toMatchObject(claims)
      expect(state.told.at(-1)).not.toHaveProperty('approvedState')
    }
    expect(state.told).toHaveLength(2)
  })

  it('runs as who they are once the card is made', async () => {
    const t = await turn()
    let approving = false
    state.card = async () => {
      if (approving) {
        await db.update(tenantUsers).set({ role: 'admin' }).where(eq(tenantUsers.userId, t.userId))
      }
      return { title: 'T', undo: false }
    }
    await t.start()
    approving = true
    expect((await t.answer()).status).toBe(200)
    expect(state.role).toBe('admin')
  })

  it('runs nothing when only the state it does not print has changed', async () => {
    const t = await turn()
    await t.start()
    state.version = 2
    const refused = await t.answer()
    expect(refused.body).toMatchObject({ details: { reason: 'card_changed' } })
    // That ask is over, even when things are as they were again.
    state.version = 1
    expect((await t.answer()).body).toMatchObject({ code: 'approval_not_pending' })
    expect(state.ran).toEqual([])
  })

  it('runs nothing for an answer that does not name the card shown', async () => {
    const t = await turn()
    await t.start()
    for (const cardDigest of [undefined, 'sha256:another']) {
      const refused = await t.answer('resolved', { status: 'resolved', cardDigest })
      expect(refused).toMatchObject({
        status: 409,
        body: { code: 'approval_unavailable', details: { reason: 'card_not_shown' } },
      })
    }
    expect(state.ran).toEqual([])
    // Still there to be read, and to be declined without it.
    expect((await t.shown()).status).toBe('pending')
    expect((await t.answer('cancelled', { status: 'cancelled' })).status).toBe(200)
  })

  type Turn = Awaited<ReturnType<typeof turn>>
  const meanwhile: [string, (t: Turn) => Promise<unknown>, object][] = [
    [
      'its time ran out',
      t =>
        db
          .update(chatToolApprovals)
          .set({ expiresAt: new Date(Date.now() - 1) })
          .where(eq(chatToolApprovals.tenantId, t.tenantId)),
      { code: 'approval_expired' },
    ],
    [
      'the person wrote again',
      async t => {
        const [ask] = await t.asks()
        await db.insert(messages).values({
          tenantId: t.tenantId,
          conversationId: ask?.conversationId as string,
          role: 'user',
          content: 'No, stop',
        })
      },
      { code: 'approval_expired' },
    ],
    [
      'they left the organisation',
      t => db.delete(tenantUsers).where(eq(tenantUsers.userId, t.userId)),
      { code: 'approval_unavailable', details: { reason: 'card_refused' } },
    ],
  ]
  it.each(meanwhile)('runs nothing when, while the card is made, %s', async (_, happen, body) => {
    const t = await turn()
    let approving = false
    state.card = async () => {
      if (approving) await happen(t)
      return { title: 'T', undo: false }
    }
    await t.start()
    approving = true
    expect(await t.answer()).toMatchObject({ status: 409, body })
    expect(state.ran).toEqual([])
  })

  it('runs nothing when only a character nobody sees has changed', async () => {
    let hidden = '\u200b'
    state.card = async () => ({ title: `Pay a${hidden}b?`, undo: false })
    const t = await turn()
    await t.start()
    hidden = '\u200c'
    expect((await t.answer()).body).toMatchObject({ details: { reason: 'card_changed' } })
    expect(state.ran).toEqual([])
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

const FAILED = 'card_rename could not work out what it would do.'

describe('making a card', () => {
  const refusals: [string, NonNullable<State['card']>, string][] = [
    [
      'the tool refuses',
      async ctx => ctx.asPerson().badRequest('Say which one first.'),
      'which one',
    ],
    [
      'it holds more than a person is shown',
      async () => ({ title: 'T', undo: false, rows: [{ label: 'L', value: 'x'.repeat(2_001) }] }),
      'smaller steps',
    ],
    [
      'the tool breaks',
      async () => Promise.reject(new Error('postgres://internal-host said no')),
      FAILED,
    ],
    ['it is not a card', async () => ({ title: '', undo: false }), FAILED],
    [
      'its state would compare equal to another',
      async () => ({ title: 'T', undo: false, state: new Set([1]) as never }),
      FAILED,
    ],
    [
      'it holds a part no card has',
      async () => ({ title: 'T', undo: false, html: '<b>' }) as ToolApprovalCard,
      FAILED,
    ],
  ]
  it.each(refusals)('asks nobody when %s, and the model reads why', async (_, card, why) => {
    state.card = card
    const t = await turn()
    await t.start()
    expect(await t.asks()).toEqual([])
    const result = await t.result()
    expect(result).toMatchObject({ isError: true })
    if (why === FAILED) expect(result?.result).toBe(why)
    else expect(result?.result).toContain(why)
    expect(result).not.toHaveProperty('cards')
  })

  const own = (ctx: ToolCtx) => ({ tenantId: ctx.tenantId, name: 'written by a card' })
  const writes: Record<string, (ctx: ToolCtx) => unknown> = {
    'the person’s database': ctx => ctx.asPerson().db.insert(groupTypes).values(own(ctx)),
    'the tool’s own database': ctx => ctx.db.insert(groupTypes).values(own(ctx)),
    'the tool’s own store': ctx =>
      ctx.storage().put(`tenants/${ctx.tenantId}/x`, 'x', { contentType: 'text/plain' }),
    'an event': ctx => ctx.asPerson().emit('kit.member.left' as never, {} as never),
    'a binding': ctx => (ctx.env as { FILES: R2Bucket }).FILES.put('x', 'x'),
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
    expect((await t.result())?.result).toBe(FAILED)
  })

  it('asks about ten calls in one reply, and tells the model of the rest', async () => {
    const t = await turn('enforce', [Array(8).fill('card_rename'), Array(4).fill('card_rename')])
    await t.start()
    expect(await t.asks()).toHaveLength(10)
    const result = await t.result()
    expect(result).toMatchObject({ isError: true })
    expect(result?.result).toContain('10 calls')
  })

  it('has Postgres end a query of the card’s with the card’s own time', async () => {
    const limits: number[] = []
    state.card = async ctx => {
      for (const on of [ctx.db, ctx.asPerson().db]) {
        const limit = sql<{
          ms: number
        }>`select setting::int as ms from pg_settings where name = 'statement_timeout'`
        limits.push(Number(rows<{ ms: number }>(await on.execute(limit))[0]?.ms))
      }
      return { title: 'T', undo: false }
    }
    const t = await turn()
    await t.start()
    expect(limits).toHaveLength(2)
    for (const ms of limits) expect(ms > 5_000 && ms <= 10_000, `${ms}`).toBe(true)
  })

  it('makes no more cards in a reply once one took too long', async () => {
    let made = 0
    state.card = async ctx => {
      made++
      await ctx.asPerson().db.transaction(async tx => {
        await tx.execute(sql`set local statement_timeout = 20`)
        await tx.execute(sql`select pg_sleep(5)`)
      })
      return { title: 'T', undo: false }
    }
    const t = await turn('enforce', [Array(3).fill('card_rename')])
    await t.start()
    expect(made).toBe(1)
    expect(await t.asks()).toEqual([])
    expect((await t.result())?.result).toContain('an earlier call would do took too long')
  })

  it('asks again where a provider uses a call’s id twice', async () => {
    const t = await turn()
    await t.start()
    expect((await t.answer()).status).toBe(200)
    // The same script, so the same id, for the person's next message.
    state.client = t.again()
    await t.start()
    const asks = await t.asks()
    expect(asks.map(a => a.status).sort()).toEqual(['pending', 'resolved'])
    expect(new Set(asks.map(a => a.toolCallId)).size).toBe(2)
    expect(state.ran).toHaveLength(1)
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
    expect((await t.shown()).card?.altered).toBe(true)
  })

  it('leaves out a tool that has a card and never asks', async () => {
    const t = await turn('enforce', ['card_ungated'])
    await t.start()
    expect((await t.result())?.result).toContain('Unknown tool')
    expect(state.ran).toEqual([])
  })
})
