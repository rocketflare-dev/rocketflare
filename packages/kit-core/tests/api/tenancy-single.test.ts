/**
 * TENANCY_MODE=single: the multi-org surface answers 404 `tenancy_mode_single`; every admitted
 * user is auto-joined to the single tenant as member; the session reports the mode; the schema is
 * untouched (the same routes work for members/invitations/settings).
 */

import { tenants, tenantUsers, users } from '@kit-app/db/schema'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestGlobalAdmin,
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { getSingleTenant } from '../../src/org/internal/tenant-creation'

const db = setupTestDatabase()
const env = createTestEnv({ TENANCY_MODE: 'single' })
const getTenantRow = (id: string) => db.query.tenants.findFirst({ where: eq(tenants.id, id) })

describe('single-tenant mode', () => {
  it('disabled routes → 404 tenancy_mode_single', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const admin = await createTestGlobalAdmin(db)
    const adminCookie = sessionCookieHeader(await createTestSession(db, admin.id))
    const cases: Array<[string, RequestInit, unknown]> = [
      ['/api/tenants', { method: 'POST', headers: cookie }, { name: 'x' }],
      ['/api/tenant', { method: 'DELETE', headers: cookie }, { confirm: tenant.slug }],
      ['/auth/select-tenant', { method: 'POST', headers: cookie }, { tenantId: tenant.id }],
      // The issuer-org link is IdP-managed tenancy's, which refuses single mode; and the one
      // tenant is the deployment, so a global admin cannot delete it either.
      [
        `/api/admin/tenants/${tenant.id}/external-org`,
        { method: 'PUT', headers: adminCookie },
        { externalOrgId: 'org_1' },
      ],
      [
        `/api/admin/tenants/${tenant.id}`,
        { method: 'DELETE', headers: adminCookie },
        { confirm: tenant.slug },
      ],
    ]
    for (const [path, init, body] of cases) {
      const res = await request(path, init, { env, json: body })
      expect(res.status, path).toBe(404)
      expect(await json(res), path).toMatchObject({ statusCode: 404, code: 'tenancy_mode_single' })
    }
    expect((await getTenantRow(tenant.id))?.externalOrgId ?? null).toBeNull()
  })

  it('the admin console lists the one organisation', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const admin = await createTestGlobalAdmin(db)
    const adminCookie = sessionCookieHeader(await createTestSession(db, admin.id))
    const res = await request(
      `/api/admin/tenants?q=${tenant.slug}`,
      { headers: adminCookie },
      { env }
    )
    expect(res.status).toBe(200)
    const body = await json<{ items: Array<{ id: string }> }>(res)
    expect(body.items.map(t => t.id)).toEqual([tenant.id])
  })

  it('kept routes still work and /auth/session reports tenancyMode: single', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    expect((await request('/api/members', { headers: cookie }, { env })).status).toBe(200)
    expect((await request('/api/tenant/settings', { headers: cookie }, { env })).status).toBe(200)
    expect((await request('/api/tenants', { headers: cookie }, { env })).status).toBe(200)
    expect((await request('/api/tenant', { headers: cookie }, { env })).status).toBe(200)
    const renamed = await request(
      '/api/tenant',
      { method: 'PATCH', headers: cookie },
      { json: { name: 'Workspace' }, env }
    )
    expect(renamed.status).toBe(200)
    const session = await json<{ tenancyMode: string; tenant: { id: string } }>(
      await request('/auth/session', { headers: cookie }, { env })
    )
    expect(session.tenancyMode).toBe('single')
    expect(session.tenant.id).toBe(tenant.id)
  })

  it('auto-join: a new dev-login user lands in the single tenant as member', async () => {
    const single = await getSingleTenant(db)
    expect(single).not.toBeNull()
    const email = `single_join_${uniqueId().toLowerCase()}@example.test`
    const res = await request('/auth/dev-login', { method: 'POST' }, { json: { email }, env })
    expect(res.status).toBe(200)
    const body = await json<{ tenant: { id: string; role: string } }>(res)
    expect(body.tenant).toMatchObject({ id: single?.id, role: 'member' })
    const [u] = await db.select().from(users).where(eq(users.email, email))
    const [m] = await db
      .select()
      .from(tenantUsers)
      .where(and(eq(tenantUsers.userId, u?.id ?? ''), eq(tenantUsers.tenantId, single?.id ?? '')))
    expect(m?.role).toBe('member')
  })
})
