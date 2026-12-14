// @vitest-isolate
/**
 * A public site whose router is a LOADER (`publicSites.router: () => import(…)`), driven through the
 * real app beside the same site declared with the router itself (`public-sites.test.ts` covers the
 * middleware's every rule on the eager form). Two fixture plugins, identical but for the host and
 * the form of the router: the cache path is the same for both, the loader runs on the first request
 * the cache does not answer (once per isolate), a page already stored is served without loading
 * it, and a failed load is tried again on the next request.
 *
 * The tests run in order and share one isolate's load, as requests do: the first one must be first.
 */

import { loadConfig } from '@kit-app/config'
import { configMiddleware } from '@rocketflare/kit-core/http/middleware/config'
import { errorHandler } from '@rocketflare/kit-core/http/middleware/error-handler'
import { platformMiddleware } from '@rocketflare/kit-core/http/middleware/platform'
import { publicSitesMiddleware } from '@rocketflare/kit-core/http/middleware/public-sites'
import {
  requestIdMiddleware,
  requestLogger,
} from '@rocketflare/kit-core/http/middleware/request-logger'
import { createRouter } from '@rocketflare/kit-core/http/router'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import type { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnyServerPlugin, PublicSitesDeclaration } from '../../src/plugin-types'

const state = vi.hoisted(() => ({
  loads: 0,
  routerCalls: { eager: 0, lazy: 0 } as Record<string, number>,
}))

vi.mock('@kit-app/plugins/server', async importOriginal => {
  const real = await importOriginal<typeof import('@kit-app/plugins/server')>()
  const { Hono: HonoApp } = await import('hono')
  const siteRouter = (name: string): Hono<AppEnv> => {
    const router = new HonoApp<AppEnv>()
    router.use('*', async (_c, next) => {
      state.routerCalls[name] = (state.routerCalls[name] ?? 0) + 1
      await next()
    })
    router.get('/about', c => c.html(`<h1>About</h1><p>${c.get('unitId')}</p>`))
    router.get('/moved', c => c.redirect('/about', 301))
    router.post('/forms/contact', async c => c.text(`got ${(await c.req.text()).length}`))
    return router
  }
  const declaration = (host: string, router: PublicSitesDeclaration['router']) =>
    ({
      hosts: () => [host],
      router,
      forms: [{ path: '/forms/contact', bodyLimitBytes: 16 }],
      cache: { generation: async () => 'g1', ttlSeconds: 300 },
    }) satisfies PublicSitesDeclaration
  const eager = {
    shared: { id: 'site-eager' },
    publicSites: declaration('eager.example.test', siteRouter('eager')),
  }
  const lazy = {
    shared: { id: 'site-lazy' },
    publicSites: declaration('lazy.example.test', async () => {
      state.loads++
      return siteRouter('lazy')
    }),
  }
  return {
    ...real,
    serverPlugins: [...real.serverPlugins, eager, lazy] as unknown as AnyServerPlugin[],
  }
})

/** `caches.default` under Node: a plain map from URL to the stored response. */
class MemoryCache {
  readonly store = new Map<string, Response>()
  async match(key: Request) {
    return this.store.get(key.url)?.clone()
  }
  async put(key: Request, response: Response) {
    this.store.set(key.url, new Response(await response.arrayBuffer(), response))
  }
}

const EAGER = 'http://eager.example.test'
const LAZY = 'http://lazy.example.test'
let cache: MemoryCache

beforeEach(() => {
  cache = new MemoryCache()
  vi.stubGlobal('caches', { default: cache })
  state.routerCalls = { eager: 0, lazy: 0 }
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** Status, body and headers (but the request id), the host taken out of every one. */
async function read(res: Response) {
  const strip = (s: string) => s.replace(/(eager|lazy)\.example\.test|site-(eager|lazy)/g, 'X')
  return {
    status: res.status,
    body: strip(await res.text()),
    headers: strip(
      JSON.stringify([...res.headers.entries()].filter(([k]) => k !== 'x-request-id').sort())
    ),
  }
}

describe('a public site whose router is a loader', () => {
  it('serves a page already stored without loading the router', async () => {
    const env = createTestEnv()
    await request(`${EAGER}/about`, {}, { env })
    const [eagerKey] = [...cache.store.keys()]
    const stored = eagerKey ? cache.store.get(eagerKey) : undefined
    if (!eagerKey || !stored) throw new Error('the eager site stored nothing')
    // The same page under the lazy host's key: what an earlier isolate would have stored.
    cache.store.set(eagerKey.replace('eager.example.test', 'lazy.example.test'), stored.clone())
    const hit = await request(`${LAZY}/about`, {}, { env })
    expect(hit.status).toBe(200)
    expect(state.loads).toBe(0)
    expect(state.routerCalls.lazy).toBe(0)
  })

  it('loads the router on the first miss, once, and answers as the eager site does', async () => {
    const env = createTestEnv()
    const [eager, lazy] = await Promise.all([
      request(`${EAGER}/moved?utm=1`, {}, { env }),
      request(`${LAZY}/moved?utm=1`, {}, { env }),
    ])
    expect(await read(lazy)).toEqual(await read(eager))
    expect(lazy.headers.get('location')).toBe('/about?utm=1')
    const pages = await Promise.all(
      Array.from({ length: 4 }, (_, i) => request(`${LAZY}/about?n=${i}`, {}, { env }))
    )
    expect(pages.map(p => p.status)).toEqual([200, 200, 200, 200])
    expect(state.loads).toBe(1)
    // The router sees the plugin's own unit, as it does eagerly.
    expect(await (await request(`${LAZY}/about`, {}, { env })).text()).toBe(
      '<h1>About</h1><p>site-lazy</p>'
    )
  })

  it('keeps the cache path: one key shape, hits with no router call', async () => {
    const env = createTestEnv()
    const first = await read(await request(`${LAZY}/about`, {}, { env }))
    const eagerFirst = await read(await request(`${EAGER}/about`, {}, { env }))
    expect(first).toEqual(eagerFirst)
    expect(state.routerCalls).toEqual({ eager: 1, lazy: 1 })
    const keys = [...cache.store.keys()].map(k => k.replace(/(eager|lazy)\.example\.test/, 'X'))
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBe(keys[1])
    expect(keys[0]).toMatch(/^https:\/\/X\/[^/]+\/g1\/about$/)
    const hit = await read(await request(`${LAZY}/about`, {}, { env }))
    expect(hit).toEqual(first)
    expect(state.routerCalls.lazy).toBe(1)
  })

  it('caps a form body before the router, and answers the form through it', async () => {
    const post = (host: string, body: string) =>
      request(`${host}/forms/contact`, { method: 'POST', body })
    expect((await post(LAZY, 'x'.repeat(17))).status).toBe(413)
    expect(state.routerCalls.lazy).toBe(0)
    const ok = await post(LAZY, 'hello')
    expect(await ok.text()).toBe('got 5')
    expect(await read(await post(LAZY, 'hi'))).toEqual(await read(await post(EAGER, 'hi')))
  })
})

describe('a public site whose loader fails', () => {
  it('answers a 500, stores nothing, and loads again on the next request', async () => {
    // Its own middleware instance: the fixture's loader above has loaded already in this isolate.
    let fail = true
    let loads = 0
    const env = createTestEnv()
    const app = createRouter()
    app.onError(errorHandler)
    app.use('*', requestIdMiddleware, requestLogger(loadConfig), configMiddleware(loadConfig))
    app.use(
      '*',
      platformMiddleware(() => testPlatform(env))
    )
    app.use(
      '*',
      publicSitesMiddleware([
        {
          id: 'site-flaky',
          publicSites: {
            hosts: () => ['flaky.example.test'],
            cache: { generation: async () => 'g1', ttlSeconds: 300 },
            router: async () => {
              loads++
              if (fail) throw new Error('chunk failed to load')
              const r = createRouter()
              r.get('/about', c => c.text('about'))
              return r
            },
          },
        },
      ])
    )
    const first = await request('http://flaky.example.test/about', {}, { env, app })
    expect(first.status).toBe(500)
    expect(cache.store.size).toBe(0)
    fail = false
    const second = await request('http://flaky.example.test/about', {}, { env, app })
    expect(second.status).toBe(200)
    expect(await second.text()).toBe('about')
    expect(cache.store.size).toBe(1)
    expect(loads).toBe(2)
  })
})
