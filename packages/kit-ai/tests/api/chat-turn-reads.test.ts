/**
 * What a chat turn reads before its stream opens, counted on the request's own client (never
 * timed): its independent reads start together (the caps, the resolve, the prompt, the history,
 * and on `/api/agui/run` the thread and a replayed message), and nothing is read twice.
 *
 * - `/api/agui/run`, an adopted thread: the session, ONE wave of reads, the adoption, the user
 *   turn: four round trips, and `messages` read twice (the history and the replay), never a third
 *   time for the transcript `MESSAGES_SNAPSHOT` carries;
 * - the app's chat route form (`prepareChatTurn` handed the conversation's read unawaited): the
 *   session, the conversation with the caps and the prompt, the history, the user turn;
 * - the refusals keep their order: a caller who may not see the conversation is the 404 even with
 *   a cap reached, and the cap is the 429 even with no provider.
 */

import { loadConfig } from '@kit-app/config'
import { registeredSchema } from '@kit-app/db/registered-schema'
import { KIT_CUSTOM_EVENTS } from '@rocketflare/kit-contracts/ai/agui'
import { authMiddleware } from '@rocketflare/kit-core/http/middleware/auth'
import { configMiddleware } from '@rocketflare/kit-core/http/middleware/config'
import { databaseMiddleware } from '@rocketflare/kit-core/http/middleware/database'
import { errorHandler } from '@rocketflare/kit-core/http/middleware/error-handler'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { aguiFrames, customEvent, FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  testContractsMiddleware,
  testUnitsMiddleware,
} from '@rocketflare/kit-testkit/fixtures/entry-points'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import {
  roundTrips,
  statementRecorder,
  statementsOn,
} from '@rocketflare/kit-testkit/fixtures/statements'
import { beforeEach, describe, expect, it } from 'vitest'
import { aguiRouter } from '../../src/chat/agui-router'
import { prepareChatTurn, streamChatTurn } from '../../src/chat/chat-turn'
import { conversationForTurnAs } from '../../src/chat/conversations'
import { AiNotConfiguredError } from '../../src/models/internal/errors'
import { overrideResolveChatForTests } from '../../src/models/internal/resolve'
import { aiUsage, conversations } from '../../src/schema'

const state: { client: FakeChatClient | null } = { client: null }

overrideResolveChatForTests(async () => {
  if (!state.client) throw new AiNotConfiguredError('chat')
  return {
    client: state.client,
    provider: 'anthropic_compatible',
    model: 'fake-model',
    source: 'tenant',
    billedToPlatform: false,
    maxOutputTokens: 2048,
  }
})

const db = setupTestDatabase()
// Both chat caps set, so both are read on every turn.
const env = createTestEnv({
  CHAT_TENANT_DAILY_COST_USD: '5',
  CHAT_USER_DAILY_COST_USD: '1',
} as never)
const config = loadConfig(env)

beforeEach(() => {
  state.client = new FakeChatClient([{ text: 'Answered.' }], 'anthropic_compatible')
})

/** Every client the app opens, its statements recorded: the request's is the first. */
let opened: ReturnType<typeof statementRecorder>[] = []
const app = createRouter()
app.onError(errorHandler)
app.use(
  '*',
  configMiddleware(loadConfig),
  databaseMiddleware(() => {
    const recorder = statementRecorder()
    opened.push(recorder)
    return cloudflareDatabase(env, config, registeredSchema, { instrument: recorder.instrument })
  }),
  testUnitsMiddleware,
  testContractsMiddleware
)
app.use('/api/*', authMiddleware)
app.route('/api/agui', aguiRouter)
// The app's chat route, as `apps/web/src/api/routes/chat.ts` writes it.
app.post('/api/chat/conversations/:id/messages', async c => {
  const { db: requestDb, tenantId, auth } = withAuthAndDb(c)
  const conversation = conversationForTurnAs({ db: requestDb, tenantId, auth }, c.req.param('id'))
  const body = await c.req.json<{ content: string }>()
  return streamChatTurn(c, await prepareChatTurn(c, conversation, body.content))
})

async function member() {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  return {
    user,
    tenant,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
}

/** The request's own statements (the first client opened), and the response. */
async function send(path: string, headers: Record<string, string>, body: unknown) {
  opened = []
  const res = await request(path, { method: 'POST', headers }, { app, env, json: body })
  return { res, requestClient: () => opened[0] as ReturnType<typeof statementRecorder> }
}

/** The organisation's "last seen", at most once an hour: every other turn does not send it. */
const notTheHourlyTouch = (s: { text: string }) => !/^update "tenants" set "last_acc/.test(s.text)

describe('a chat turn before its stream', () => {
  it('/api/agui/run: one wave of reads, then the two writes; the transcript is not read again', async () => {
    const a = await member()
    const { res, requestClient } = await send('/api/agui/run', a.cookie, {
      threadId: crypto.randomUUID(),
      runId: crypto.randomUUID(),
      state: {},
      messages: [{ id: crypto.randomUUID(), role: 'user', content: 'What is the policy?' }],
      tools: [],
      context: [],
    })
    expect(res.status).toBe(200)
    const frames = await aguiFrames(res)
    expect(customEvent(frames, KIT_CUSTOM_EVENTS.chatIds)).toBeTruthy()
    const { statements, timeline } = requestClient()
    // The session; the caps, the thread, the replay, the prompt and the history together; the
    // adopted conversation; the user turn. At most: the conversation is adopted as soon as the reads it
    // needs are back, so a slow one of the others overlaps it and counts as the same wait.
    expect(roundTrips(timeline, notTheHourlyTouch)).toBeLessThanOrEqual(4)
    expect(statementsOn(statements, 'ai_usage', 'from')).toBe(2)
    expect(statementsOn(statements, 'messages', 'from')).toBe(2)
    expect(statements.filter(s => /^insert into "messages"/.test(s))).toHaveLength(1)
    // The snapshot still carries the user turn the run wrote.
    const snapshot = frames.find(f => f.type === 'MESSAGES_SNAPSHOT') as {
      messages: { role: string; content: string }[]
    }
    expect(snapshot.messages).toEqual([
      expect.objectContaining({ role: 'user', content: 'What is the policy?' }),
    ])
  })

  it('the app chat route: the conversation, the caps and the prompt together, then the history', async () => {
    const a = await member()
    const [conversation] = await db
      .insert(conversations)
      .values({
        tenantId: a.tenant.id,
        userId: a.user.id,
        title: 'New conversation',
        provider: 'anthropic_compatible',
        model: 'fake-model',
        domain: 'core',
        visibility: 'tenant',
      })
      .returning()
    const id = conversation?.id
    const { res, requestClient } = await send(`/api/chat/conversations/${id}/messages`, a.cookie, {
      content: 'Hello',
    })
    expect(res.status).toBe(200)
    await aguiFrames(res)
    const { statements, timeline } = requestClient()
    // The session; the conversation, the caps and the prompt; the history (it needs the row);
    // the user turn.
    expect(roundTrips(timeline, notTheHourlyTouch)).toBeLessThanOrEqual(4)
    expect(statementsOn(statements, 'messages', 'from')).toBe(1)
  })

  it('keeps the refusals in order: the 404 before the cap, the cap before the 503', async () => {
    const a = await member()
    // At both caps.
    await db.insert(aiUsage).values({
      tenantId: a.tenant.id,
      userId: a.user.id,
      feature: 'chat',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      inputTokens: 1,
      outputTokens: 1,
      costMicrocents: 10 * 100_000_000,
    })
    state.client = null
    const missing = await send(
      `/api/chat/conversations/${crypto.randomUUID()}/messages`,
      a.cookie,
      { content: 'Hello' }
    )
    expect(missing.res.status).toBe(404)
    const capped = await send('/api/agui/run', a.cookie, {
      threadId: crypto.randomUUID(),
      runId: crypto.randomUUID(),
      state: {},
      messages: [{ id: crypto.randomUUID(), role: 'user', content: 'Hi' }],
      tools: [],
      context: [],
    })
    expect(capped.res.status).toBe(429)
    expect(await capped.res.json()).toMatchObject({ details: { scope: 'chat' } })
    // Nothing written: no thread adopted, no turn stored.
    const { statements } = capped.requestClient()
    expect(statements.filter(s => /^insert/.test(s))).toEqual([])
  })
})
