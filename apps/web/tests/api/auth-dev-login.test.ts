/**
 * `POST /auth/dev-login`: development only — 404 elsewhere; creates/finds the user, bypasses
 * gating, sets the cookie, answers with the session response.
 */

import { SESSION_COOKIE_NAME } from '@rocketflare/kit-core/identity/sessions/cookies'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenantWithUser,
  createTestUser,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { users } from '@/db/schema'

// Multi-tenant behaviour: the mode is pinned here, whatever TENANCY_MODE .env.test sets.
vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()

const devLogin = (body: unknown, env = createTestEnv()) =>
  request('/auth/dev-login', { method: 'POST' }, { json: body, env })

describe('POST /auth/dev-login', () => {
  it('404 envelope outside development', async () => {
    for (const APP_ENV of ['staging', 'production'] as const) {
      const res = await devLogin({ email: 'x@example.test' }, createTestEnv({ APP_ENV }))
      expect(res.status).toBe(404)
      expect(await json(res)).toMatchObject({ statusCode: 404 })
    }
  })

  it('creates an unknown user (bypassing invite_only) and sets the cookie', async () => {
    const email = `dev_${uniqueId().toLowerCase()}@example.test`
    const res = await devLogin({ email, name: 'Dev Person' })
    expect(res.status).toBe(200)
    const body = await json<{ user: { email: string; name: string }; tenant: unknown }>(res)
    expect(body.user).toMatchObject({ email, name: 'Dev Person' })
    expect(body.tenant).toBeNull()
    const cookie = res.headers
      .getSetCookie()
      .find(c => c.startsWith(`${SESSION_COOKIE_NAME}=`)) as string
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('Secure')
    expect(cookie).toContain('Path=/')
    const token = cookie.split(';')[0]?.split('=')[1] as string
    expect((await request('/auth/session', { headers: sessionCookieHeader(token) })).status).toBe(
      200
    )
    const [row] = await db.select().from(users).where(eq(users.email, email))
    expect(row?.emailVerifiedAt).not.toBeNull()
  })

  it('finds an existing member and selects their tenant', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'admin')
    const res = await devLogin({ email: user.email })
    const body = await json<{ tenant: { id: string; role: string } }>(res)
    expect(body.tenant).toMatchObject({ id: tenant.id, role: 'admin' })
  })

  it('refuses a blocked user with 403', async () => {
    const user = await createTestUser(db, { blockedAt: new Date() })
    const res = await devLogin({ email: user.email })
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ code: 'blocked' })
  })

  it('400 envelope for an invalid body', async () => {
    const res = await devLogin({ email: 'nope' })
    expect(res.status).toBe(400)
    expect(await json(res)).toMatchObject({ code: 'validation_failed' })
  })
})
