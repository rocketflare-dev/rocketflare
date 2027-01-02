/**
 * `GET /ws` upgrade auth: 426 without `Upgrade: websocket`, 401 without a cookie, 403 for
 * a tenant the user is not a member of. What an accepted upgrade forwards: `ws-identity.test.ts`.
 */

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
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it, vi } from 'vitest'
import { UPGRADE_REQUIRED_CODE } from '../../src/realtime/ws-router'

const db = setupTestDatabase()
const UPGRADE = { Upgrade: 'websocket', Connection: 'Upgrade' }

/** Capture what the route forwarded to the DO without changing the bindings mock. */
function spyHub(env: ReturnType<typeof createTestEnv>) {
  const hub = stubs(env).hub
  const forwarded: { idName: string; request: Request }[] = []
  const realGet = hub.get.bind(hub)
  vi.spyOn(hub, 'get').mockImplementation((id: { name: string }) => {
    const stub = realGet(id)
    return new Proxy(stub, {
      get: (target, prop: string) =>
        prop === 'fetch'
          ? async (input: Request | string, init?: RequestInit) => {
              const req = input instanceof Request ? input : new Request(input, init)
              forwarded.push({ idName: id.name, request: req })
              return (target.fetch as () => Promise<Response>)()
            }
          : target[prop],
    })
  })
  return forwarded
}

async function memberWithCookie() {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const token = await createTestSession(db, user.id, tenant.id)
  return { user, tenant, cookie: sessionCookieHeader(token) }
}

describe('GET /ws', () => {
  it('426 envelope when the request is not a WebSocket upgrade', async () => {
    const { cookie } = await memberWithCookie()
    const res = await request('/ws', { headers: cookie })
    expect(res.status).toBe(426)
    expect(await json(res)).toMatchObject({ statusCode: 426, code: UPGRADE_REQUIRED_CODE })
  })

  it('401 envelope without a session cookie', async () => {
    const res = await request('/ws', { headers: UPGRADE })
    expect(res.status).toBe(401)
    expect(await json(res)).toMatchObject({ statusCode: 401, code: 'unauthorized' })
  })

  it('403 for a tenant the user does not belong to', async () => {
    const { cookie } = await memberWithCookie()
    const other = await createTestTenant(db)
    const env = createTestEnv()
    const forwarded = spyHub(env)
    const res = await request(
      `/ws?tenantId=${other.id}`,
      { headers: { ...cookie, ...UPGRADE } },
      { env }
    )
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403, code: 'forbidden' })
    expect(forwarded).toHaveLength(0)
  })

  it('falls back to the session tenant when ?tenantId is omitted', async () => {
    const { tenant, cookie } = await memberWithCookie()
    const env = createTestEnv()
    const forwarded = spyHub(env)
    const res = await request('/ws', { headers: { ...cookie, ...UPGRADE } }, { env })
    expect(res.status).toBe(501)
    expect(forwarded[0]?.idName).toBe(tenant.id)
  })
})
