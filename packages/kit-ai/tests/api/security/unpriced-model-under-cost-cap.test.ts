/**
 * A cost cap counts priced `ai_usage` rows only, so a model the price table cannot cost would
 * never reach it. While a cap applies, a model the deployment pays for (the platform tier, or a
 * tenant's `workers_ai` row) must have a price: `resolveChat` refuses one that has none (503
 * `ai_not_configured`, `reason: 'unpriced_model'`) before any model call, and
 * `PUT /api/ai/agent-models/:promptKey` refuses to pin one (400 on `model`). With no cap, or on a
 * tenant's own key, nothing changes.
 */
import { agentModels, aiConfigs, aiUsage, conversations } from '@rocketflare/kit-ai/schema'
import {
  createTestEnv,
  scriptPlatformChat,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

const db = setupTestDatabase()

/** A Workers AI chat model id the price table does not know. */
const UNPRICED = '@cf/example-vendor/unpriced-chat-model'
/** Two million tokens a turn: dollars, against a one-cent cap. */
const BIG = { inputTokens: 1_000_000, outputTokens: 1_000_000 }
const CAPPED = { CHAT_TENANT_DAILY_COST_USD: '0.01' }

async function setup() {
  const { user: admin, tenant } = await createTestTenantWithUser(db, 'admin')
  const adminCookie = sessionCookieHeader(await createTestSession(db, admin.id, tenant.id))
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenant.id, 'member')
  const memberCookie = sessionCookieHeader(await createTestSession(db, member.id, tenant.id))
  const [thread] = await db
    .insert(conversations)
    .values({ tenantId: tenant.id, userId: member.id, provider: 'workers_ai', model: 'x' })
    .returning()
  return { tenant, adminCookie, memberCookie, threadId: thread?.id ?? '' }
}

async function send(env: TestEnv, cookie: Record<string, string>, threadId: string) {
  const res = await request(
    `/api/chat/conversations/${threadId}/messages`,
    { method: 'POST', headers: cookie },
    { env, json: { content: 'Hello' } }
  )
  const body = await res.text()
  return { status: res.status, body }
}

const pin = (env: TestEnv, cookie: Record<string, string>, model: string) =>
  request('/api/ai/agent-models/chat', { method: 'PUT', headers: cookie }, { env, json: { model } })

describe('an unpriced model the deployment pays for, under a cost cap', () => {
  it('control: the priced default model reaches the cap after one large turn', async () => {
    const env = createTestEnv(CAPPED)
    scriptPlatformChat(env, [{ text: 'ok', usage: BIG }])
    const s = await setup()
    expect((await send(env, s.memberCookie, s.threadId)).status).toBe(200)
    expect((await send(env, s.memberCookie, s.threadId)).status).toBe(429)
  })

  it('a model-only pin on the platform tier is refused', async () => {
    const env = createTestEnv(CAPPED)
    const s = await setup()
    const res = await pin(env, s.adminCookie, UNPRICED)
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'validation_failed' })
    const rows = await db.select().from(agentModels).where(eq(agentModels.tenantId, s.tenant.id))
    expect(rows).toEqual([])
  })

  it('a chat turn on a stored unpriced pin is refused before any model call', async () => {
    const env = createTestEnv(CAPPED)
    const calls = scriptPlatformChat(env, [{ text: 'ok', usage: BIG }])
    const s = await setup()
    // Stored before the cap was set, or written around the route.
    await db
      .insert(agentModels)
      .values({ tenantId: s.tenant.id, promptKey: 'chat', model: UNPRICED })
    const turn = await send(env, s.memberCookie, s.threadId)
    expect(turn.status).toBe(503)
    expect(JSON.parse(turn.body)).toMatchObject({
      code: 'ai_not_configured',
      details: { reason: 'unpriced_model' },
    })
    expect(calls).toEqual([])
    expect(await db.select().from(aiUsage).where(eq(aiUsage.tenantId, s.tenant.id))).toEqual([])
  })

  it("a tenant's workers_ai row on an unpriced model is refused the same way", async () => {
    const env = createTestEnv({ CHAT_USER_DAILY_COST_USD: '0.01' })
    const calls = scriptPlatformChat(env, [{ text: 'ok', usage: BIG }])
    const s = await setup()
    await db.insert(aiConfigs).values({
      tenantId: s.tenant.id,
      scope: 'chat',
      provider: 'workers_ai',
      label: 'unpriced',
      model: UNPRICED,
      isDefault: true,
    })
    const turn = await send(env, s.memberCookie, s.threadId)
    expect(turn.status).toBe(503)
    expect(JSON.parse(turn.body)).toMatchObject({ details: { reason: 'unpriced_model' } })
    expect(calls).toEqual([])
  })

  it('with no cost cap, an unpriced pin is accepted and runs', async () => {
    const env = createTestEnv()
    scriptPlatformChat(env, [{ text: 'ok', usage: BIG }])
    const s = await setup()
    expect((await pin(env, s.adminCookie, UNPRICED)).status).toBe(200)
    expect((await send(env, s.memberCookie, s.threadId)).status).toBe(200)
  })
})
