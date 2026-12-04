/**
 * `POST /api/ai/config/test` spends provider money on every call, so it is limited per client IP —
 * now inside `testAiConfigAs`, handed the platform's limiter, so a rewritten route cannot drop it
 * by leaving out a middleware. Through the real app and the KV the test env binds: ten a minute
 * per IP, then 429 `rate_limited` with `Retry-After`; another IP has its own window; a member
 * without `manage AiConfig` spends the same window (the limit precedes the 403); no binding, no limit.
 */

import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { describe, expect, it } from 'vitest'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()

async function admin() {
  const { user, tenant } = await createTestTenantWithUser(db, 'admin')
  return { tenant, cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)) }
}

/** A saved config's id nobody has: answered 404 without reaching a provider. */
const probe = (cookie: Record<string, string>, ip: string, env: ReturnType<typeof createTestEnv>) =>
  request(
    '/api/ai/config/test',
    { method: 'POST', headers: { ...cookie, 'cf-connecting-ip': ip } },
    { json: { configId: crypto.randomUUID() }, env }
  )

describe('POST /api/ai/config/test rate limit', () => {
  it('allows 10 a minute per IP, then 429 rate_limited with Retry-After', async () => {
    const env = createTestEnv() // ONE env = one KV shared by every request below
    const { cookie } = await admin()
    for (let i = 0; i < 10; i++) {
      expect((await probe(cookie, '198.51.100.20', env)).status, `probe ${i + 1}`).toBe(404)
    }
    const blocked = await probe(cookie, '198.51.100.20', env)
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect(await json(blocked)).toMatchObject({ statusCode: 429, code: 'rate_limited' })
    expect(stubs(env).kv.store.has('rl:ai-test:198.51.100.20')).toBe(true)
    expect((await probe(cookie, '198.51.100.21', env)).status).toBe(404)
  })

  it('counts a caller the 403 would refuse, as the route middleware did', async () => {
    const env = createTestEnv()
    const { tenant } = await admin()
    const member = await createTestUser(db)
    await linkUserToTenant(db, member.id, tenant.id, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, member.id, tenant.id))
    for (let i = 0; i < 10; i++) {
      expect((await probe(cookie, '198.51.100.22', env)).status).toBe(403)
    }
    expect((await probe(cookie, '198.51.100.22', env)).status).toBe(429)
  })

  it('limits nothing without the KV binding', async () => {
    const env = createTestEnv({ RATE_LIMIT_KV: undefined })
    const { cookie } = await admin()
    // Nothing is counted, so the order cannot matter: the twelve are sent together.
    const answers = await Promise.all(
      Array.from({ length: 12 }, async () => (await probe(cookie, '198.51.100.23', env)).status)
    )
    expect(answers).toEqual(Array(12).fill(404))
  })
})
