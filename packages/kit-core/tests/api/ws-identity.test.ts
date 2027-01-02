/**
 * `GET /ws` through the platform's hub: the identity the hub receives is the one the route
 * resolved from the session — a client sending the hub's own identity headers, or another
 * tenant's id in them, changes nothing — and a deployment whose platform has no hub fails the
 * upgrade instead of reaching anything.
 */

import { HUB_HEADERS } from '@rocketflare/kit-platform-cloudflare/internal/hub-headers'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it, vi } from 'vitest'

const db = setupTestDatabase()
const UPGRADE = { Upgrade: 'websocket', Connection: 'Upgrade' }

/** What reached the tenant objects' `fetch`, by object name. */
function forwardedTo(env: ReturnType<typeof createTestEnv>) {
  const hub = stubs(env).hub
  const forwarded: { idName: string; request: Request }[] = []
  const realGet = hub.get.bind(hub)
  vi.spyOn(hub, 'get').mockImplementation((id: { name: string }) => {
    const stub = realGet(id)
    return new Proxy(stub, {
      get: (target, prop: string) =>
        prop === 'fetch'
          ? async (req: Request) => {
              forwarded.push({ idName: id.name, request: req })
              return new Response('DO stub', { status: 501 })
            }
          : target[prop],
    })
  })
  return forwarded
}

describe('GET /ws identity', () => {
  it("ignores the client's identity headers and forwards the session's", async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const other = await createTestTenant(db)
    const env = createTestEnv()
    const forwarded = forwardedTo(env)
    const forgedSession = crypto.randomUUID()

    const res = await request(
      `/ws?tenantId=${tenant.id}`,
      {
        headers: {
          ...cookie,
          ...UPGRADE,
          [HUB_HEADERS.tenantId]: other.id,
          [HUB_HEADERS.userId]: crypto.randomUUID(),
          [HUB_HEADERS.sessionId]: forgedSession,
        },
      },
      { env }
    )

    expect(res.status).toBe(501)
    expect(forwarded).toHaveLength(1)
    const [{ idName, request: req }] = forwarded
    expect(idName).toBe(tenant.id)
    expect(req.headers.get('Upgrade')).toBe('websocket')
    expect(req.headers.get(HUB_HEADERS.tenantId)).toBe(tenant.id)
    expect(req.headers.get(HUB_HEADERS.userId)).toBe(user.id)
    expect(req.headers.get(HUB_HEADERS.sessionId)).toMatch(/^[0-9a-f-]{36}$/)
    expect(req.headers.get(HUB_HEADERS.sessionId)).not.toBe(forgedSession)
    expect(req.headers.get('Cookie')).toBeNull()
  })

  it('a platform without a hub answers the upgrade with a 500 envelope, as before', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const env = createTestEnv({ NOTIFICATIONS_HUB: undefined })
    const res = await request(
      `/ws?tenantId=${tenant.id}`,
      { headers: { ...cookie, ...UPGRADE } },
      {
        env,
      }
    )
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ statusCode: 500 })
  })
})
