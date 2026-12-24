// @vitest-isolate
/**
 * Whose organisation a public site host is, through the real app, in both tenancy modes: `multi`
 * with row-level security enforced and `single` with it off. Three fixture units:
 *
 * - `site-slug` is written as a plugin published before the kit read hosts vars: its own parser of
 *   `SITES_HOSTS="www…=www,docs…=docs"`, its owner named by `SITES_OWNER_TENANT`, no `hostsVar`.
 *   What it relies on must keep working
 * - `site-bare` claims one host from a var of its own (`PARTNERS_SITE_HOST`), as an app domain does
 * - `site-bound` uses the kit's: `hostsVar`, `publicSiteHosts` and `resolvePublicSiteTenant`
 *
 * `caches.default` is in memory, and `openDatabase` counts the statements a request runs.
 */

import { loadConfig } from '@kit-app/config'
import { tenants } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { processJobsBatch } from '@rocketflare/kit-core/jobs/internal/consumer'
import { buildJobEnvelope } from '@rocketflare/kit-core/jobs/internal/producer'
import {
  createTestEnv,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestGlobalAdmin,
  createTestSession,
  createTestTenant,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnyServerPlugin, PublicSitesDeclaration } from '../../src/plugin-types'
import type { PublicSiteBinding } from '../../src/public'

const state = vi.hoisted(() => ({
  statements: 0,
  routerCalls: 0,
  extraHosts: [] as string[],
  /** Served in place of the request's own handle, when set. */
  db: null as unknown,
}))

vi.mock('@rocketflare/kit-core/db/client', async importOriginal => {
  const real = await importOriginal<typeof import('@rocketflare/kit-core/db/client')>()
  return {
    ...real,
    openDatabase: (...args: Parameters<typeof real.openDatabase>) => {
      const handle = real.openDatabase(...args)
      if (state.db) return { ...handle, db: state.db as typeof handle.db }
      // The handle itself is kept (its memo and its scope are keyed on it): count the calls on it.
      for (const method of ['select', 'execute', 'transaction', 'insert', 'update'] as const) {
        const own = (handle.db as unknown as Record<string, (...a: unknown[]) => unknown>)[method]
        Object.defineProperty(handle.db, method, {
          value(...called: unknown[]) {
            state.statements += 1
            return own?.apply(handle.db, called)
          },
        })
      }
      return handle
    },
  }
})

vi.mock('@kit-app/shared/plugins/index', async importOriginal => {
  const real = await importOriginal<typeof import('@kit-app/shared/plugins/index')>()
  const { z } = await import('zod')
  const text = z.string().optional()
  const vars = {
    id: 'site-vars',
    config: {
      SITES_HOSTS: text,
      SITES_OWNER_TENANT: text,
      PARTNERS_SITE_HOST: text,
      BOUND_HOSTS: text,
    },
  }
  return { ...real, SHARED_PLUGINS: [vars], sharedPlugins: [vars] }
})

vi.mock('@kit-app/plugins/server', async importOriginal => {
  const real = await importOriginal<typeof import('@kit-app/plugins/server')>()
  const { createRouter } = await import('../../src/http')
  const { resolveOwnerTenant } = await import('../../src/identity')
  const { publicCtx, publicSiteHosts, resolvePublicSiteTenant } = await import('../../src/public')

  /** The published plugin's own reading: `host=siteKey` only, any problem is dormant. */
  const slugSites = (config: unknown) => {
    const vars = config as Record<string, string | undefined>
    const hosts = new Map<string, string>()
    for (const entry of (vars.SITES_HOSTS ?? '').split(',').filter(Boolean)) {
      const [host, key, extra] = entry.trim().split('=')
      if (!host || !key || extra !== undefined || hosts.has(host)) return null
      hosts.set(host, key)
    }
    if (vars.TENANCY_MODE === 'multi' && hosts.size > 0 && !vars.SITES_OWNER_TENANT) return null
    return hosts
  }
  const slug = createRouter()
  slug.get('/*', async c => {
    state.routerCalls += 1
    const ctx = publicCtx(c)
    const owner = await resolveOwnerTenant(
      ctx.db,
      ctx.config,
      (ctx.config as unknown as Record<string, string | undefined>).SITES_OWNER_TENANT
    )
    if (!owner) return c.text('no owner', 404)
    const siteKey = slugSites(ctx.config)?.get(new URL(c.req.url).hostname)
    return c.json({ owner: owner.id, siteKey, site: ctx.site })
  })

  const bare = createRouter()
  bare.get('/*', async c => {
    const ctx = publicCtx(c)
    return c.json({ owner: (await resolveOwnerTenant(ctx.db, ctx.config))?.id, site: ctx.site })
  })

  const bound = createRouter()
  bound.all('/*', async c => {
    state.routerCalls += 1
    const ctx = publicCtx(c)
    const tenant = ctx.site && (await resolvePublicSiteTenant(ctx.db, ctx.config, ctx.site))
    return c.json({ owner: tenant?.id ?? null, site: ctx.site })
  })

  const cache = { generation: async () => 'g1', ttlSeconds: 300 }
  const unit = (id: string, publicSites: PublicSitesDeclaration) => ({
    shared: { id },
    publicSites,
  })
  return {
    ...real,
    serverPlugins: [
      ...real.serverPlugins,
      unit('site-slug', {
        hosts: config => {
          const hosts = slugSites(config)
          return hosts && [...hosts.keys()]
        },
        router: slug,
        cache,
      }),
      unit('site-bare', {
        hosts: config => {
          const host = (config as unknown as Record<string, string | undefined>).PARTNERS_SITE_HOST
          return host ? [host] : []
        },
        router: bare,
      }),
      unit('site-bound', {
        hostsVar: 'BOUND_HOSTS',
        hosts: config => {
          const read = publicSiteHosts(config, 'BOUND_HOSTS')
          if (!read.ok) return state.extraHosts.length > 0 ? state.extraHosts : null
          return [...read.bindings.keys(), ...state.extraHosts]
        },
        router: bound,
        forms: [{ path: '/form' }],
        cache,
      }),
    ] as unknown as AnyServerPlugin[],
  }
})

class MemoryCache {
  readonly store = new Map<string, Response>()
  async match(key: Request) {
    return this.store.get(key.url)?.clone()
  }
  async put(key: Request, response: Response) {
    this.store.set(key.url, new Response(await response.arrayBuffer(), response))
  }
}

const db = setupTestDatabase()
let cache: MemoryCache

beforeEach(() => {
  cache = new MemoryCache()
  vi.stubGlobal('caches', { default: cache })
  Object.assign(state, { statements: 0, routerCalls: 0, extraHosts: [] })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const env = (vars: Record<string, string>) => createTestEnv(vars as unknown as Partial<TestEnv>)
/** Organisations kept apart by the database too: the default of an app with many. */
const multi = (vars: Record<string, string>) =>
  env({ TENANCY_MODE: 'multi', TENANT_SCOPE_MODE: 'enforce', ...vars })
/** RocketCRM's shape: one tenant, row-level security off, nothing new set. */
const single = (vars: Record<string, string>) =>
  env({ TENANCY_MODE: 'single', TENANT_SCOPE_MODE: 'off', ...vars })

interface Page {
  owner: string | null
  siteKey?: string
  site?: PublicSiteBinding
}
const get = (host: string, e: TestEnv, path = '/') =>
  request(`http://${host}${path}`, {}, { env: e })
const page = async (host: string, e: TestEnv, path = '/') => {
  const res = await get(host, e, path)
  expect(res.status, `${host}${path}`).toBe(200)
  return (await res.json()) as Page
}
const suspend = async (tenantId: string, e: TestEnv, suspended = true) => {
  const admin = await createTestGlobalAdmin(db)
  const headers = sessionCookieHeader(await createTestSession(db, admin.id))
  const res = await request(
    `/api/admin/tenants/${tenantId}/suspend`,
    { method: 'POST', headers },
    { env: e, json: { suspended } }
  )
  expect(res.status).toBe(200)
}

class Rollback extends Error {}

/**
 * Runs `check` with a new oldest tenant, the one tenant of `single`, in a transaction every request
 * is served on and nobody else sees: a committed row would become other files' one tenant.
 */
async function withTheOneTenant(check: (id: string) => Promise<void>) {
  await db
    .transaction(async tx => {
      const tenant = await createTestTenant(tx as unknown as typeof db, { createdAt: new Date(0) })
      state.db = tx
      await check(tenant.id)
      throw new Rollback()
    })
    .catch(err => {
      if (!(err instanceof Rollback)) throw err
    })
    .finally(() => {
      state.db = null
    })
}

describe('single tenancy, row-level security off', () => {
  it('SITES_HOSTS="www…=www,docs…=docs" serves the one tenant, with no setting added', async () => {
    const e = single({ SITES_HOSTS: 'www.x.test=www,docs.x.test=docs' })
    await withTheOneTenant(async id => {
      for (const key of ['www', 'docs']) {
        expect(await page(`${key}.x.test`, e)).toEqual({
          owner: id,
          siteKey: key,
          site: { host: `${key}.x.test`, tenant: { by: 'single' } },
        })
      }
    })
  })

  it('a bare host an app domain claims from its own var serves the one tenant', async () => {
    const e = single({ PARTNERS_SITE_HOST: 'partners.x.test' })
    await withTheOneTenant(async id => {
      expect(await page('partners.x.test', e)).toEqual({
        owner: id,
        site: { host: 'partners.x.test', tenant: { by: 'single' } },
      })
    })
    expect((await get('partners.x.test', single({}))).status).not.toBe(200)
  })

  it('the kit’s own reading keeps both forms, bound to the one tenant', async () => {
    const e = single({ BOUND_HOSTS: 'a.x.test=www,b.x.test' })
    await withTheOneTenant(async id => {
      expect(await page('a.x.test', e)).toEqual({
        owner: id,
        site: { host: 'a.x.test', tenant: { by: 'single' }, siteKey: 'www' },
      })
      expect((await page('b.x.test', e)).owner).toBe(id)
    })
  })
})

describe('multi tenancy, row-level security enforced', () => {
  it('SITES_HOSTS with SITES_OWNER_TENANT serves the owner by slug, bound to no tenant id', async () => {
    const owner = await createTestTenant(db)
    const e = multi({
      SITES_HOSTS: 'www.x.test=www,docs.x.test=docs',
      SITES_OWNER_TENANT: owner.slug,
    })
    for (const key of ['www', 'docs']) {
      expect(await page(`${key}.x.test`, e)).toEqual({
        owner: owner.id,
        siteKey: key,
        site: { host: `${key}.x.test`, tenant: { by: 'unit' } },
      })
    }
  })

  it('each host serves the tenant its entry names', async () => {
    const [a, b] = [await createTestTenant(db), await createTestTenant(db)]
    const e = multi({ BOUND_HOSTS: `a.x.test=${a.id},b.x.test=${b.id}:docs` })
    expect(await page('a.x.test', e)).toEqual({
      owner: a.id,
      site: { host: 'a.x.test', tenant: { by: 'id', tenantId: a.id } },
    })
    expect(await page('b.x.test', e)).toEqual({
      owner: b.id,
      site: { host: 'b.x.test', tenant: { by: 'id', tenantId: b.id }, siteKey: 'docs' },
    })
  })

  it('a host the config binds to no id has no tenant the kit will name', async () => {
    const owner = await createTestTenant(db)
    const e = multi({ BOUND_HOSTS: `a.x.test=${owner.slug}` })
    expect(await page('a.x.test', e)).toMatchObject({
      owner: null,
      site: { tenant: { by: 'unit' } },
    })
  })

  it('a rename keeps the host, and the slug’s next holder never gets it', async () => {
    const owner = await createTestTenant(db)
    const e = multi({ BOUND_HOSTS: `a.x.test=${owner.id}` })
    await db
      .update(tenants)
      .set({ slug: `moved-${uniqueId()}` })
      .where(eq(tenants.id, owner.id))
    await createTestTenant(db, { slug: owner.slug })
    expect((await page('a.x.test', e)).owner).toBe(owner.id)
  })

  it('a host the unit claims and its var does not list is bound to no tenant', async () => {
    const tenant = await createTestTenant(db)
    state.extraHosts = ['b.x.test']
    const e = multi({ BOUND_HOSTS: `a.x.test=${tenant.id}` })
    expect(await page('b.x.test', e)).toEqual({
      owner: null,
      site: { host: 'b.x.test', tenant: { by: 'unit' } },
    })
  })
})

describe('a tenant that is gone or not active', () => {
  it('its host answers 404 before the router, pages and forms alike', async () => {
    const tenant = await createTestTenant(db, { status: 'suspended' })
    const e = multi({ BOUND_HOSTS: `a.x.test=${tenant.id},b.x.test=${crypto.randomUUID()}` })
    for (const host of ['a.x.test', 'b.x.test']) {
      const res = await get(host, e)
      expect(res.status).toBe(404)
      expect(res.headers.get('cache-control')).toBe('no-store')
      const form = await request(`http://${host}/form`, { method: 'POST', body: 'x' }, { env: e })
      expect(form.status).toBe(404)
    }
    expect(state.routerCalls).toBe(0)
    expect(cache.store.size).toBe(0)
  })

  it.each([
    ['by id', (t: { id: string }) => ({ BOUND_HOSTS: `www.x.test=${t.id}` })],
    [
      'by slug',
      (t: { slug: string }) => ({ SITES_HOSTS: 'www.x.test=www', SITES_OWNER_TENANT: t.slug }),
    ],
  ])(
    'a suspension stops a page already in the cache, and a reactivation brings it back (%s)',
    async (_, vars) => {
      const tenant = await createTestTenant(db)
      const e = multi(vars(tenant) as Record<string, string>)
      await page('www.x.test', e)
      await page('www.x.test', e)
      expect(state.routerCalls).toBe(1)

      await suspend(tenant.id, e)
      expect((await get('www.x.test', e)).status).toBe(404)
      await suspend(tenant.id, e, false)
      expect((await page('www.x.test', e)).owner).toBe(tenant.id)
    }
  )

  it('a deletion stops a page already in the cache once tenant.purge has run', async () => {
    const tenant = await createTestTenant(db)
    const e = multi({ BOUND_HOSTS: `www.x.test=${tenant.id}` })
    await page('www.x.test', e)
    await db.delete(tenants).where(eq(tenants.id, tenant.id))
    const message = {
      id: crypto.randomUUID(),
      timestamp: new Date(),
      body: buildJobEnvelope({
        type: 'tenant.purge',
        payload: { tenantId: tenant.id, tenantSlug: tenant.slug },
      }),
      attempts: 1,
      ack: vi.fn(),
      retry: vi.fn(),
    }
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
    await processJobsBatch(
      { queue: 'jobs', messages: [message], ackAll: vi.fn(), retryAll: vi.fn() } as never,
      {
        env: e,
        config: loadConfig(e),
        logger: log as never,
        platform: testPlatform(e),
        units: kit.units,
        contracts: kit.contracts,
        createDb: () => ({ db, close: async () => {} }),
      }
    )
    expect(message.ack).toHaveBeenCalled()
    expect((await get('www.x.test', e)).status).toBe(404)
  })
})

describe('the cache', () => {
  it('a hit on a host bound by id runs no query, and a miss reads the tenant once', async () => {
    const tenant = await createTestTenant(db)
    const e = multi({ BOUND_HOSTS: `a.x.test=${tenant.id}` })
    await page('a.x.test', e)
    // The kit's check and the router's own resolve share the request's one read.
    expect(state.statements).toBe(1)
    await page('a.x.test', e)
    expect(state.routerCalls).toBe(1)
    expect(state.statements).toBe(1)
  })

  it('a host moved to another tenant id is not answered with the first one’s page', async () => {
    const [a, b] = [await createTestTenant(db), await createTestTenant(db)]
    expect((await page('a.x.test', multi({ BOUND_HOSTS: `a.x.test=${a.id}` }))).owner).toBe(a.id)
    expect((await page('a.x.test', multi({ BOUND_HOSTS: `a.x.test=${b.id}` }))).owner).toBe(b.id)
  })
})

describe('a bad hosts var', () => {
  it.each([
    ['a host listed twice', 'a.x.test=www,a.x.test=docs'],
    ['the app’s own host', 'localhost=www,a.x.test=www'],
    ['a malformed entry', 'a.x.test=www,https://b.x.test'],
    ['a tenant id under single tenancy', `a.x.test=${crypto.randomUUID()}`],
  ])('%s makes the unit dormant and leaves the app running', async (_, hosts) => {
    const e = single({ BOUND_HOSTS: hosts, APP_URL: 'http://localhost:3001' })
    const site = await get('a.x.test', e)
    expect(site.status).toBe(503)
    expect(site.headers.get('cache-control')).toBe('no-store')
    expect(state.routerCalls).toBe(0)
    expect((await request('http://localhost:3001/api/health', {}, { env: e })).status).toBe(200)
  })

  it('is dormant though the unit claims a host anyway', async () => {
    state.extraHosts = ['a.x.test']
    const e = multi({ BOUND_HOSTS: 'b.x.test=www,b.x.test=docs' })
    expect((await get('a.x.test', e)).status).toBe(503)
    expect(state.routerCalls).toBe(0)
  })

  it('a host two units claim goes to the first, and the second’s claim binds nothing', async () => {
    const [owner, other] = [await createTestTenant(db), await createTestTenant(db)]
    const e = multi({
      SITES_HOSTS: 'a.x.test=www',
      SITES_OWNER_TENANT: owner.slug,
      BOUND_HOSTS: `a.x.test=${other.id}`,
    })
    expect(await page('a.x.test', e)).toMatchObject({
      owner: owner.id,
      site: { tenant: { by: 'unit' } },
    })
  })
})
