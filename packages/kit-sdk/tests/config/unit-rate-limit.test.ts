/**
 * `rateLimit({ name, limit, window, key? })` (`@rocketflare/kit-sdk/http`): a unit's own limit on
 * one of its routes, over the platform's limiter. A test-local app wired as `api/index.ts` wires a
 * unit's mount (the platform, then the stamp of the unit answering), with the Cloudflare limiter
 * over an in-memory KV.
 *
 *   - 429 `rate_limited` in the kit's envelope, with `Retry-After`, once over the limit;
 *   - the bucket is the unit's and the name's: another unit, another name and the kit's own
 *     `rl:<name>:<ip>` limits never share it;
 *   - counted per person when signed in, per IP on a public mount, or by the route's own `key`;
 *   - no limiter (local dev) → never limited;
 *   - a bad definition (a `:` in the name, a limit or window that is not a positive integer) throws
 *     where it is written, and an over-long `key()` is counted by its hash, so KV never refuses it.
 */

import { errorHandler } from '@rocketflare/kit-core/http/middleware/error-handler'
import { platformMiddleware } from '@rocketflare/kit-core/http/middleware/platform'
import { rateLimit as kitRateLimit } from '@rocketflare/kit-core/http/middleware/rate-limit'
import { createRouter } from '@rocketflare/kit-core/http/router'
import type { AppEnv, AuthContext } from '@rocketflare/kit-core/http/types'
import { EMPTY_PLATFORM } from '@rocketflare/kit-core/platform/types'
import { cloudflareRateLimiter } from '@rocketflare/kit-platform-cloudflare/internal/rate-limits'
import { MemoryKV } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import type { Hono, MiddlewareHandler } from 'hono'
import { describe, expect, it } from 'vitest'
import { rateLimit } from '../../src/http'

const ok = (c: { json: (v: unknown) => Response }) => c.json({ ok: true })

/** A unit's router, mounted the way the host mounts one: stamped with its id, signed in or not. */
function hostApp(
  units: Record<string, MiddlewareHandler<AppEnv>>,
  options: { limiter?: boolean } = {}
): Hono<AppEnv> {
  const app = createRouter()
  app.onError(errorHandler)
  app.use(
    '*',
    platformMiddleware(c => ({
      ...EMPTY_PLATFORM,
      rateLimiter:
        options.limiter === false
          ? null
          : cloudflareRateLimiter(c.env, { APP_URL: 'http://localhost:3000' }),
    }))
  )
  app.use('*', async (c, next) => {
    const user = c.req.header('x-test-user')
    if (user) c.set('auth', { user: { id: user } } as unknown as AuthContext)
    await next()
  })
  for (const [unitId, limit] of Object.entries(units)) {
    const router = createRouter()
    router.post('/x', limit, ok)
    app.use(`/api/${unitId}/*`, async (c, next) => {
      c.set('unitId', unitId)
      await next()
    })
    app.route(`/api/${unitId}`, router)
  }
  return app
}

const env = (kv = new MemoryKV()) => ({ RATE_LIMIT_KV: kv }) as unknown as AppEnv['Bindings']
const post = (headers: Record<string, string> = {}) => ({ method: 'POST', headers })
const asUser = (id: string) => post({ 'x-test-user': id, 'cf-connecting-ip': '10.0.0.1' })
const fromIp = (ip: string) => post({ 'cf-connecting-ip': ip })

describe('rateLimit, a unit route', () => {
  it('answers 429 rate_limited with Retry-After once a person is over the limit', async () => {
    const app = hostApp({ notes: rateLimit({ name: 'create', limit: 2, window: 60 }) })
    const e = env()
    expect((await app.request('/api/notes/x', asUser('u1'), e)).status).toBe(200)
    expect((await app.request('/api/notes/x', asUser('u1'), e)).status).toBe(200)
    const limited = await app.request('/api/notes/x', asUser('u1'), e)
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect(await limited.json()).toMatchObject({ statusCode: 429, code: 'rate_limited' })
  })

  it('counts each person apart, even from one IP', async () => {
    const app = hostApp({ notes: rateLimit({ name: 'create', limit: 1, window: 60 }) })
    const e = env()
    expect((await app.request('/api/notes/x', asUser('u1'), e)).status).toBe(200)
    expect((await app.request('/api/notes/x', asUser('u1'), e)).status).toBe(429)
    expect((await app.request('/api/notes/x', asUser('u2'), e)).status).toBe(200)
  })

  it('counts by IP when nobody is signed in (a public mount)', async () => {
    const app = hostApp({ hooks: rateLimit({ name: 'inbound', limit: 1, window: 60 }) })
    const e = env()
    expect((await app.request('/api/hooks/x', fromIp('1.1.1.1'), e)).status).toBe(200)
    expect((await app.request('/api/hooks/x', fromIp('1.1.1.1'), e)).status).toBe(429)
    expect((await app.request('/api/hooks/x', fromIp('2.2.2.2'), e)).status).toBe(200)
  })

  it("counts by the route's own key when it gives one", async () => {
    const byHeader = rateLimit({
      name: 'create',
      limit: 1,
      window: 60,
      key: c => `form:${c.req.header('x-form') ?? ''}`,
    })
    const app = hostApp({ notes: byHeader })
    const e = env()
    const form = (f: string, user: string) => post({ 'x-form': f, 'x-test-user': user })
    expect((await app.request('/api/notes/x', form('a', 'u1'), e)).status).toBe(200)
    // Another person, same key: the same bucket.
    expect((await app.request('/api/notes/x', form('a', 'u2'), e)).status).toBe(429)
    expect((await app.request('/api/notes/x', form('b', 'u1'), e)).status).toBe(200)
  })

  it("keeps the bucket the unit's and the name's: another unit or name never shares it", async () => {
    const kv = new MemoryKV()
    const app = hostApp({
      notes: rateLimit({ name: 'create', limit: 1, window: 60 }),
      tasks: rateLimit({ name: 'create', limit: 1, window: 60 }),
    })
    const e = env(kv)
    expect((await app.request('/api/notes/x', asUser('u1'), e)).status).toBe(200)
    expect((await app.request('/api/notes/x', asUser('u1'), e)).status).toBe(429)
    expect((await app.request('/api/tasks/x', asUser('u1'), e)).status).toBe(200)

    expect([...kv.store.keys()].sort()).toEqual([
      'rl:unit:notes:create:user:u1',
      'rl:unit:tasks:create:user:u1',
    ])
  })

  it("never shares a bucket with the kit's own limits of the same name", async () => {
    const app = createRouter()
    app.onError(errorHandler)
    app.use(
      '*',
      platformMiddleware(c => ({
        ...EMPTY_PLATFORM,
        rateLimiter: cloudflareRateLimiter(c.env, { APP_URL: 'http://localhost:3000' }),
      }))
    )
    app.post('/api/auth/x', kitRateLimit({ name: 'auth', max: 1, windowSeconds: 60 }), ok)
    const unit = createRouter()
    unit.post('/x', rateLimit({ name: 'x', limit: 1, window: 60 }), ok)
    app.use('/api/auth-like/*', async (c, next) => {
      c.set('unitId', 'auth')
      await next()
    })
    app.route('/api/auth-like', unit)
    const e = env()
    expect((await app.request('/api/auth/x', fromIp('1.1.1.1'), e)).status).toBe(200)
    expect((await app.request('/api/auth/x', fromIp('1.1.1.1'), e)).status).toBe(429)
    expect((await app.request('/api/auth-like/x', fromIp('1.1.1.1'), e)).status).toBe(200)
  })

  it('limits nothing where the platform has no limiter (local dev)', async () => {
    const app = hostApp(
      { notes: rateLimit({ name: 'create', limit: 1, window: 60 }) },
      { limiter: false }
    )
    for (let i = 0; i < 3; i++) {
      expect((await app.request('/api/notes/x', asUser('u1'), env())).status).toBe(200)
    }
  })

  it('refuses a bad definition where it is written', () => {
    expect(() => rateLimit({ name: 'a:b', limit: 1, window: 60 })).toThrow(/without ':'/)
    expect(() => rateLimit({ name: '', limit: 1, window: 60 })).toThrow(/name/)
    for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => rateLimit({ name: 'x', limit, window: 60 }), String(limit)).toThrow(/limit/)
    for (const window of [0, -5, 0.5, Number.NaN])
      expect(() => rateLimit({ name: 'x', limit: 1, window }), String(window)).toThrow(/window/)
    expect(() => rateLimit({ name: 'x', limit: 1, window: 1 })).not.toThrow()
  })

  it('counts an over-long key() by its hash, keeping every bucket key short', async () => {
    const long = (c: { req: { header: (n: string) => string | undefined } }) =>
      `form:${'x'.repeat(600)}${c.req.header('x-form') ?? ''}`
    const app = hostApp({ forms: rateLimit({ name: 'submit', limit: 1, window: 60, key: long }) })
    const kv = new MemoryKV()
    const e = env(kv)
    expect((await app.request('/api/forms/x', post({ 'x-form': 'a' }), e)).status).toBe(200)
    expect((await app.request('/api/forms/x', post({ 'x-form': 'a' }), e)).status).toBe(429)
    expect((await app.request('/api/forms/x', post({ 'x-form': 'b' }), e)).status).toBe(200)
    const keys = [...kv.store.keys()]
    expect(keys.length).toBeGreaterThan(0)
    for (const key of keys) {
      expect(new TextEncoder().encode(key).length).toBeLessThanOrEqual(512)
      expect(key).toMatch(/^rl:unit:forms:submit:sha256:[0-9a-f]{64}/)
    }
  })
})
