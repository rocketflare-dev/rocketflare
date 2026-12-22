// @vitest-isolate
// Mocks the server plugin barrel to install fixture plugins, so it needs its own module registry.
/**
 * `openChat` — the workspace's chat model for a plugin route that runs its own loop. Driven through
 * the REAL app, the real resolve seam and the real Workers AI adapter, with the platform model
 * scripted by `scriptPlatformChat`.
 *
 * Pinned: the unit must be open to the caller (off for the organisation, or restricted to groups
 * they are not in, is 404 `domain_unavailable`); a spent chat cap is the 429 and no model is the
 * 503, both envelopes before any stream; every model call records its own `ai_usage` row, as chat
 * and under the unit, without the plugin doing anything; and a call after the cap is crossed
 * mid-loop is refused before it reaches the model.
 */

import { aiUsage, domainSettings } from '@kit-app/db/schema'
import {
  createTestEnv,
  createTestSession,
  createTestTenantWithUser,
  request,
  scriptPlatformChat,
  sessionCookieHeader,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@kit-app/plugins/server', async importOriginal => {
  const actual = await importOriginal<typeof import('@kit-app/plugins/server')>()
  const { sql } = await import('drizzle-orm')
  const api = {
    ...(await import('@rocketflare/kit-sdk/http')),
    ...(await import('@rocketflare/kit-sdk/chat')),
  }
  const router = api.createRouter()
  // A stand-in for a third-party loop: `calls` model calls, the first streamed and the rest
  // completed, each line of the body saying what happened.
  router.post('/agent', async c => {
    const unitId = c.req.query('unit') ?? 'open-chat-fixture'
    const calls = Number(c.req.query('calls') ?? '1')
    const chat = await api.openChat(c, { unitId })
    const encode = (line: unknown) => new TextEncoder().encode(`${JSON.stringify(line)}\n`)
    return new Response(
      new ReadableStream<Uint8Array>({
        start: controller =>
          chat
            .run(async ({ client, db }) => {
              const one = await db.execute(sql`select 1`)
              controller.enqueue(encode({ db: Boolean(one) }))
              for (let i = 0; i < calls; i++) {
                const params = {
                  model: chat.model,
                  maxTokens: chat.maxOutputTokens,
                  messages: [{ role: 'user' as const, content: `question ${i}` }],
                }
                if (i === 0) {
                  let text = ''
                  for await (const delta of client.stream(params)) {
                    if (delta.type === 'text') text += delta.text
                  }
                  controller.enqueue(encode({ call: i, text }))
                } else {
                  const result = await client.complete(params)
                  controller.enqueue(encode({ call: i, stop: result.stopReason }))
                }
              }
            })
            .catch((err: { code?: string }) => controller.enqueue(encode({ refused: err.code })))
            .finally(() => controller.close()),
      }),
      { headers: { 'Content-Type': 'application/x-ndjson' } }
    )
  })
  const fixture = {
    shared: { id: 'open-chat-fixture', label: 'Open chat fixture' },
    mounts: [['/api/open-chat-fixture', router]],
  }
  // A second unit, with no mounts of its own: the route above opens the chat for it by name, so
  // only `openChat`'s own check stands between a closed unit and the model.
  const other = { shared: { id: 'open-chat-other', label: 'Open chat other' } }
  const plugins = [...actual.serverPlugins, fixture, other]
  return { ...actual, SERVER_PLUGINS: plugins, serverPlugins: plugins }
})

const db = setupTestDatabase()

async function actor(role: 'member' | 'admin' = 'member') {
  const { user, tenant } = await createTestTenantWithUser(db, role)
  return {
    user,
    tenant,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
}

type Env = ReturnType<typeof createTestEnv>

const agent = (cookie: Record<string, string>, env: Env, query = '') =>
  request(`/api/open-chat-fixture/agent?${query}`, { method: 'POST', headers: cookie }, { env })

const lines = async (res: Response) =>
  (await res.text())
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l) as Record<string, unknown>)

const usageOf = (tenantId: string) =>
  db.select().from(aiUsage).where(eq(aiUsage.tenantId, tenantId)).orderBy(aiUsage.at)

describe('openChat — before the stream', () => {
  it('answers the 503 ai_not_configured envelope when no chat provider resolves', async () => {
    const a = await actor()
    const res = await agent(a.cookie, createTestEnv({ AI: undefined }))
    expect(res.status).toBe(503)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(await res.json()).toMatchObject({ statusCode: 503, code: 'ai_not_configured' })
  })

  it("answers the 429 when the person's chat cap is already spent", async () => {
    const a = await actor()
    const env = createTestEnv({ CHAT_USER_DAILY_COST_USD: '0.01' })
    const calls = scriptPlatformChat(env, [{ text: 'never' }])
    await db.insert(aiUsage).values({
      tenantId: a.tenant.id,
      userId: a.user.id,
      feature: 'chat',
      provider: 'anthropic',
      model: 'm',
      costMicrocents: 10_000_000,
    })
    const res = await agent(a.cookie, env)
    expect(res.status).toBe(429)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(await res.json()).toMatchObject({ code: 'ai_budget_exceeded' })
    expect(calls).toHaveLength(0)
  })

  it('refuses with 404 domain_unavailable when the unit is turned off for the organisation', async () => {
    const a = await actor('admin')
    const env = createTestEnv()
    const calls = scriptPlatformChat(env, [{ text: 'never' }])
    await db
      .insert(domainSettings)
      .values({ tenantId: a.tenant.id, domain: 'open-chat-other', enabled: false })
    const res = await agent(a.cookie, env, 'unit=open-chat-other')
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ code: 'domain_unavailable' })
    expect(calls).toHaveLength(0)
  })

  it('refuses with 404 domain_unavailable when the unit is closed to the person', async () => {
    const a = await actor('member')
    const env = createTestEnv()
    const calls = scriptPlatformChat(env, [{ text: 'never' }])
    await db
      .insert(domainSettings)
      .values({ tenantId: a.tenant.id, domain: 'open-chat-other', access: 'groups' })
    const res = await agent(a.cookie, env, 'unit=open-chat-other')
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ code: 'domain_unavailable' })
    expect(calls).toHaveLength(0)
  })

  it('refuses a unit that is not installed, before any stream', async () => {
    const a = await actor()
    const env = createTestEnv()
    const calls = scriptPlatformChat(env, [{ text: 'never' }])
    const res = await agent(a.cookie, env, 'unit=nowhere')
    expect(res.status).toBe(500)
    expect(calls).toHaveLength(0)
  })
})

describe('openChat — the loop', () => {
  it("records each call's usage as chat under the unit, with nothing asked of the plugin", async () => {
    const a = await actor()
    const env = createTestEnv()
    const calls = scriptPlatformChat(env, [
      { text: 'first', usage: { inputTokens: 11, outputTokens: 3 } },
      { text: 'second', usage: { inputTokens: 13, outputTokens: 5 } },
    ])
    const res = await agent(a.cookie, env, 'calls=2')
    expect(res.status).toBe(200)
    expect(await lines(res)).toEqual([
      { db: true },
      { call: 0, text: 'first' },
      { call: 1, stop: 'end_turn' },
    ])
    expect(calls).toHaveLength(2)
    const rows = await usageOf(a.tenant.id)
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row).toMatchObject({
        feature: 'chat',
        domain: 'open-chat-fixture',
        provider: 'workers_ai',
        userId: a.user.id,
      })
    }
    expect(rows.map(r => [r.inputTokens, r.outputTokens])).toEqual([
      [11, 3],
      [13, 5],
    ])
  })

  it('refuses a further call once the loop has crossed the cap', async () => {
    const a = await actor()
    const env = createTestEnv({ CHAT_USER_DAILY_COST_USD: '0.000001' })
    const calls = scriptPlatformChat(env, [
      { text: 'expensive', usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 } },
      { text: 'never' },
    ])
    const res = await agent(a.cookie, env, 'calls=2')
    expect(res.status).toBe(200)
    expect(await lines(res)).toEqual([
      { db: true },
      { call: 0, text: 'expensive' },
      { refused: 'ai_budget_exceeded' },
    ])
    // The second call never reached the model; the first one's spend is on the ledger.
    expect(calls).toHaveLength(1)
    const rows = await usageOf(a.tenant.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.costMicrocents).toBeGreaterThan(0)
  })

  it("another organisation's spent cap does not refuse this one, nor take its rows", async () => {
    const a = await actor()
    const b = await actor()
    const env = createTestEnv({ CHAT_TENANT_DAILY_COST_USD: '0.01' })
    scriptPlatformChat(env, [{ text: 'fine' }])
    await db.insert(aiUsage).values({
      tenantId: b.tenant.id,
      userId: b.user.id,
      feature: 'chat',
      provider: 'anthropic',
      model: 'm',
      costMicrocents: 10_000_000,
    })
    const res = await agent(a.cookie, env)
    expect(res.status).toBe(200)
    expect(await lines(res)).toEqual([{ db: true }, { call: 0, text: 'fine' }])
    expect(await usageOf(a.tenant.id)).toHaveLength(1)
    const leaked = await db
      .select()
      .from(aiUsage)
      .where(and(eq(aiUsage.tenantId, b.tenant.id), eq(aiUsage.domain, 'open-chat-fixture')))
    expect(leaked).toHaveLength(0)
  })
})
