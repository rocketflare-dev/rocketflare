/**
 * `/api/keys`: admin+ list/create/revoke; plaintext once; soft revoke; tenant isolation.
 */

import { loadConfig } from '@kit-app/config'
import { activityEvents, apiKeys } from '@kit-app/db/schema'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { API_KEY_HANDLE_CHARS, apiKeyPrefix } from '../../src/crypto/internal/hash'

/** The app's key prefix (its slug, snake-cased, then `_`): the slug is the app's, not this package's. */
const PREFIX = apiKeyPrefix(loadConfig(createTestEnv()))
/** The stored handle: the app's prefix and the first characters of the key. */
const KEY_HANDLE = PREFIX.length + API_KEY_HANDLE_CHARS

const db = setupTestDatabase()

/** Row-level security off, a mode an app may run: only the query's own tenant filter is left. */
const queryFilterOnly = createTestEnv({ TENANT_SCOPE_MODE: 'off' })

async function actor(role: 'owner' | 'admin' | 'member') {
  const { user, tenant } = await createTestTenantWithUser(db, role)
  return {
    user,
    tenant,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
}

describe('/api/keys', () => {
  it('POST returns the plaintext once; GET lists only prefixes; the key authenticates', async () => {
    const a = await actor('admin')
    const res = await request(
      '/api/keys',
      { method: 'POST', headers: a.cookie },
      { json: { name: 'CI', scopes: ['read'] } }
    )
    expect(res.status).toBe(201)
    const created = await json<{ id: string; key: string; keyPrefix: string; scopes: string[] }>(
      res
    )
    expect(created.key).toMatch(new RegExp(`^${PREFIX}`))
    expect(created.keyPrefix).toBe(created.key.slice(0, KEY_HANDLE))
    expect(created.scopes).toEqual(['read'])
    const list = await json<{ items: Array<Record<string, unknown>> }>(
      await request('/api/keys', { headers: a.cookie })
    )
    const item = list.items.find(i => i.id === created.id) as Record<string, unknown>
    expect(item).toBeDefined()
    expect(item).not.toHaveProperty('key')
    expect(item).not.toHaveProperty('keyHash')
    expect(JSON.stringify(list)).not.toContain(created.key)
    const [row] = await db.select().from(apiKeys).where(eq(apiKeys.id, created.id))
    expect(row?.keyHash).not.toBe(created.key)
    const recorded = await db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.tenantId, a.tenant.id))
    expect(recorded).toMatchObject([
      { type: 'api_key.created', userId: a.user.id, metadata: { name: 'CI', scopes: ['read'] } },
    ])
    expect(JSON.stringify(recorded)).not.toContain(created.key)
    expect((await request('/api/tenant', { headers: bearerHeader(created.key) })).status).toBe(200)
  })

  it('member → 403 on list, create and revoke; unauthenticated → 401', async () => {
    const m = await actor('member')
    expect((await request('/api/keys', { headers: m.cookie })).status).toBe(403)
    const res = await request(
      '/api/keys',
      { method: 'POST', headers: m.cookie },
      { json: { name: 'x' } }
    )
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403, code: 'forbidden' })
    const { row } = await createTestApiKey(db, m.tenant.id, m.user.id)
    expect(
      (await request(`/api/keys/${row.id}`, { method: 'DELETE', headers: m.cookie })).status
    ).toBe(403)
    expect((await request('/api/keys')).status).toBe(401)
  })

  it('DELETE soft-revokes, whoever made the key: row stays, key stops working, 404 for another tenant', async () => {
    const o = await actor('owner')
    const admin = await createTestUser(db)
    await linkUserToTenant(db, admin.id, o.tenant.id, 'admin')
    const adminCookie = sessionCookieHeader(await createTestSession(db, admin.id, o.tenant.id))
    const created = await json<{ id: string; key: string }>(
      await request(
        '/api/keys',
        { method: 'POST', headers: adminCookie },
        { json: { name: 'temp' } }
      )
    )
    const other = await actor('owner')
    const theirs = await json<{ items: unknown[]; pagination: { total: number } }>(
      await request('/api/keys', { headers: other.cookie }, { env: queryFilterOnly })
    )
    expect(theirs).toMatchObject({ items: [], pagination: { total: 0 } })
    const refused = await request(
      `/api/keys/${created.id}`,
      { method: 'DELETE', headers: other.cookie },
      { env: queryFilterOnly }
    )
    expect(refused.status).toBe(404)
    expect((await request('/api/tenant', { headers: bearerHeader(created.key) })).status).toBe(200)
    expect(
      (await request(`/api/keys/${created.id}`, { method: 'DELETE', headers: o.cookie })).status
    ).toBe(204)
    const [row] = await db.select().from(apiKeys).where(eq(apiKeys.id, created.id))
    expect(row?.revokedAt).not.toBeNull()
    expect((await request('/api/tenant', { headers: bearerHeader(created.key) })).status).toBe(401)
    const list = await json<{ items: Array<{ id: string; revokedAt: string | null }> }>(
      await request('/api/keys', { headers: o.cookie })
    )
    expect(list.items.find(i => i.id === created.id)?.revokedAt).toBeTruthy()
  })

  it('expiresAt is honoured and lastUsedAt is stamped on use', async () => {
    const o = await actor('owner')
    const created = await json<{ id: string; key: string }>(
      await request(
        '/api/keys',
        { method: 'POST', headers: o.cookie },
        { json: { name: 'exp', expiresAt: new Date(Date.now() + 60_000).toISOString() } }
      )
    )
    expect((await request('/api/tenant', { headers: bearerHeader(created.key) })).status).toBe(200)
    const [row] = await db.select().from(apiKeys).where(eq(apiKeys.id, created.id))
    expect(row?.lastUsedAt).not.toBeNull()
    await db
      .update(apiKeys)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(apiKeys.id, created.id))
    expect((await request('/api/tenant', { headers: bearerHeader(created.key) })).status).toBe(401)
  })

  it('a Bearer request acts as the creator with their role (member key cannot create keys)', async () => {
    const o = await actor('owner')
    const member = await createTestUser(db)
    await linkUserToTenant(db, member.id, o.tenant.id, 'member')
    const { key } = await createTestApiKey(db, o.tenant.id, member.id)
    expect(
      (
        await request(
          '/api/keys',
          { method: 'POST', headers: bearerHeader(key) },
          { json: { name: 'x' } }
        )
      ).status
    ).toBe(403)
    expect((await request('/api/members', { headers: bearerHeader(key) })).status).toBe(200)
  })
})
