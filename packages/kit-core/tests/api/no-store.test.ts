/**
 * `Cache-Control: no-store` on API answers (`http/middleware/security-headers.ts`), through the real
 * app: every answer under `/api`, `/auth`, `/oauth`, `/mcp` and a unit's own prefix, an error's and a
 * redirect's included, unless its handler set a `Cache-Control`. The OAuth discovery documents and
 * paths outside the API's prefixes are left alone. A stored file keeping its private cache and its
 * 304 is `files.test.ts`, a public site keeping its own rules `kit-sdk`'s `site-visitors.test.ts`.
 */
import { createApp } from '@kit-app/api/index'
import { kit } from '@kit-app/kit'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'
import { createRouter } from '../../src/http/router'
import type { CoreUnit } from '../../src/units/units'

const ID = 'no-store-fixture'
const router = createRouter()
router.get('/plain', c => c.json({ ok: true }))
router.get('/own', c => c.json({ ok: true }, 200, { 'Cache-Control': 'private, max-age=60' }))
router.get('/stream', c => c.body(new ReadableStream({ start: s => s.close() })))
// Its headers are immutable, as those of a `fetch` answer handed straight back are.
router.get('/passthrough', () => Response.redirect('https://vendor.example/file', 302))
router.get('/throws', () => {
  throw new Error('on purpose')
})
const unit = {
  id: ID,
  kind: 'plugin',
  shared: { id: ID, label: 'No-store fixture' },
  mounts: [[`/api/${ID}`, router]],
  apiPrefixes: ['/no-store-vendor'],
} as unknown as CoreUnit
const app = createApp([...kit.units, unit] as never)

const db = setupTestDatabase()

async function cacheControlOf(path: string, init: RequestInit = {}) {
  const res = await request(path, init, { app })
  await res.body?.cancel()
  return { status: res.status, cacheControl: res.headers.get('Cache-Control') }
}
async function signedIn(): Promise<RequestInit> {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  return { headers: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)) }
}

describe('an API answer is never stored', () => {
  it('a session, a list and a unit’s route carry no-store', async () => {
    const init = await signedIn()
    for (const path of ['/auth/session', '/api/notifications', `/api/${ID}/plain`]) {
      expect(await cacheControlOf(path, init), path).toEqual({
        status: 200,
        cacheControl: 'no-store',
      })
    }
  })

  it.each([
    ['no session', '/api/notifications', 401],
    ['no such route', '/api/nowhere-at-all', 404],
    ['no such sign-in route', '/auth/nowhere-at-all', 404],
    ['nothing under a unit’s own prefix', '/no-store-vendor/nowhere', 404],
  ])('so do errors: %s', async (_, path, status) => {
    expect(await cacheControlOf(path)).toEqual({ status, cacheControl: 'no-store' })
  })

  it('so do a throw, a stream and an answer whose headers are immutable, which stay as they were', async () => {
    const init = await signedIn()
    expect(await cacheControlOf(`/api/${ID}/throws`, init)).toEqual({
      status: 500,
      cacheControl: 'no-store',
    })
    expect((await cacheControlOf(`/api/${ID}/stream`, init)).cacheControl).toBe('no-store')
    const res = await request(`/api/${ID}/passthrough`, init, { app })
    expect([res.status, res.headers.get('location')]).toEqual([302, 'https://vendor.example/file'])
    expect(res.headers.get('Cache-Control')).toBe('no-store')
  })
})

describe('what it leaves alone', () => {
  it('a Cache-Control the handler set', async () => {
    expect((await cacheControlOf(`/api/${ID}/own`, await signedIn())).cacheControl).toBe(
      'private, max-age=60'
    )
  })

  it('the OAuth discovery documents, and a path outside the API', async () => {
    for (const path of ['/.well-known/oauth-authorization-server', '/settings/profile']) {
      expect((await cacheControlOf(path)).cacheControl, path).toBeNull()
    }
  })
})
