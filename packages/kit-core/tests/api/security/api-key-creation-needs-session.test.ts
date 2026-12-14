/**
 * Only a signed-in session creates an API key. A key acts within its stated scopes and expiry, so
 * it cannot mint another key (which would carry scopes and an expiry of its own choosing): the
 * route answers 403 `insufficient_scope` and stores nothing, and the service refuses it too, so a
 * rewritten route cannot skip the check. A session cookie still creates keys.
 */

import { apiKeys } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApiKeyAs } from '../../../src/identity/api-keys/api-key-admin'
import { buildAbility } from '../../../src/permissions/internal/abilities'

const db = setupTestDatabase()

async function keysOf(tenantId: string) {
  return db.select({ id: apiKeys.id }).from(apiKeys).where(eq(apiKeys.tenantId, tenantId))
}

describe('creating an API key needs a signed-in session', () => {
  it.each([[['write']], [['*']]])('a key scoped %j cannot create a key', async scopes => {
    const { user, tenant } = await createTestTenantWithUser(db, 'admin')
    const { key } = await createTestApiKey(db, tenant.id, user.id, {
      scopes,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    })
    const before = await keysOf(tenant.id)
    const res = await request(
      '/api/keys',
      { method: 'POST', headers: bearerHeader(key) },
      { json: { name: 'successor', scopes: ['read', 'write'] } }
    )
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403, code: 'insufficient_scope' })
    expect(await keysOf(tenant.id)).toEqual(before)
  })

  it('the service refuses a key-authenticated caller before it stores anything', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'admin')
    const before = await keysOf(tenant.id)
    const auth = {
      user: { id: user.id },
      session: { id: `api-key:${crypto.randomUUID()}` },
      ability: buildAbility(
        { role: 'admin', isGlobalAdmin: false, features: [], domainRoles: {} },
        kit.units
      ),
    }
    await expect(
      createApiKeyAs(
        { db, cfg: { APP_SLUG: 'rocketflare' }, tenantId: tenant.id, auth, defer: () => {} },
        { name: 'successor', scopes: ['read', 'write'] }
      )
    ).rejects.toMatchObject({ statusCode: 403, code: 'insufficient_scope' })
    expect(await keysOf(tenant.id)).toEqual(before)
  })

  it('a session cookie still creates a key', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'admin')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request(
      '/api/keys',
      { method: 'POST', headers: cookie },
      { json: { name: 'from a session', scopes: ['read'] } }
    )
    expect(res.status).toBe(201)
  })
})
