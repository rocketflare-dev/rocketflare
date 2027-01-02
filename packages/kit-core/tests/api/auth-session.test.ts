/**
 * Cookie + Bearer authentication: `/auth/session`, `authMiddleware` codes, sliding expiry,
 * logout, select-tenant.
 */

import { tenants, tenantUsers, userSessions, users } from '@kit-app/db/schema'
import { contracts } from '@kit-app/shared/contracts'
import { FEATURE_FLAGS, FEATURE_KEYS } from '@kit-app/shared/features'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import { runsAheadOfRolloutIn } from '@rocketflare/kit-contracts/registry/roles'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenant,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { describe, expect, inject, it, vi } from 'vitest'
import { hashToken } from '../../src/crypto/internal/hash'
import { SESSION_COOKIE_NAME } from '../../src/identity/sessions/cookies'
import { signOutOfEverySession } from '../../src/identity/sessions/session-actions'

// Multi-tenant behaviour: the mode is pinned here, whatever TENANCY_MODE .env.test sets.
vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()
const seed = inject('seed')

describe('GET /auth/session', () => {
  it('401 unauthorized without a cookie', async () => {
    const res = await request('/auth/session')
    expect(res.status).toBe(401)
    expect(await json(res)).toMatchObject({ statusCode: 401, code: ERROR_CODES.unauthorized })
  })

  it('401 for an unknown token', async () => {
    const res = await request('/auth/session', { headers: sessionCookieHeader('nope') })
    expect(res.status).toBe(401)
  })

  it('returns the session response for the seeded owner', async () => {
    const res = await request('/auth/session', { headers: sessionCookieHeader(seed.sessionToken) })
    expect(res.status).toBe(200)
    const body = await json<SessionResponse>(res)
    expect(body.user.email).toBe(seed.user.email)
    expect(body.tenant).toMatchObject({ id: seed.tenant.id, slug: seed.tenant.slug, role: 'owner' })
    expect(body.tenants.map(t => t.id)).toContain(seed.tenant.id)
    expect(body.permissions.length).toBeGreaterThan(0)
    // A fresh database is every flag at its registry default — so an installed plugin whose flag
    // defaults ON is on here, and a bare checkout has none.
    // An owner the app runs ahead of rollout (`aheadOfRollout` on its role contracts; none in the
    // kit) sees every flag the deployment ships, whatever its default.
    const ahead = runsAheadOfRolloutIn(contracts.roles, 'owner')
    expect(body.features).toEqual(
      FEATURE_KEYS.filter(
        k => (ahead || FEATURE_FLAGS[k].defaultState === 'on') && !FEATURE_FLAGS[k].environmentGated
      )
    )
    expect(body).toMatchObject({
      tenancyMode: 'multi',
      signupMode: 'invite_only',
      version: 'test',
    })
    expect(body.accessRequest).toBeNull()
  })

  it('200 with tenant: null for a user with no membership', async () => {
    const user = await createTestUser(db)
    const token = await createTestSession(db, user.id)
    const res = await request('/auth/session', { headers: sessionCookieHeader(token) })
    expect(res.status).toBe(200)
    const body = await json<SessionResponse>(res)
    expect(body.tenant).toBeNull()
    expect(body.tenants).toEqual([])
    expect(body.permissions).toEqual([])
  })

  it('401 for an expired session and deletes the row', async () => {
    const user = await createTestUser(db)
    const token = await createTestSession(db, user.id, null, { expiresInDays: -1 })
    const res = await request('/auth/session', { headers: sessionCookieHeader(token) })
    expect(res.status).toBe(401)
    const rows = await db
      .select()
      .from(userSessions)
      .where(eq(userSessions.tokenHash, await hashToken(token)))
    expect(rows).toHaveLength(0)
  })

  it('slides the expiry when the last touch is over an hour old', async () => {
    const user = await createTestUser(db)
    const token = await createTestSession(db, user.id, null, { expiresInDays: 3 })
    const tokenHash = await hashToken(token)
    await db
      .update(userSessions)
      .set({ lastSeenAt: new Date(Date.now() - 2 * 60 * 60 * 1000) })
      .where(eq(userSessions.tokenHash, tokenHash))
    const res = await request('/auth/session', { headers: sessionCookieHeader(token) })
    expect(res.status).toBe(200)
    const [row] = await db.select().from(userSessions).where(eq(userSessions.tokenHash, tokenHash))
    expect(row?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000)
    expect(row?.lastSeenAt.getTime()).toBeGreaterThan(Date.now() - 60_000)
  })

  it('403 blocked for a blocked user', async () => {
    const user = await createTestUser(db, { blockedAt: new Date() })
    const token = await createTestSession(db, user.id)
    const res = await request('/auth/session', { headers: sessionCookieHeader(token) })
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ code: ERROR_CODES.blocked })
  })

  it('falls back to another membership when the selected tenant is stale', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const other = await createTestTenant(db)
    const token = await createTestSession(db, user.id, other.id) // not a member of `other`
    const res = await request('/auth/session', { headers: sessionCookieHeader(token) })
    const body = await json<SessionResponse>(res)
    expect(body.tenant?.id).toBe(tenant.id)
  })
})

describe('authMiddleware on /api/*', () => {
  it('401 unauthorized without credentials', async () => {
    const res = await request('/api/members')
    expect(res.status).toBe(401)
    expect(await json(res)).toMatchObject({ statusCode: 401, code: ERROR_CODES.unauthorized })
  })

  it('cookie path: 200 for the seeded owner', async () => {
    const res = await request('/api/tenant', { headers: sessionCookieHeader(seed.sessionToken) })
    expect(res.status).toBe(200)
    expect(await json(res)).toMatchObject({ id: seed.tenant.id, slug: seed.tenant.slug })
  })

  it('bearer path: the seeded API key resolves the tenant', async () => {
    const res = await request('/api/tenant', { headers: bearerHeader(seed.apiKey) })
    expect(res.status).toBe(200)
    expect(await json(res)).toMatchObject({ id: seed.tenant.id })
  })

  it('bearer path: invalid key → 401', async () => {
    const res = await request('/api/tenant', { headers: bearerHeader('rocketflare_not_a_key') })
    expect(res.status).toBe(401)
  })

  it('bearer path: revoked and expired keys → 401', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const revoked = await createTestApiKey(db, tenant.id, user.id, { revokedAt: new Date() })
    const expired = await createTestApiKey(db, tenant.id, user.id, {
      expiresAt: new Date(Date.now() - 1000),
    })
    expect((await request('/api/tenant', { headers: bearerHeader(revoked.key) })).status).toBe(401)
    expect((await request('/api/tenant', { headers: bearerHeader(expired.key) })).status).toBe(401)
  })

  it('bearer path: key whose creator left the tenant → 401', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'admin')
    const { key } = await createTestApiKey(db, tenant.id, user.id)
    const other = await createTestUser(db)
    await linkUserToTenant(db, other.id, tenant.id, 'owner')
    const ownerToken = await createTestSession(db, other.id, tenant.id)
    const removed = await request(`/api/members/${user.id}`, {
      method: 'DELETE',
      headers: sessionCookieHeader(ownerToken),
    })
    expect(removed.status).toBe(204)
    expect((await request('/api/tenant', { headers: bearerHeader(key) })).status).toBe(401)
  })

  it('bearer path: /auth/session does not accept API keys', async () => {
    const res = await request('/auth/session', { headers: bearerHeader(seed.apiKey) })
    expect(res.status).toBe(401)
  })

  it('403 no_tenant for a session without membership on a tenant route', async () => {
    const user = await createTestUser(db)
    const token = await createTestSession(db, user.id)
    const res = await request('/api/members', { headers: sessionCookieHeader(token) })
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403, code: ERROR_CODES.noTenant })
  })

  it('403 tenant_suspended when the tenant is suspended', async () => {
    const { user, tenant } = await createTestTenantWithUser(
      db,
      'owner',
      {},
      { status: 'suspended' }
    )
    const token = await createTestSession(db, user.id, tenant.id)
    const res = await request('/api/members', { headers: sessionCookieHeader(token) })
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ code: ERROR_CODES.tenantSuspended })
    await db.update(tenants).set({ status: 'active' }).where(eq(tenants.id, tenant.id))
  })
})

describe('POST /auth/select-tenant', () => {
  it('switches the session and 403s for a non-member tenant', async () => {
    const user = await createTestUser(db)
    const a = await createTestTenant(db)
    const b = await createTestTenant(db)
    const other = await createTestTenant(db)
    await linkUserToTenant(db, user.id, a.id, 'owner')
    await linkUserToTenant(db, user.id, b.id, 'member')
    // Somebody belongs to the third one, only not this person.
    await linkUserToTenant(db, (await createTestUser(db)).id, other.id, 'owner')
    const token = await createTestSession(db, user.id, a.id)
    const ok = await request(
      '/auth/select-tenant',
      { method: 'POST', headers: sessionCookieHeader(token) },
      { json: { tenantId: b.id } }
    )
    expect(ok.status).toBe(200)
    expect((await json<SessionResponse>(ok)).tenant?.id).toBe(b.id)
    const denied = await request(
      '/auth/select-tenant',
      { method: 'POST', headers: sessionCookieHeader(token) },
      { json: { tenantId: other.id } }
    )
    expect(denied.status).toBe(403)
    const still = await request('/auth/session', { headers: sessionCookieHeader(token) })
    expect((await json<SessionResponse>(still)).tenant?.id).toBe(b.id)
  })

  it('400 validation envelope for a non-uuid', async () => {
    const res = await request(
      '/auth/select-tenant',
      { method: 'POST', headers: sessionCookieHeader(seed.sessionToken) },
      { json: { tenantId: 'nope' } }
    )
    expect(res.status).toBe(400)
    expect(await json(res)).toMatchObject({ statusCode: 400, code: ERROR_CODES.validationFailed })
  })
})

describe('POST /auth/logout', () => {
  it('deletes the session row and clears the cookie', async () => {
    const user = await createTestUser(db)
    const token = await createTestSession(db, user.id)
    const res = await request('/auth/logout', {
      method: 'POST',
      headers: sessionCookieHeader(token),
    })
    expect(res.status).toBe(204)
    const setCookie = res.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`)
    expect(setCookie).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/)
    const rows = await db
      .select()
      .from(userSessions)
      .where(eq(userSessions.tokenHash, await hashToken(token)))
    expect(rows).toHaveLength(0)
    expect((await request('/auth/session', { headers: sessionCookieHeader(token) })).status).toBe(
      401
    )
  })

  it('a blocked person signing out deletes the session, so unblocking cannot revive it', async () => {
    const user = await createTestUser(db, { blockedAt: new Date() })
    const token = await createTestSession(db, user.id)
    const res = await request('/auth/logout', {
      method: 'POST',
      headers: sessionCookieHeader(token),
    })
    expect(res.status).toBe(204)
    expect(res.headers.get('set-cookie') ?? '').toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/)
    const rows = await db
      .select()
      .from(userSessions)
      .where(eq(userSessions.tokenHash, await hashToken(token)))
    expect(rows).toHaveLength(0)
    await db.update(users).set({ blockedAt: null }).where(eq(users.id, user.id))
    expect((await request('/auth/session', { headers: sessionCookieHeader(token) })).status).toBe(
      401
    )
  })

  it('signing out of a session on a suspended organisation deletes it', async () => {
    const { user, tenant } = await createTestTenantWithUser(
      db,
      'member',
      {},
      { status: 'suspended' }
    )
    const token = await createTestSession(db, user.id, tenant.id)
    const res = await request('/auth/logout', {
      method: 'POST',
      headers: sessionCookieHeader(token),
    })
    expect(res.status).toBe(204)
    const rows = await db
      .select()
      .from(userSessions)
      .where(eq(userSessions.tokenHash, await hashToken(token)))
    expect(rows).toHaveLength(0)
  })

  it('204 even without a session', async () => {
    expect((await request('/auth/logout', { method: 'POST' })).status).toBe(204)
  })
})

describe('POST /auth/logout/everywhere', () => {
  const everywhere = (token?: string) =>
    request('/auth/logout/everywhere', {
      method: 'POST',
      headers: token ? sessionCookieHeader(token) : {},
    })
  const status = async (token: string) =>
    (await request('/auth/session', { headers: sessionCookieHeader(token) })).status

  it("ends every session of the caller, in every organisation, and nobody else's", async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const other = await createTestTenant(db)
    await linkUserToTenant(db, user.id, other.id, 'member')
    const here = await createTestSession(db, user.id, tenant.id)
    const phone = await createTestSession(db, user.id, other.id)
    const colleague = await createTestUser(db)
    await linkUserToTenant(db, colleague.id, tenant.id, 'member')
    const theirs = await createTestSession(db, colleague.id, tenant.id)

    const res = await everywhere(here)

    expect(res.status).toBe(204)
    expect(res.headers.get('set-cookie') ?? '').toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/)
    expect(await status(here)).toBe(401)
    expect(await status(phone)).toBe(401)
    expect(await status(theirs)).toBe(200)
  })

  it('ends nothing when it cannot tell whose sockets to close, so it can be tried again', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const token = await createTestSession(db, user.id, tenant.id)
    const refuse = () => {
      throw new Error('no reads')
    }
    const noReads = new Proxy(db, {
      get: (target, key) =>
        key === 'select' || key === 'selectDistinct' || key === 'query'
          ? refuse
          : Reflect.get(target, key),
    })
    const deps = { db: noReads } as unknown as Parameters<typeof signOutOfEverySession>[0]
    const jar = {} as Parameters<typeof signOutOfEverySession>[1]
    const auth = { user } as Parameters<typeof signOutOfEverySession>[2]
    await expect(signOutOfEverySession(deps, jar, auth)).rejects.toThrow('no reads')
    expect(await status(token)).toBe(200)
  })

  it('works from a suspended organisation', async () => {
    const { user, tenant } = await createTestTenantWithUser(
      db,
      'member',
      {},
      { status: 'suspended' }
    )
    const token = await createTestSession(db, user.id, tenant.id)
    expect((await everywhere(token)).status).toBe(204)
    expect(await status(token)).toBe(401)
  })

  it('401 without a session, and for an API key', async () => {
    expect((await everywhere()).status).toBe(401)
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const session = await createTestSession(db, user.id, tenant.id)
    const { key } = await createTestApiKey(db, tenant.id, user.id)
    const res = await request('/auth/logout/everywhere', {
      method: 'POST',
      headers: bearerHeader(key),
    })
    expect(res.status).toBe(401)
    expect(await status(session)).toBe(200)
  })

  it('refuses another site', async () => {
    const user = await createTestUser(db)
    const token = await createTestSession(db, user.id)
    const res = await request('/auth/logout/everywhere', {
      method: 'POST',
      headers: { ...sessionCookieHeader(token), Origin: 'https://evil.test' },
    })
    expect(res.status).toBe(403)
    expect(await status(token)).toBe(200)
  })
})

describe('a suspended organisation in the session', () => {
  /** A person in `suspended` (the older membership) and `active` (the newer one). */
  async function memberOfBoth() {
    const user = await createTestUser(db)
    const suspended = await createTestTenant(db, { status: 'suspended' })
    const active = await createTestTenant(db)
    await linkUserToTenant(db, user.id, suspended.id, 'member')
    await linkUserToTenant(db, user.id, active.id, 'member')
    await db
      .update(tenantUsers)
      .set({ joinedAt: new Date(Date.now() - 60_000) })
      .where(and(eq(tenantUsers.userId, user.id), eq(tenantUsers.tenantId, suspended.id)))
    return { user, suspended, active }
  }

  async function selectedTenantOf(token: string) {
    const [row] = await db
      .select({ selected: userSessions.selectedTenantId })
      .from(userSessions)
      .where(eq(userSessions.tokenHash, await hashToken(token)))
    return row?.selected
  }

  const selectTenant = (token: string, tenantId: string) =>
    request(
      '/auth/select-tenant',
      { method: 'POST', headers: sessionCookieHeader(token) },
      { json: { tenantId } }
    )

  it('selecting a suspended organisation is refused and leaves the selection alone', async () => {
    const { user, suspended, active } = await memberOfBoth()
    const token = await createTestSession(db, user.id, active.id)
    const res = await selectTenant(token, suspended.id)
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ code: ERROR_CODES.tenantSuspended })
    expect(await selectedTenantOf(token)).toBe(active.id)
    expect((await request('/api/tenant', { headers: sessionCookieHeader(token) })).status).toBe(200)
  })

  it('a session whose organisation is suspended after selection can switch away', async () => {
    const { user, suspended, active } = await memberOfBoth()
    const token = await createTestSession(db, user.id, suspended.id)
    const cookie = sessionCookieHeader(token)

    // Its data stays unreachable…
    const denied = await request('/api/tenant', { headers: cookie })
    expect(denied.status).toBe(403)
    expect(await json(denied)).toMatchObject({ code: ERROR_CODES.tenantSuspended })

    // …but the session says why, with no organisation and no permissions, and lists the others.
    const session = await request('/auth/session', { headers: cookie })
    expect(session.status).toBe(200)
    const body = await json<SessionResponse>(session)
    expect(body.tenant).toBeNull()
    expect(body.permissions).toEqual([])
    expect(body.suspendedTenant).toMatchObject({ id: suspended.id, slug: suspended.slug })
    expect(body.tenants.map(t => t.id).sort()).toEqual([suspended.id, active.id].sort())
    expect(await selectedTenantOf(token)).toBe(suspended.id)

    const switched = await selectTenant(token, active.id)
    expect(switched.status).toBe(200)
    const after = await json<SessionResponse>(switched)
    expect(after.tenant?.id).toBe(active.id)
    expect(after.suspendedTenant).toBeUndefined()
    expect((await request('/api/tenant', { headers: cookie })).status).toBe(200)
  })

  it('a session whose organisation is suspended cannot select it again', async () => {
    const { user, suspended } = await memberOfBoth()
    const token = await createTestSession(db, user.id, suspended.id)
    const res = await selectTenant(token, suspended.id)
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ code: ERROR_CODES.tenantSuspended })
  })

  it('a fresh sign-in lands on the active membership, not the older suspended one', async () => {
    const { user, active } = await memberOfBoth()
    const res = await request(
      '/auth/dev-login',
      { method: 'POST' },
      { json: { email: user.email } }
    )
    expect(res.status).toBe(200)
    const token = res.headers
      .getSetCookie()
      .find(c => c.startsWith(`${SESSION_COOKIE_NAME}=`))
      ?.split(';')[0]
      ?.split('=')[1] as string
    expect(await selectedTenantOf(token)).toBe(active.id)
    expect((await request('/api/tenant', { headers: sessionCookieHeader(token) })).status).toBe(200)
  })
})

describe('GET /auth/methods', () => {
  it('lists magic link, configured providers and devLogin in development', async () => {
    const res = await request('/auth/methods')
    expect(res.status).toBe(200)
    // An installed plugin may add `pluginMethods` (the example plugin does, in development); the
    // kit's own answer is the rest, and is pinned exactly.
    const { pluginMethods: _plugins, ...body } = await json<Record<string, unknown>>(res)
    expect(body).toEqual({
      magicLink: true,
      providers: ['google', 'microsoft'],
      devLogin: true,
    })
  })

  it('hides unconfigured providers and devLogin outside development', async () => {
    const res = await request(
      '/auth/methods',
      {},
      {
        env: (
          await import('@rocketflare/kit-platform-cloudflare/testing/internal/bindings')
        ).createTestEnv({
          APP_ENV: 'staging',
          GOOGLE_CLIENT_ID: '',
          GOOGLE_CLIENT_SECRET: '',
        }),
      }
    )
    const { pluginMethods: _plugins, ...body } = await json<Record<string, unknown>>(res)
    expect(body).toEqual({ magicLink: true, providers: ['microsoft'], devLogin: false })
  })

  it('names ALLOWED_EMAIL_DOMAINS, as they parse, so the login page can ask for one', async () => {
    const { createTestEnv } = await import(
      '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
    )
    const res = await request(
      '/auth/methods',
      {},
      { env: createTestEnv({ ALLOWED_EMAIL_DOMAINS: '@Acme.test, acme.co.test' }) }
    )
    const body = await json<{ allowedEmailDomains?: string[] }>(res)
    expect(body.allowedEmailDomains).toEqual(['acme.test', 'acme.co.test'])
  })
})
