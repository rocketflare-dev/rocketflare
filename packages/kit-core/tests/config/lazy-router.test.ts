/**
 * A router mounted through a LOADER answers exactly as the same router mounted eagerly
 * (`http/lazy-router.ts`, docs/CONCEPTS.md §10, "Worker startup"). One app with the kit's error envelope
 * and JSON 404, the same router built twice: given to `mountRouter` as a Hono instance
 * (`app.route`) and as a loader. Every case asks both and compares status, body and headers. Then
 * the load itself (once per isolate, retried after a failure), and a PUBLIC mount given as a loader:
 * the host's rate limit and body cap still run before it is loaded.
 *
 * These also guard the Hono internals the lazy mount relies on (`HonoRequest`'s constructor, an own
 * `req` on the context, the router's match shape): a Hono that changes one fails a case here.
 */

import { cloudflareRateLimiter } from '@rocketflare/kit-platform-cloudflare/internal/rate-limits'
import { MemoryKV } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import type { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { routePath } from 'hono/route'
import { streamSSE } from 'hono/streaming'
import { describe, expect, it, vi } from 'vitest'
import { NotFoundError } from '../../src/http/errors'
import { mountRouter, type RouterLoader } from '../../src/http/lazy-router'
import { apiBodyLimit, MAX_JSON_BODY_BYTES } from '../../src/http/middleware/body-limit'
import {
  errorHandler,
  notFoundBody,
  notFoundHandler,
} from '../../src/http/middleware/error-handler'
import type { PluginPublicMount } from '../../src/http/middleware/internal/public-types'
import { platformMiddleware } from '../../src/http/middleware/platform'
import {
  mountPublicRoutes,
  publicBodyLimitOverrides,
} from '../../src/http/middleware/public-mounts'
import { createRouter } from '../../src/http/router'
import type { AppEnv } from '../../src/http/types'
import { createLogger } from '../../src/observability/logger'
import { EMPTY_PLATFORM } from '../../src/platform/types'

/** Counts per middleware and path, so "ran once" is a number. */
type Calls = Map<string, number>
const bump = (calls: Calls, key: string) => calls.set(key, (calls.get(key) ?? 0) + 1)

function buildRouter(calls: Calls): Hono<AppEnv> {
  const r = createRouter()
  r.use('*', async (c, next) => {
    bump(calls, `inner-mw ${c.req.path}`)
    await next()
    c.header('X-Inner-After', '1')
  })
  r.get('/', c => c.json({ list: true }))
  r.get('/vars/:id', c =>
    c.json({
      unitId: c.get('unitId'),
      requestId: c.get('requestId'),
      id: c.req.param('id'),
      params: c.req.param(),
      route: routePath(c),
      query: c.req.query('q'),
    })
  )
  r.post('/echo', async c => c.json({ body: await c.req.json() }))
  r.get('/api-error', () => {
    throw new NotFoundError('Note')
  })
  r.get('/http-exception', () => {
    throw new HTTPException(418, { message: 'teapot' })
  })
  r.get('/crash', () => {
    throw new Error('boom')
  })
  r.get('/sse', c =>
    streamSSE(c, async stream => {
      for (const n of [1, 2, 3]) await stream.writeSSE({ event: 'tick', data: String(n) })
      // A param read inside the stream callback, after the handler has returned.
      await stream.writeSSE({ event: 'id', data: c.req.param('id') ?? 'none' })
    })
  )
  r.get('/sse/:id', c =>
    streamSSE(c, async stream => {
      // Read after the chain has returned: the stream outlives the handler.
      await new Promise(resolve => setTimeout(resolve, 5))
      await stream.writeSSE({ event: 'id', data: c.req.param('id') ?? 'none' })
    })
  )
  return r
}

const logger = createLogger({ level: 'silent' })

/** An app shaped like `createApp`: envelope, outer middleware, the two mounts, the JSON 404. */
function buildApp(loader?: RouterLoader) {
  const calls: Calls = new Map()
  const app = createRouter()
  app.onError(errorHandler)
  app.notFound(notFoundHandler)
  app.use('*', async (c, next) => {
    bump(calls, `outer-mw ${c.req.path}`)
    c.set('requestId', 'req-1')
    c.set('logger', logger as never)
    await next()
  })
  for (const prefix of ['/api/eager', '/api/lazy']) {
    app.use(`${prefix}/*`, async (c, next) => {
      bump(calls, `auth ${c.req.path}`)
      c.set('unitId', 'unit-x')
      await next()
    })
  }
  const load = vi.fn(loader ?? (async () => buildRouter(calls)))
  mountRouter(app, '/api/eager', buildRouter(calls))
  mountRouter(app, '/api/lazy', load)
  app.all('*', c => c.json(notFoundBody(c.req.path), 404))
  return { app, calls, load }
}

async function both(path: string, init?: RequestInit) {
  const { app, calls, load } = buildApp()
  const eager = await app.request(`/api/eager${path}`, init)
  const lazy = await app.request(`/api/lazy${path}`, init)
  const strip = (s: string) => s.replace(/\/api\/(eager|lazy)/g, '/api/X')
  const read = async (res: Response) => ({
    status: res.status,
    body: strip(await res.text()),
    headers: strip(JSON.stringify([...res.headers.entries()].sort())),
  })
  return { eager: await read(eager), lazy: await read(lazy), calls, load }
}

describe('a mount given as a loader, against the same router mounted eagerly', () => {
  it('(1) sees the variables the outer middleware set, and its own params and route', async () => {
    const { eager, lazy } = await both('/vars/42?q=hi')
    expect(lazy).toEqual(eager)
    expect(JSON.parse(lazy.body)).toEqual({
      unitId: 'unit-x',
      requestId: 'req-1',
      id: '42',
      params: { id: '42' },
      route: '/api/X/vars/:id',
      query: 'hi',
    })
  })

  it('reads a JSON body and answers the prefix itself', async () => {
    const init = {
      method: 'POST',
      body: '{"a":1}',
      headers: { 'content-type': 'application/json' },
    }
    const echo = await both('/echo', init)
    expect(echo.lazy).toEqual(echo.eager)
    expect(echo.lazy.body).toBe('{"body":{"a":1}}')
    const root = await both('')
    expect(root.lazy).toEqual(root.eager)
    expect(root.lazy.body).toBe('{"list":true}')
  })

  it('(2) answers an ApiError, an HTTPException and a crash through the kit envelope', async () => {
    for (const path of ['/api-error', '/http-exception', '/crash']) {
      const { eager, lazy } = await both(path)
      expect(lazy, path).toEqual(eager)
    }
    const { lazy } = await both('/http-exception')
    expect(lazy.status).toBe(418)
    expect(JSON.parse(lazy.body)).toEqual({ error: 'teapot', statusCode: 418 })
    // The router middleware above the thrower still runs its after-`next()` half, as it does eagerly.
    expect(lazy.headers).toContain('x-inner-after')
  })

  it('(3) runs every middleware once', async () => {
    const { app, calls } = buildApp()
    await app.request('/api/lazy')
    await app.request('/api/lazy/vars/1')
    await app.request('/api/eager')
    await app.request('/api/eager/vars/1')
    for (const [key, n] of calls) expect(n, key).toBe(1)
    expect(calls.size).toBe(12)
  })

  it('(4) streams SSE, params readable inside the stream', async () => {
    for (const path of ['/sse', '/sse/7']) {
      const { eager, lazy } = await both(path)
      expect(lazy, path).toEqual(eager)
      expect(lazy.headers).toContain('text/event-stream')
    }
    const { lazy } = await both('/sse/7')
    expect(lazy.body).toBe('event: id\ndata: 7\n\n')
  })

  it('(5) a 404 inside the prefix and a wrong method fall through to the same JSON 404', async () => {
    for (const [path, init] of [
      ['/nope', undefined],
      ['/vars', undefined],
      ['/echo', undefined],
      ['/vars/1', { method: 'DELETE' }],
    ] as const) {
      const { eager, lazy } = await both(path, init)
      expect(lazy, path).toEqual(eager)
      expect(lazy.status).toBe(404)
      expect(JSON.parse(lazy.body).code).toBe('not_found')
    }
    // A router with no middleware of its own matches nothing at all there: the same 404.
    const bare = () => {
      const r = createRouter()
      r.get('/only', c => c.text('only'))
      return r
    }
    const app = createRouter()
    app.onError(errorHandler)
    mountRouter(app, '/e', bare())
    mountRouter(app, '/l', async () => bare())
    app.all('*', c => c.json(notFoundBody('/X'), 404))
    for (const [path, init] of [
      ['/nope', undefined],
      ['/only', { method: 'POST' }],
    ] as const) {
      const e = await app.request(`/e${path}`, init)
      const l = await app.request(`/l${path}`, init)
      expect([l.status, await l.json()], path).toEqual([e.status, await e.json()])
      expect(l.status).toBe(404)
    }
    expect(await (await app.request('/l/only')).text()).toBe('only')
  })

  it('(6) answers HEAD as GET, with no body, as the eager mount does', async () => {
    const { eager, lazy } = await both('/vars/1', { method: 'HEAD' })
    expect(lazy).toEqual(eager)
    expect(lazy.status).toBe(200)
    expect(lazy.body).toBe('')
  })

  it('reads a body an outer middleware already read, from the same cache', async () => {
    const app = createRouter()
    app.onError(errorHandler)
    app.use('*', async (c, next) => {
      if (c.req.method === 'POST') await c.req.json()
      await next()
    })
    mountRouter(app, '/l', async () => buildRouter(new Map()))
    const res = await app.request('/l/echo', {
      method: 'POST',
      body: '{"a":2}',
      headers: { 'content-type': 'application/json' },
    })
    expect([res.status, await res.text()]).toEqual([200, '{"body":{"a":2}}'])
  })

  it('keeps the loaded router’s own onError, as `app.route` does', async () => {
    const own = () => {
      const r = createRouter()
      r.onError((_err, c) => c.json({ own: true }, 409))
      r.get('/x', () => {
        throw new Error('mine')
      })
      return r
    }
    const app = createRouter()
    app.onError(errorHandler)
    mountRouter(app, '/e', own())
    mountRouter(app, '/l', async () => own())
    const e = await app.request('/e/x')
    const l = await app.request('/l/x')
    expect([l.status, await l.json()]).toEqual([e.status, await e.json()])
    expect(l.status).toBe(409)
  })
})

describe('the load', () => {
  it('is not run until the first request under the prefix', async () => {
    const { app, load } = buildApp()
    expect(load).not.toHaveBeenCalled()
    await app.request('/api/eager/vars/1')
    await app.request('/api/lazyx')
    expect(load).not.toHaveBeenCalled()
    await app.request('/api/lazy/vars/1')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('runs once for concurrent first requests, and never again', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const calls: Calls = new Map()
    const { app, load } = buildApp(async () => {
      await gate
      return buildRouter(calls)
    })
    const pending = Array.from({ length: 5 }, () => app.request('/api/lazy/vars/1'))
    release()
    const answers = await Promise.all(pending)
    expect(answers.map(r => r.status)).toEqual([200, 200, 200, 200, 200])
    expect((await app.request('/api/lazy')).status).toBe(200)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('answers a failed load with the kit’s 500 envelope, and tries again on the next request', async () => {
    let fail = true
    const calls: Calls = new Map()
    const { app, load } = buildApp(async () => {
      if (fail) throw new Error('chunk failed to load')
      return buildRouter(calls)
    })
    const first = await app.request('/api/lazy/vars/1')
    expect(first.status).toBe(500)
    expect(await first.json()).toMatchObject({ statusCode: 500 })
    // Each request after a failure loads again; once loaded, never again.
    expect((await app.request('/api/lazy/vars/1')).status).toBe(500)
    fail = false
    expect((await app.request('/api/lazy/vars/1')).status).toBe(200)
    expect((await app.request('/api/lazy/vars/1')).status).toBe(200)
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('retries a loader that throws before returning a promise', async () => {
    let fail = true
    const calls: Calls = new Map()
    const loader = vi.fn((() => {
      if (fail) throw new Error('sync')
      return Promise.resolve(buildRouter(calls))
    }) as RouterLoader)
    const { app } = buildApp(loader)
    expect((await app.request('/api/lazy')).status).toBe(500)
    fail = false
    expect((await app.request('/api/lazy')).status).toBe(200)
  })
})

describe('a public mount given as a loader', () => {
  const echo = () => {
    const r = createRouter()
    r.all('/*', async c => {
      const body = c.req.method === 'GET' ? '' : await c.req.text()
      return c.json({ bytes: body.length, unitId: c.get('unitId') })
    })
    return r
  }
  const hostApp = (mounts: readonly PluginPublicMount[]) => {
    const app = createRouter()
    app.onError(errorHandler)
    app.use(
      '*',
      platformMiddleware(c => ({
        ...EMPTY_PLATFORM,
        rateLimiter: cloudflareRateLimiter(c.env, { APP_URL: 'http://localhost:3000' }),
      }))
    )
    app.use('/api/*', apiBodyLimit({ overrides: publicBodyLimitOverrides(mounts) }))
    mountPublicRoutes(app, mounts)
    return app
  }
  const env = (kv?: MemoryKV) => ({ RATE_LIMIT_KV: kv }) as unknown as AppEnv['Bindings']
  const fromIp = { headers: { 'cf-connecting-ip': '203.0.113.9' } }

  it('is rate-limited before it is loaded, and answers with its unit stamped once loaded', async () => {
    const load = vi.fn(async () => echo())
    const app = hostApp([['/api/hooks/lazy', load, { rateLimit: { max: 1, windowSeconds: 60 } }]])
    const e = env(new MemoryKV())
    const ok = await app.request('/api/hooks/lazy/cb', fromIp, e)
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ bytes: 0, unitId: 'lazy' })
    expect((await app.request('/api/hooks/lazy/cb', fromIp, e)).status).toBe(429)
    expect(load).toHaveBeenCalledTimes(1)

    const unloaded = vi.fn(async () => echo())
    const limited = hostApp([
      ['/api/hooks/lazy', unloaded, { rateLimit: { max: 0, windowSeconds: 60 } }],
    ])
    expect((await limited.request('/api/hooks/lazy', fromIp, env(new MemoryKV()))).status).toBe(429)
    expect(unloaded).not.toHaveBeenCalled()
  })

  it('is body-capped before it is loaded, at its own cap', async () => {
    const load = vi.fn(async () => echo())
    const app = hostApp([
      ['/api/hooks/lazy', load, { rateLimit: false, bodyLimitBytes: MAX_JSON_BODY_BYTES * 2 }],
    ])
    const post = (bytes: number) =>
      app.request(
        '/api/hooks/lazy/acs',
        { method: 'POST', body: 'x'.repeat(bytes), headers: { 'content-type': 'text/plain' } },
        env()
      )
    expect((await post(MAX_JSON_BODY_BYTES * 2 + 1)).status).toBe(413)
    expect(load).not.toHaveBeenCalled()
    const ok = await post(MAX_JSON_BODY_BYTES + 1)
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as { bytes: number }).bytes).toBe(MAX_JSON_BODY_BYTES + 1)
    expect(load).toHaveBeenCalledTimes(1)
  })
})
