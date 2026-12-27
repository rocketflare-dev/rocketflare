// @vitest-isolate
/**
 * Signed-in visitors of a public site, through the real app: a fixture plugin that offers an external
 * role, serves a site whose pages differ for a visitor, and keeps copies of its own as a site with an
 * R2 cache does. Every case about who may see what runs twice: an app of one organisation with
 * row-level security off, and one of many with it enforced.
 */

import { createApp } from '@kit-app/api/index'
import {
  activityEvents,
  domainSettings,
  emailOutbox,
  magicLinkTokens,
  tenants,
  tenantUsers,
  userSessions,
  users,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import type { Database } from '@rocketflare/kit-core/db/client'
import { checkMatrix, kitRoles, withAppRoles } from '@rocketflare/kit-core/permissions/internal'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import {
  createTestEnv,
  RecordingSendEmail,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { type TestVisitor, visitorAs } from '@rocketflare/kit-testkit/fixtures/visitors'
import { and, eq, isNotNull } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rememberForRequest } from '../../src/db'
import { defineDomain } from '../../src/domain'
import { createRouter } from '../../src/http'
import { identityFor } from '../../src/identity'
import {
  PUBLIC_SITE_BY_VISITOR_HEADER as MARK,
  type PublicSiteVisitor,
  publicCtx,
} from '../../src/public'

const state = vi.hoisted(() => ({
  /** Served in place of each request's own handle, when set. */
  db: null as object | null,
  /** Bodies handed out by `/held` and not let go. */
  held: 0,
  /** Statements on the owner's handle. */
  statements: 0,
  opened: 0,
  closed: [] as string[],
  /** Settled by a visitor's render: what an anonymous one still running waits for. */
  gate: null as null | { promise: Promise<void>; resolve: () => void },
  variantSaw: [] as (string | null)[],
  renders: [] as { path: string; visitor: string | undefined; cookie: string | undefined }[],
  generation: 'g1',
  generationReads: 0,
  maxAgeSeconds: 0,
  /** What `/restricted` does now. */
  restricted: false,
  attrs: (async () => ({ org: 'acme' })) as (
    person: { userId: string; role: string },
    db: Database
  ) => Promise<Record<string, unknown>>,
  attrCalls: 0,
  verify: (() => true) as (request: { form: Record<string, string>; ip: string }) => boolean,
  mail: null as null | ((content: Record<string, unknown>) => object),
  page: null as null | ((content: object, site: Record<string, unknown>) => unknown),
  visitors: true,
  logs: [] as string[],
  onAdmitted: [] as { profile?: unknown }[],
}))

vi.mock('@rocketflare/kit-core/db/client', async importOriginal => {
  const real = await importOriginal<typeof import('@rocketflare/kit-core/db/client')>()
  return {
    ...real,
    openDatabase: (...args: Parameters<typeof real.openDatabase>) => {
      const handle = real.openDatabase(...args)
      const nth = ++state.opened
      const close = handle.close
      handle.close = async () => {
        state.closed.push(`client ${nth}`)
        await close()
      }
      if (state.db) {
        // Each request opens a client of its own, over the one transaction.
        const db = new Proxy(state.db, {
          get: (tx, key) =>
            typeof key === 'symbol' && !(key in tx)
              ? Reflect.get(handle.db, key)
              : Reflect.get(tx, key),
        })
        return { ...handle, db: db as typeof handle.db }
      }
      for (const method of ['select', 'execute', 'transaction', 'insert', 'update', 'delete']) {
        const db = handle.db as unknown as Record<string, (...a: unknown[]) => unknown>
        const own = db[method]
        Object.defineProperty(db, method, {
          value(...called: unknown[]) {
            state.statements += 1
            return own?.apply(db, called)
          },
        })
      }
      return handle
    },
  }
})

vi.mock('@rocketflare/kit-core/observability/logger', async importOriginal => {
  const real = await importOriginal<typeof import('@rocketflare/kit-core/observability/logger')>()
  type Logger = ReturnType<typeof real.createLogger>
  const LEVELS = ['debug', 'info', 'warn', 'error', 'child', 'setBindings']
  // Every line and every field a child logger is given, whatever the level written.
  const recording = (logger: Logger): Logger =>
    new Proxy(logger, {
      get(target, prop) {
        const own = Reflect.get(target, prop, target)
        if (typeof own !== 'function') return own
        return (...args: unknown[]) => {
          if (LEVELS.includes(String(prop))) state.logs.push(JSON.stringify(args))
          const answer = own.apply(target, args)
          return prop === 'child' ? recording(answer) : answer
        }
      },
    })
  return {
    ...real,
    createLogger: (options: Parameters<typeof real.createLogger>[0]) =>
      recording(real.createLogger(options)),
  }
})

vi.mock('@kit-app/shared/plugins/index', async importOriginal => {
  const real = await importOriginal<typeof import('@kit-app/shared/plugins/index')>()
  const { z } = await import('zod')
  const vars = { id: 'portal-vars', config: { PORTAL_HOSTS: z.string().optional() } }
  return { ...real, SHARED_PLUGINS: [vars], sharedPlugins: [vars] }
})

const db = setupTestDatabase()
type Db = typeof db
const ID = 'portal-fixture'
const ROLE = 'fixturePartner'
const DROPPED = 'fixtureDropped'
const external = { rank: 50, like: 'member', external: true }
const contracts = buildRoleContracts({
  [ROLE]: { label: 'Partner', ...external },
  // Registered by the app, offered by no plugin.
  [DROPPED]: { label: 'Dropped', ...external },
} as never)

/** The plugin's own copies, as the sites plugin keeps in R2: by path, with the mark, nobody's when visited. */
const copies = new Map<string, Response>()

const site = createRouter()
const hello = (v: PublicSiteVisitor) => `hello ${v.email} of ${v.attrs.org}`
site.use('*', async (c, next) => {
  const { visitor } = publicCtx(c)
  state.renders.push({
    path: c.req.path,
    visitor: visitor?.userId,
    cookie: c.req.header('cookie'),
  })
  await next()
})
site.get('/everyone', c => c.text('for everyone'))
site.get('/teaser', async c => {
  const { visitor } = publicCtx(c)
  if (visitor) return c.text(hello(visitor))
  const kept = copies.get('/teaser')
  if (kept) return kept.clone()
  const res = c.text('teaser', 200, { [MARK]: '1', ETag: '"v1"', 'Cache-Control': 'max-age=60' })
  copies.set('/teaser', res.clone())
  return res
})
site.get('/redirected', c => {
  const { visitor } = publicCtx(c)
  if (visitor) return c.text(`${hello(visitor)} ${new URL(c.req.url).search}`)
  return c.body(null, 302, {
    Location: '/sign-in',
    [MARK]: '1',
    'Cache-Control': 'private, no-store',
  })
})
site.get('/hidden', c => {
  const { visitor } = publicCtx(c)
  if (visitor) return c.text(hello(visitor))
  return c.text('Not Found', 404, { 'Cache-Control': 'no-store' })
})
site.get('/restricted', c => {
  if (!state.restricted) return c.text('open')
  return c.text('members only', 200, { [MARK]: '1' })
})
/** Who this page is for, remembered as a careless plugin does: the key does not say who asked. */
const audience = (c: Parameters<typeof publicCtx>[0]) => {
  const { db: own, visitor, site: at } = publicCtx(c)
  return rememberForRequest(
    own,
    `${at?.host}:${ID}:audience`,
    async () => visitor?.email ?? 'nobody'
  )
}
const forVisitor = async (c: Parameters<typeof publicCtx>[0]) => {
  const answer = `for ${await audience(c)}`
  state.gate?.resolve()
  return new Response(answer)
}
site.get('/streamed', async c => {
  if (publicCtx(c).visitor) return forVisitor(c)
  const body = new ReadableStream({
    async start(controller) {
      await state.gate?.promise
      controller.enqueue(new TextEncoder().encode(`for ${await audience(c)}`))
      controller.close()
    },
  })
  return new Response(body, { headers: { [MARK]: '1' } })
})
site.get('/copied', async c => {
  const ctx = publicCtx(c)
  if (ctx.visitor) return forVisitor(c)
  ctx.defer(async () => {
    await state.gate?.promise
    copies.set('/copied', new Response(`for ${await audience(c)}`))
  })
  return c.text('teaser', 200, { [MARK]: '1' })
})
/** Pages that hold something open until they are read, or nobody will. */
const held = (headers: Record<string, string>, status = 200) => {
  state.held += 1
  const body = new ReadableStream({
    pull: controller => controller.enqueue(new TextEncoder().encode('x')),
    cancel: () => {
      state.held -= 1
    },
  })
  return new Response(body, { status, headers })
}
const holding = (path: string, headers: Record<string, string>, status?: number) =>
  site.get(path, c => {
    const { visitor } = publicCtx(c)
    return visitor ? c.text(`${state.held} held`) : held(headers, status)
  })
holding('/held', { [MARK]: '1', 'Cache-Control': 'private, no-store' })
holding('/held-missing', { 'Cache-Control': 'no-store' }, 404)
site.get('/deferred', c => {
  const ctx = publicCtx(c)
  if (!ctx.visitor) return c.text('no', 404)
  ctx.defer(async () => {
    await new Promise(done => setTimeout(done, 20))
    state.closed.push('work done')
  })
  return c.text('yes')
})
site.get('/missing', c => c.text('Not Found', 404))
site.get('/missing-kept', c =>
  c.text('Not Found', 404, { 'Cache-Control': 'max-age=60', 'CDN-Cache-Control': 'max-age=60' })
)
site.get('/validated', c => {
  const { visitor } = publicCtx(c)
  if (c.req.header('if-none-match') || c.req.header('if-modified-since')) return c.body(null, 304)
  return visitor ? c.text(hello(visitor)) : c.text('teaser', 200, { [MARK]: '1' })
})
site.get('/kept-by-others', c =>
  publicCtx(c).visitor
    ? c.text('theirs', 200, {
        'CDN-Cache-Control': 'max-age=60',
        'Cloudflare-CDN-Cache-Control': 'max-age=60',
        'Surrogate-Control': 'max-age=60',
        Expires: 'Fri, 01 Jan 2100 00:00:00 GMT',
      })
    : c.text('anybody', 200, { [MARK]: '1' })
)
site.get('/sets-cookie', c => {
  const { visitor } = publicCtx(c)
  if (visitor) return c.text('theirs', 200, { 'Set-Cookie': 'seen=1' })
  return c.text('anybody', 200, { [MARK]: '1' })
})
site.get('/rows', async c => {
  const { visitor, db: own } = publicCtx(c)
  if (!visitor) return c.text('no', 404, { 'Cache-Control': 'no-store' })
  // Deliberately without a tenant filter: what row-level security leaves.
  const rows = await own.select({ tenantId: tenantUsers.tenantId }).from(tenantUsers)
  return c.json([...new Set(rows.map(r => r.tenantId))])
})
site.get('/context', c => {
  const ctx = publicCtx(c)
  if (!ctx.visitor) return c.text('no', 404, { 'Cache-Control': 'no-store' })
  return c.json({
    visitor: ctx.visitor,
    auth: c.get('auth') ?? null,
    actor: ctx.actor.kind,
    headers: Object.fromEntries(c.req.raw.headers),
  })
})
site.get('/peek/*', c => {
  const cookies = c.req.header('cookie') ?? 'none'
  const said = `${publicCtx(c).visitor?.email ?? 'nobody'} ${new URL(c.req.url).search} ${cookies}`
  return c.text(said, 200, { 'Cache-Control': 'max-age=60', 'Set-Cookie': 'peek=2' })
})
site.post('/form', c => c.json({ visitor: publicCtx(c).visitor?.userId ?? null }))
site.post('/join', async c => {
  const { email, company } = await c.req.json()
  await identityFor(c, ID).register({ email, role: ROLE, profile: { company } })
  // A bare Response: the kit's cookie must reach the browser whatever a handler returns.
  return new Response('sent')
})
site.post('/invite', async c => {
  // What a hostile page or a careless router might try.
  c.set('auth', {
    user: { id: 'x', name: 'Boss' },
    tenantId: 'y',
    tenantUser: { role: 'owner' },
  } as never)
  const { email, host, description, redirectTo } = await c.req.json()
  await identityFor(c, ID).invite({ email, role: ROLE, host, description, redirectTo })
  return c.text('invited')
})
site.post('/leave', async c => {
  await identityFor(c, ID).endMembership(await c.req.json())
  return c.text('left')
})

site.post('/out', async c => {
  c.set('auth', { user: { id: (await c.req.json()).userId } } as never)
  await identityFor(c, ID).signOutEverywhere()
  // A bare Response, as `/join` answers.
  return new Response('out')
})

site.post('/forget', async c => {
  const input = await c.req.json()
  return c.json(await identityFor(c, ID).provision.deleteFormerExternal(input))
})

site.post('/end', async c => {
  const input = await c.req.json()
  return c.json(await identityFor(c, ID).provision.endExternalMembership(input))
})

const forms = ['/form', '/join', '/invite', '/leave', '/out', '/forget', '/end'].map(path => ({
  path,
}))
const plugin = {
  id: ID,
  kind: 'plugin',
  shared: { id: ID, label: ID, roles: { [ROLE]: contracts.definitions[ROLE as never] } },
  personAttributes: {
    [ROLE]: async ({ db }: { db: Database }, person: { userId: string; role: string }) => {
      state.attrCalls += 1
      return state.attrs(person, db)
    },
  },
  hooks: {
    onExternalMemberAdmitted: async (_tx: unknown, event: { profile?: unknown }) => {
      state.onAdmitted.push(event)
    },
  },
  publicSites: {
    hostsVar: 'PORTAL_HOSTS',
    hosts: (config: unknown) =>
      ((config as { PORTAL_HOSTS?: string }).PORTAL_HOSTS ?? '')
        .split(',')
        .filter(Boolean)
        .map(entry => entry.split('=')[0]),
    router: site,
    forms,
    previews: (pathname: string) => pathname.startsWith('/peek/'),
    get visitors() {
      if (!state.visitors) return undefined
      return {
        verify: (r: Parameters<typeof state.verify>[0]) => state.verify(r),
        ...(state.mail && { mail: state.mail }),
        ...(state.page && { page: state.page }),
      }
    },
    cache: {
      generation: async () => {
        state.generationReads += 1
        return state.generation
      },
      generationMaxAgeSeconds: () => state.maxAgeSeconds,
      ttlSeconds: 300,
      variant: (r: Request) => {
        state.variantSaw.push(r.headers.get('cookie'), r.headers.get('authorization'))
        return null
      },
    },
  },
}
const appOf = (...plugins: unknown[]) =>
  createApp([
    ...kit.units.map(u =>
      u.id === 'kit:core' ? createKitCoreUnit(checkMatrix(withAppRoles(kitRoles, contracts))) : u
    ),
    ...plugins,
  ] as never) as never
const oneApp = appOf(plugin)
/** The site is one plugin's and the people another's, as with sites and a portal. */
const { publicSites, ...people } = Object.getOwnPropertyDescriptors(plugin)
const apartApp = appOf(Object.defineProperties({}, people), {
  id: 'site-fixture',
  kind: 'plugin',
  shared: { id: 'site-fixture', label: 'site-fixture' },
  publicSites: publicSites.value,
})
/** The same site and people as an app's own domain declares them. */
const domainApp = appOf(
  defineDomain({
    id: ID,
    shared: plugin.shared as unknown as SharedPlugin,
    personAttributes: { [ROLE]: async (_ctx, person) => ({ org: `domain of ${person.role}` }) },
    publicSites: {
      hostsVar: 'PORTAL_HOSTS',
      hosts: plugin.publicSites.hosts,
      router: site,
      visitors: true,
    },
  })
)
let app = oneApp

class MemoryCache {
  readonly store = new Map<string, Response>()
  async match(key: Request) {
    return this.store.get(key.url)?.clone()
  }
  async put(key: Request, response: Response) {
    this.store.set(key.url, new Response(await response.arrayBuffer(), response))
  }
}
let cache: MemoryCache

const initial = { ...state }
beforeEach(() => {
  app = oneApp
  cache = new MemoryCache()
  copies.clear()
  vi.stubGlobal('caches', { default: cache })
  Object.assign(state, initial, {
    renders: [],
    onAdmitted: [],
    logs: [],
    closed: [],
    variantSaw: [],
    db: state.db,
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

interface Site {
  env: TestEnv
  mail: RecordingSendEmail
  host: string
  /** Another host of the same organisation. */
  sibling: string
  /** Another organisation and its host; absent in an app of one. */
  other?: { tenantId: string; host: string }
  tenantId: string
  tenantName: string
  db: Db
  logs: string[]
}

function deploy(
  on: Db,
  mode: 'multi' | 'single',
  tenant: { id: string; name: string },
  other?: { id: string },
  vars: Record<string, string> = {}
): Site {
  const name = uniqueId().toLowerCase()
  const [host, sibling, theirs] = ['portal', 'docs', 'other'].map(n => `${n}-${name}.x.test`) as [
    string,
    string,
    string,
  ]
  const mail = new RecordingSendEmail()
  const hosts =
    mode === 'multi'
      ? [`${host}=${tenant.id}`, `${sibling}=${tenant.id}`, `${theirs}=${other?.id}`]
      : [host, sibling]
  const env = createTestEnv({
    TENANCY_MODE: mode,
    TENANT_SCOPE_MODE: mode === 'multi' ? 'enforce' : 'off',
    PORTAL_HOSTS: hosts.join(),
    APP_NAME: 'Backoffice9000',
    APP_ENV: 'production',
    APP_URL: 'https://app.x.test',
    EMAIL_SENDER: 'cloudflare',
    EMAIL_FROM: 'Backoffice9000 <post@mail.x.test>',
    EMAIL: mail,
    ...vars,
  } as never)
  const found = { tenantId: tenant.id, tenantName: tenant.name }
  return {
    env,
    mail,
    host,
    sibling,
    ...(other && { other: { tenantId: other.id, host: theirs } }),
    ...found,
    db: on,
    logs: [],
  }
}

/** The one tenant of `single` is the oldest: made in a transaction nobody else sees. */
async function single(check: (d: Site) => Promise<void>, vars?: Record<string, string>) {
  const rollback = new Error('rollback')
  await db
    .transaction(async tx => {
      const on = tx as unknown as Db
      const tenant = await createTestTenant(on, { createdAt: new Date(0) })
      state.db = tx
      await check(deploy(on, 'single', tenant, undefined, vars))
      throw rollback
    })
    .catch(err => {
      if (err !== rollback) throw err
    })
    .finally(() => {
      state.db = null
    })
}

async function multi(check: (d: Site) => Promise<void>, vars?: Record<string, string>) {
  await check(deploy(db, 'multi', await createTestTenant(db), await createTestTenant(db), vars))
}

const MODES = [
  ['one organisation, row-level security off', single],
  ['one of many, row-level security enforced', multi],
] as const

const get = (d: Site, path: string, headers: Record<string, string> = {}, host = d.host) =>
  request(`https://${host}${path}`, { headers, redirect: 'manual' }, { env: d.env, app })

const partner = (d: Site, more: Partial<Parameters<typeof visitorAs>[1]> = {}) =>
  visitorAs(d.db, { role: ROLE, tenantId: d.tenantId, host: d.host, ...more })

const visit = async (d: Site, v: TestVisitor, path: string, init?: RequestInit) =>
  v.request(path, init, { env: d.env, app })

const formPost = (
  d: Site,
  path: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
  host = d.host
) =>
  request(
    `https://${host}${path}`,
    {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Origin: `https://${host}`,
        'cf-connecting-ip': uniqueId(),
        'Content-Type': 'application/x-www-form-urlencoded',
        ...headers,
      },
      body: new URLSearchParams(fields).toString(),
    },
    { env: d.env, app }
  )

const jsonPost = (
  d: Site,
  path: string,
  body: object,
  headers: Record<string, string> = {},
  host = d.host
) =>
  request(
    `https://${host}${path}`,
    {
      method: 'POST',
      headers: { Origin: `https://${host}`, 'cf-connecting-ip': uniqueId(), ...headers },
    },
    { env: d.env, app, json: body }
  )

const newEmail = () => `person_${uniqueId().toLowerCase()}@example.test`
const cookiesOf = (res: Response) => {
  const jar: Record<string, string> = {}
  for (const line of res.headers.getSetCookie()) {
    const [pair = ''] = line.split(';')
    const at = pair.indexOf('=')
    jar[pair.slice(0, at)] = pair.slice(at + 1)
  }
  return jar
}
const cookieHeader = (jar: Record<string, string>) => ({
  Cookie: Object.entries(jar)
    .filter(([, value]) => value)
    .map(([k, v]) => `${k}=${v}`)
    .join('; '),
})
const linkIn = (d: Site, email: string) => {
  const mail = d.mail.sent.filter(m => m.to === email).at(-1)
  const url = /https:\/\/\S+\/__auth\/callback\?token=[\w-]+/.exec(mail?.text ?? '')?.[0]
  if (!url) throw new Error('no link was sent')
  return new URL(url)
}

/** Open the mailed link and press the button, in the browser that holds `jar`. */
async function openLink(
  d: Site,
  link: URL,
  jar: Record<string, string> = {},
  host = link.hostname
) {
  const page = await get(d, `${link.pathname}${link.search}`, cookieHeader(jar), host)
  const html = await page.text()
  const field = (name: string) => new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1] ?? ''
  const opened = { ...jar, ...cookiesOf(page) }
  const res = await formPost(
    d,
    '/__auth/confirm',
    { token: field('token'), flow: field('flow') },
    cookieHeader(opened),
    host
  )
  return { page, html, res, jar: { ...opened, ...cookiesOf(res) } }
}

describe.each(MODES)('signing in on a site host: %s', (_name, inMode) => {
  it('registers, opens the link, presses the button, sees a gated page and signs out', () =>
    inMode(async d => {
      const email = newEmail()
      const joined = await jsonPost(d, '/join', { email, company: 'Acme' })
      expect(await joined.text()).toBe('sent')
      const jar = cookiesOf(joined)
      expect(Object.keys(jar)).toEqual(['__Host-visitor_profile'])
      const attributes = joined.headers.getSetCookie()[0]
      for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=900']) {
        expect(attributes).toContain(part)
      }

      const used = await openLink(d, linkIn(d, email), jar)
      expect(used.res.status).toBe(303)
      expect(used.res.headers.get('location')).toBe('/')
      expect(state.onAdmitted).toMatchObject([{ profile: { company: 'Acme' } }])
      const session = used.res.headers.getSetCookie().find(c => c.startsWith('__Host-visitor='))
      for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) {
        expect(session).toContain(part)
      }
      expect(session).not.toContain('Domain')
      expect(used.jar['__Host-visitor_profile']).toBe('')
      expect(used.jar['__Host-visitor_flow']).toBe('')

      const me = cookieHeader(used.jar)
      expect(await (await get(d, '/teaser', me)).text()).toBe(`hello ${email} of acme`)
      const out = await formPost(d, '/__auth/logout', { redirectTo: '/bye' }, me)
      expect(out.status).toBe(303)
      expect(out.headers.get('location')).toBe('/bye')
      expect(cookiesOf(out)['__Host-visitor']).toBe('')
      // The row is gone, so the cookie is worth nothing to whoever kept it.
      expect(await (await get(d, '/teaser', me)).text()).toBe('teaser')
    }))

  it('serves a site, its visitors and their attributes for a domain of the app', () =>
    inMode(async d => {
      app = domainApp
      const { user } = await partner(d)
      await formPost(d, '/__auth/request', { email: user.email })
      const used = await openLink(d, linkIn(d, user.email))
      expect(used.res.status).toBe(303)
      const page = await get(d, '/hidden', cookieHeader(used.jar))
      expect(await page.text()).toBe(`hello ${user.email} of domain of ${ROLE}`)
    }))

  it('shows a page that uses nothing up, is never stored and sends no referrer', () =>
    inMode(async d => {
      const { user } = await partner(d)
      await formPost(d, '/__auth/request', { email: user.email })
      const link = linkIn(d, user.email)
      for (let i = 0; i < 3; i++) {
        const page = await get(d, `${link.pathname}${link.search}`)
        expect(page.status).toBe(200)
        expect(page.headers.get('cache-control')).toBe('no-store')
        expect(page.headers.get('referrer-policy')).toBe('no-referrer')
        const csp = page.headers.get('content-security-policy') ?? ''
        expect(csp).toContain(`form-action https://${d.host}`)
        expect(csp).toContain("default-src 'none'")
      }
      expect(cache.store.size).toBe(0)
      expect((await openLink(d, link)).res.status).toBe(303)
      const again = await openLink(d, link)
      expect(again.res.status).toBe(400)
      expect(again.jar['__Host-visitor']).toBeUndefined()
    }))

  it('says to continue only with a link you asked for, and who you would stop being', () =>
    inMode(async d => {
      const [first, second] = [await partner(d), await partner(d)]
      await formPost(d, '/__auth/request', { email: second.user.email })
      const link = linkIn(d, second.user.email)
      const open = async (headers = {}) =>
        (await get(d, `${link.pathname}${link.search}`, headers)).text()
      const stranger = await open()
      expect(stranger).toContain('Continue only if you asked for this link.')
      expect(stranger).not.toContain('You are signed in')
      const signedIn = await open(first.headers)
      expect(signedIn).toContain(`You are signed in as ${first.user.email}. Continuing replaces`)
      for (const html of [stranger, signedIn, await open({ Cookie: '__Host-visitor=junk' })]) {
        expect(html).not.toContain(second.user.email)
      }
    }))

  it('tells an invited person who invited them, where and what for, not that they asked', () =>
    inMode(async d => {
      const v = await partner(d, { user: { name: 'Ana <b>Boss</b>' } })
      const email = newEmail()
      const res = await jsonPost(
        d,
        '/invite',
        { email, host: d.host, description: 'Acme Ltd, as an administrator' },
        v.headers
      )
      expect(await res.text()).toBe('invited')
      const [mail] = await d.db.select().from(emailOutbox).where(eq(emailOutbox.recipient, email))
      const link = new URL(mail?.link ?? '')
      const open = async (url = link) => (await get(d, `${url.pathname}${url.search}`)).text()
      const html = await open()
      expect(html).toMatch(new RegExp(`<h1>You\\S*re invited to ${d.tenantName}</h1>`))
      expect(html).toContain(
        `<bdi>Ana &lt;b&gt;Boss&lt;/b&gt;</bdi> has invited you to join <bdi>${d.tenantName}</bdi>.`
      )
      expect(html).toContain('“Acme Ltd, as an administrator”')
      expect(html).toContain("If you weren't expecting this, close this page.")
      expect(html).not.toContain('asked for this link')
      for (const secret of [d.host, email]) expect(html).not.toContain(secret)

      // Used up, it is told from a link that never was by nobody.
      expect((await openLink(d, link)).res.status).toBe(303)
      const never = new URL(link)
      never.searchParams.set('token', 'x'.repeat(43))
      const alike = (page: string) => page.replace(/value="[^"]*"/g, '')
      expect(alike(await open())).toBe(alike(await open(never)))
      expect(await open()).toContain('Continue only if you asked for this link.')
      expect(await open()).toContain(`<h1>Sign in to ${d.tenantName}</h1>`)
    }))

  describe('in the look the site gives', () => {
    const LOGO = 'data:image/png;base64,iVBORw0KGgo='
    const LIGHT = { background: '#fff7ed', surface: '#ffffff', text: '#431407', accent: '#c2410c' }
    const DARK = { background: '#1c0a00', surface: '#2a1204', text: '#ffedd5', accent: '#fdba74' }
    /** Everything the kit answers with on these paths: a link's page, its refusal, a request's two. */
    const pages = async (d: Site) => {
      const { user, headers } = await partner(d)
      await formPost(d, '/__auth/request', { email: user.email })
      const link = linkIn(d, user.email)
      return {
        link: await get(d, `${link.pathname}${link.search}`, headers),
        refused: await formPost(d, '/__auth/confirm', {}),
        sent: await formPost(d, '/__auth/request', { email: newEmail() }),
        wrong: await formPost(d, '/__auth/request', { email: 'nope' }),
      }
    }
    const textsOf = async (all: Record<string, Response>) =>
      Object.fromEntries(
        await Promise.all(Object.entries(all).map(async ([k, r]) => [k, await r.text()] as const))
      ) as Record<string, string>
    /** What the kit alone writes: the page below its header, tokens and addresses aside. */
    const kitPart = (html: string) =>
      html
        .slice(html.indexOf('<h1>'))
        .replace(/value="[^"]*"/g, '')
        .replace(/signed in as \S+\./, 'signed in as X.')

    it('takes its name, logo and colours, and leaves the words, the form and the headers', () =>
      inMode(async d => {
        const plain = await pages(d)
        const plainHeaders = Object.fromEntries(plain.link.headers)
        const plainText = await textsOf(plain)
        const asked: unknown[] = []
        state.page = async (content, site) => {
          const rows = await (site.db as Database)
            .select({ name: tenants.name })
            .from(tenants)
            .where(eq(tenants.id, site.tenantId as string))
          asked.push([content, site.host, site.tenantId, rows])
          return { siteName: 'Partners & Co', logo: LOGO, colors: { light: LIGHT, dark: DARK } }
        }
        const styled = await pages(d)
        const headers = Object.fromEntries(styled.link.headers)
        const text = await textsOf(styled)
        expect(asked).toEqual(
          // The second is the mail's, which says the site's name too.
          ['sent', 'sign_in', 'sign_in', 'refused', 'sent', 'refused'].map(kind => [
            { kind, org: d.tenantName },
            d.host,
            d.tenantId,
            [{ name: d.tenantName }],
          ])
        )
        for (const [name, html] of Object.entries(text)) {
          expect(html, name).toContain(`<img src="${LOGO}" alt="">`)
          expect(html, name).toContain('Partners &amp; Co')
          for (const color of [...Object.values(LIGHT), ...Object.values(DARK)]) {
            expect(html, name).toContain(color)
          }
          expect(html, name).not.toContain(d.host)
          const kit = kitPart(plainText[name] ?? '')
          expect(kitPart(html), name).toBe(kit.replaceAll(d.tenantName, 'Partners &amp; Co'))
        }
        for (const name of ['cache-control', 'referrer-policy', 'x-frame-options']) {
          expect(headers[name], name).toBe(plainHeaders[name])
        }
      }))

    it('is one style of the kit’s, with no script, nothing from outside and no frame', () =>
      inMode(async d => {
        const answers = [await get(d, '/__auth/callback?token=x')]
        state.page = () => ({ logo: LOGO, colors: { light: LIGHT } })
        answers.push(await get(d, '/__auth/callback?token=x'))
        for (const [i, res] of answers.entries()) {
          const html = await res.text()
          const styles = [...html.matchAll(/<style>(.*?)<\/style>/gs)].map(m => m[1] ?? '')
          expect(styles).toHaveLength(1)
          expect(styles[0]).not.toMatch(/url\(|@import/)
          const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(styles[0]))
          const hash = btoa(String.fromCharCode(...new Uint8Array(digest)))
          expect(res.headers.get('content-security-policy')).toBe(
            [
              "default-src 'none'",
              `style-src 'sha256-${hash}'`,
              ...(i === 1 ? ['img-src data:'] : []),
              `form-action https://${d.host}`,
              "base-uri 'none'",
              "frame-ancestors 'none'",
            ].join('; ')
          )
          expect(html).not.toMatch(/<script|<link|\son\w+=/)
        }
      }))

    it('is the kit’s own when the site’s throws or answers what a page may not hold', () =>
      inMode(async d => {
        const light = (more: object) => ({ colors: { light: { ...LIGHT, ...more } } })
        const wrong: [string, () => unknown][] = [
          [
            'Error',
            () => {
              throw new Error('quoted-secret')
            },
          ],
          ['no answer', () => null],
          ['siteName', () => ({ siteName: ' ' })],
          ['siteName', () => ({ siteName: 'quoted-secret'.repeat(9) })],
          ['siteName', () => ({ siteName: { toString: () => 'quoted-secret' } })],
          ['logo', () => ({ logo: 'https://quoted-secret.test/logo.png' })],
          ['logo', () => ({ logo: 'data:text/html;base64,iVBORw0KGgo=' })],
          ['logo', () => ({ logo: `${LOGO}"><p>quoted-secret` })],
          ['logo', () => ({ logo: `data:image/png;base64,${'A'.repeat(70_000)}` })],
          ['accent', () => light({ accent: '#000;}form{display:none}' })],
          ['background', () => light({ background: 'url(https://quoted-secret.test)' })],
          ['surface', () => light({ surface: undefined })],
          ['text on surface', () => light({ text: '#fdfdfd', background: '#000000' })],
          ['text on background', () => light({ text: '#777777', background: '#707070' })],
          ['colors.dark', () => ({ colors: { light: LIGHT, dark: { ...DARK, text: '#1c0a00' } } })],
          ['layout', () => ({ layout: 'none;}p{display:none' })],
          ['align', () => ({ align: 'constructor' })],
          ['corners', () => ({ corners: 1 })],
          ['font', () => ({ font: 'toString' })],
          ...[
            'https://quoted-secret.test/f.woff2',
            '//quoted-secret.test/f.woff2',
            '/site-assets/../media/f.woff2',
            '/site-assets/f.woff2)}form{display:none}',
            '/media/f.woff2',
            '/site-assets/f.svg',
            7,
          ].map(
            src => ['fontFiles.src', () => ({ fontFiles: [{ src }] })] as [string, () => object]
          ),
          ['fontFiles.weight', () => ({ fontFiles: [{ src: '/assets/f.woff2', weight: '1;}' }] })],
          ['fontFiles', () => ({ fontFiles: Array(5).fill({ src: '/assets/f.woff2' }) })],
        ]
        const open = async () => (await get(d, '/__auth/callback?token=x')).text()
        const strip = (html: string) => html.replace(/value="[^"]*"/g, '')
        const kit = strip(await open())
        for (const [why, answer] of wrong) {
          state.page = answer
          state.logs.length = 0
          expect(strip(await open()), why).toBe(kit)
          const logged = state.logs.filter(line => line.includes('visitor page'))
          expect(logged, why).toHaveLength(1)
          expect(logged[0]).toContain(why)
          expect(state.logs.join(), why).not.toContain('quoted-secret')
        }
      }))

    it('may use the site’s own font files, from this host alone', () =>
      inMode(async d => {
        const src = '/site-assets/fonts/brand-var.woff2'
        state.page = () => ({ font: 'serif', fontFiles: [{ src, weight: [100, 900] }] })
        const res = await get(d, '/__auth/callback?token=x')
        expect(res.headers.get('content-security-policy')).toContain(`font-src https://${d.host};`)
        const html = await res.text()
        expect(html).toContain(
          `@font-face{font-family:site;src:url(${src}) format("woff2");font-weight:100 900;`
        )
        expect(html).toContain('site,ui-serif')
      }))

    it('writes a site’s name as text', () =>
      inMode(async d => {
        state.page = () => ({ siteName: '<img src=x onerror=alert(1)>' })
        const html = await (await get(d, '/__auth/callback?token=x')).text()
        expect(html).toContain('Sign in to &lt;img src=x onerror=alert(1)&gt;')
        expect(html).not.toContain('<img')
      }))

    it('is not asked for by a request refused before the organisation is read', () =>
      inMode(async d => {
        let asked = 0
        state.page = () => {
          asked += 1
          return {}
        }
        const elsewhere = { Origin: 'https://evil.example' }
        expect((await formPost(d, '/__auth/request', {}, elsewhere)).status).toBe(403)
        state.verify = () => false
        expect((await formPost(d, '/__auth/request', { email: newEmail() })).status).toBe(403)
        expect(asked).toBe(0)
        expect(state.logs.filter(line => line.includes('visitor page'))).toEqual([])
      }))
  })

  it('lets no page frame any answer under /__auth/', () =>
    inMode(async d => {
      const answers = [
        await get(d, '/__auth/callback'),
        await get(d, `/__auth/callback?token=${'x'.repeat(43)}`),
        await get(d, '/__auth/request'),
        await get(d, '/__auth/nothing'),
        await formPost(d, '/__auth/request', { email: 'nope' }),
        await formPost(d, '/__auth/request', { email: newEmail() }),
        await formPost(d, '/__auth/confirm', {}),
        await formPost(d, '/__auth/logout', {}),
      ]
      for (const [i, res] of answers.entries()) {
        expect(res.headers.get('x-frame-options'), String(i)).toBe('DENY')
        expect(res.headers.get('content-security-policy'), String(i)).toContain(
          "frame-ancestors 'none'"
        )
      }
    }))

  it('will not use a link for one host on another', () =>
    inMode(async d => {
      const { user } = await partner(d)
      await formPost(d, '/__auth/request', { email: user.email })
      const link = linkIn(d, user.email)
      for (const host of [d.sibling, ...(d.other ? [d.other.host] : [])]) {
        const { res, jar } = await openLink(d, link, {}, host)
        expect(res.status).toBe(400)
        expect(jar['__Host-visitor']).toBeUndefined()
      }
      expect((await openLink(d, link)).res.status).toBe(303)
    }))

  it('uses a link only for the browser that opened it, from this very host', () =>
    inMode(async d => {
      const { user } = await partner(d)
      await formPost(d, '/__auth/request', { email: user.email })
      const link = linkIn(d, user.email)
      const token = link.searchParams.get('token') ?? ''
      const opened = await get(d, `${link.pathname}${link.search}`)
      const flow = cookiesOf(opened)['__Host-visitor_flow'] ?? ''
      const cookie = { Cookie: `__Host-visitor_flow=${flow}` }
      const tries: [Record<string, string>, Record<string, string>][] = [
        [{ token }, {}],
        [{ token, flow }, {}],
        [{ token }, cookie],
        [{ token, flow: 'x'.repeat(43) }, cookie],
        [
          { token, flow },
          { ...cookie, Origin: 'https://evil.test' },
        ],
        [
          { token, flow },
          { ...cookie, Origin: `https://${d.sibling}` },
        ],
        [
          { token, flow },
          { ...cookie, 'Sec-Fetch-Site': 'same-site' },
        ],
        [
          { token, flow },
          { ...cookie, 'Sec-Fetch-Site': 'cross-site', Origin: 'null' },
        ],
      ]
      for (const [fields, headers] of tries) {
        const res = await formPost(d, '/__auth/confirm', fields, headers)
        expect([400, 403], JSON.stringify(headers)).toContain(res.status)
        expect(cookiesOf(res)['__Host-visitor']).toBeUndefined()
      }
      // A page that sends no referrer makes a browser say `null`; the rest proves it.
      const own = { ...cookie, Origin: 'null', 'Sec-Fetch-Site': 'same-origin' }
      expect((await formPost(d, '/__auth/confirm', { token, flow }, own)).status).toBe(303)
    }))

  it('refuses to ask for a link or sign out for another site, or for nobody it can tell', () =>
    inMode(async d => {
      const v = await partner(d)
      const bad: Record<string, string>[] = [
        { Origin: 'https://evil.test' },
        { Origin: `https://${d.sibling}` },
        { Origin: 'null' },
        { 'Sec-Fetch-Site': 'same-site' },
      ]
      for (const headers of bad) {
        const fields = { email: v.user.email }
        expect((await formPost(d, '/__auth/request', fields, headers)).status).toBe(403)
        const out = await formPost(d, '/__auth/logout', {}, { ...v.headers, ...headers })
        expect(out.status).toBe(403)
      }
      expect(d.mail.sent).toEqual([])
      expect(await (await visit(d, v, '/teaser')).text()).toContain('hello')
    }))

  it('answers a request for a link the same whoever has the address', () =>
    inMode(async d => {
      const { user } = await partner(d)
      const staff = await createTestUser(d.db)
      await linkUserToTenant(d.db, staff.id, d.tenantId, 'admin')
      const answers = []
      for (const email of [user.email, staff.email, newEmail()]) {
        const res = await formPost(d, '/__auth/request', { email })
        answers.push([res.status, await res.text(), res.headers.getSetCookie()])
      }
      expect(answers[1]).toEqual(answers[0])
      expect(answers[2]).toEqual(answers[0])
      expect(d.mail.sent.map(m => m.to)).toEqual([user.email])
    }))

  it('asks the site whether it is a person first, and does nothing when it is not', () =>
    inMode(async d => {
      const { user } = await partner(d)
      const asked: unknown[] = []
      state.verify = r => {
        asked.push(r)
        return r.form['cf-turnstile-response'] === 'good'
      }
      const before = state.statements
      const fields = { email: user.email, 'cf-turnstile-response': 'bad' }
      const res = await formPost(d, '/__auth/request', fields, {
        'cf-connecting-ip': '198.51.100.7',
      })
      expect(res.status).toBe(403)
      expect(asked).toEqual([{ form: fields, ip: '198.51.100.7' }])
      expect(state.statements).toBe(before)
      state.verify = () => {
        throw new Error('down')
      }
      expect((await formPost(d, '/__auth/request', fields)).status).toBe(403)
      expect(d.mail.sent).toEqual([])
      state.verify = () => true
      const json = { Accept: 'application/json' }
      const ok = await formPost(d, '/__auth/request', { ...fields, email: user.email }, json)
      expect([ok.status, await ok.json()]).toEqual([202, { ok: true }])
      const bad = await formPost(d, '/__auth/request', { email: 'nope' }, json)
      expect([bad.status, (await bad.json()) as object]).toMatchObject([
        400,
        { code: 'validation_failed' },
      ])
      const sent = { email: user.email, sentTo: '//evil.test' }
      expect((await formPost(d, '/__auth/request', sent)).headers.get('location')).toBe('/')
    }))

  it('logs why a link was refused, and never a token, an address or a cookie', () =>
    inMode(async d => {
      const { user } = await partner(d)
      await formPost(d, '/__auth/request', { email: user.email })
      const link = linkIn(d, user.email)
      const used = await openLink(d, link)
      await openLink(d, link)
      await get(d, '/hidden', cookieHeader(used.jar))
      await d.db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, user.id))
      await formPost(d, '/__auth/request', { email: user.email })
      const all = state.logs.join('')
      expect(all).toContain('"reason":"invalid_token"')
      expect(all).toContain('/__auth/confirm')
      const secret = [link.searchParams.get('token'), used.jar['__Host-visitor']]
      for (const value of [...secret, user.email]) {
        expect(value).toBeTruthy()
        expect(all).not.toContain(value)
      }
    }))

  it('replaces whoever was signed in before', () =>
    inMode(async d => {
      const [first, second] = [await partner(d), await partner(d)]
      const token = first.headers.Cookie.split('=')[1] as string
      await formPost(d, '/__auth/request', { email: second.user.email })
      const used = await openLink(d, linkIn(d, second.user.email), { '__Host-visitor': token })
      expect(await (await get(d, '/teaser', cookieHeader(used.jar))).text()).toContain(
        second.user.email
      )
      expect(await (await visit(d, first, '/teaser')).text()).toBe('teaser')
    }))

  it('admits without the profile in a browser that did not fill in the form', () =>
    inMode(async d => {
      const email = newEmail()
      await jsonPost(d, '/join', { email, company: 'Forged' })
      expect((await openLink(d, linkIn(d, email))).res.status).toBe(303)
      expect(state.onAdmitted).toHaveLength(1)
      expect(state.onAdmitted[0]).not.toHaveProperty('profile')
    }))
})

describe.each(MODES)('who is a visitor: %s', (_name, inMode) => {
  it('gives the router the person, their attributes and nothing of the staff app', () =>
    inMode(async d => {
      const v = await partner(d, { user: { name: 'Pat' } })
      const res = await visit(d, v, '/context', {
        headers: { Authorization: 'Bearer notasecret', 'If-None-Match': '"v1"' },
      })
      const seen = (await res.json()) as {
        visitor: PublicSiteVisitor
        auth: unknown
        actor: string
        headers: Record<string, string>
      }
      expect(seen.visitor).toEqual({
        userId: v.user.id,
        tenantId: d.tenantId,
        email: v.user.email,
        name: 'Pat',
        role: ROLE,
        attrs: { org: 'acme' },
      })
      expect(seen.auth).toBeNull()
      expect(seen.actor).toBe('public')
      expect(seen.headers.cookie).toBeUndefined()
      expect(seen.headers['if-none-match']).toBeUndefined()
      expect(res.headers.get('cache-control')).toBe('private, no-store')
    }))

  it('never lets a session of the app work on a site, nor a site session anywhere else', () =>
    inMode(async d => {
      const owner = await createTestUser(d.db)
      await linkUserToTenant(d.db, owner.id, d.tenantId, 'owner')
      const token = await createTestSession(d.db, owner.id, d.tenantId)
      const v = await partner(d)
      const partnerToken = await createTestSession(d.db, v.user.id, d.tenantId)
      for (const t of [token, partnerToken]) {
        for (const headers of [sessionCookieHeader(t), { Cookie: `__Host-visitor=${t}` }]) {
          expect(await (await get(d, '/teaser', headers)).text()).toBe('teaser')
        }
      }
      const mine = v.headers.Cookie.split('=')[1] as string
      const main = (path: string) =>
        get(d, path, { Cookie: `__Host-session=${mine}; __Host-visitor=${mine}` }, 'app.x.test')
      expect((await main('/api/me')).status).toBe(401)
      expect((await get(d, '/teaser', v.headers)).status).toBe(200)
      expect(await (await get(d, '/teaser', v.headers, d.sibling)).text()).toBe('teaser')
      if (d.other) {
        expect(await (await get(d, '/teaser', v.headers, d.other.host)).text()).toBe('teaser')
      }
    }))

  it('answers as anonymous for staff, a global admin, a blocked, a removed and an unoffered person', () =>
    inMode(async d => {
      const change = async (what: string, act: (v: TestVisitor) => Promise<unknown>) => {
        const v = await partner(d)
        expect(await (await visit(d, v, '/teaser')).text(), what).toContain('hello')
        await act(v)
        expect(await (await visit(d, v, '/teaser')).text(), what).toBe('teaser')
        expect((await visit(d, v, '/hidden')).status, what).toBe(404)
      }
      const member = (v: TestVisitor) =>
        and(eq(tenantUsers.userId, v.user.id), eq(tenantUsers.tenantId, d.tenantId))
      const roleIs = (role: string) => (v: TestVisitor) =>
        d.db
          .update(tenantUsers)
          .set({ role: role as never })
          .where(member(v))
      await change('staff', roleIs('admin'))
      await change('a role no plugin offers', roleIs(DROPPED))
      await change('an undeclared role', roleIs('ghost'))
      await change('global admin', v =>
        d.db.update(users).set({ isGlobalAdmin: true }).where(eq(users.id, v.user.id))
      )
      await change('blocked', v =>
        d.db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, v.user.id))
      )
      await change('membership gone, session row left', v =>
        d.db.delete(tenantUsers).where(member(v))
      )
      await change('expired', v =>
        d.db
          .update(userSessions)
          // Long past: in `single` this is one transaction, whose `now()` is when it began.
          .set({ expiresAt: new Date(0) })
          .where(eq(userSessions.userId, v.user.id))
      )
      // Another membership is nothing to fall back to.
      const elsewhere = await createTestTenant(d.db)
      await change('a member elsewhere only', async v => {
        await linkUserToTenant(d.db, v.user.id, elsewhere.id, ROLE as never)
        await d.db.delete(tenantUsers).where(member(v))
      })
    }))

  it('signs nobody in while the plugin that offers their role is off, and says nothing of it', () =>
    inMode(async d => {
      app = apartApp
      const { user } = await partner(d)
      await formPost(d, '/__auth/request', { email: user.email })
      const link = linkIn(d, user.email)
      const row = { tenantId: d.tenantId, domain: ID, enabled: false }
      await d.db.insert(domainSettings).values(row as never)
      const asked = await formPost(d, '/__auth/request', { email: user.email })
      const stranger = await formPost(d, '/__auth/request', { email: newEmail() })
      expect([asked.status, await asked.text()]).toEqual([stranger.status, await stranger.text()])
      expect(asked.status).toBe(200)
      expect(d.mail.sent).toHaveLength(1)
      const used = await openLink(d, link)
      expect(used.res.status).toBe(400)
      expect(used.jar['__Host-visitor']).toBeUndefined()
      await d.db.delete(domainSettings).where(eq(domainSettings.tenantId, d.tenantId))
      // Refused, so not used up.
      expect((await openLink(d, link)).res.status).toBe(303)
    }))

  it('signs nobody in while the site itself is off, and still signs them out', () =>
    inMode(async d => {
      app = apartApp
      const v = await partner(d)
      await formPost(d, '/__auth/request', { email: v.user.email })
      const link = linkIn(d, v.user.email)
      const opened = await get(d, `${link.pathname}${link.search}`)
      const flow = cookiesOf(opened)['__Host-visitor_flow'] ?? ''
      const row = { tenantId: d.tenantId, domain: 'site-fixture', enabled: false }
      await d.db.insert(domainSettings).values(row as never)
      const page = await get(d, `${link.pathname}${link.search}`)
      expect([page.status, page.headers.getSetCookie()]).toEqual([400, []])
      const fields = { token: link.searchParams.get('token') ?? '', flow }
      const headers = { Cookie: `__Host-visitor_flow=${flow}` }
      const used = await formPost(d, '/__auth/confirm', fields, headers)
      expect(used.status).toBe(400)
      expect(await used.text()).toBe(await page.text())
      for (const email of [v.user.email, newEmail()]) {
        expect((await formPost(d, '/__auth/request', { email })).status).toBe(403)
      }
      expect(d.mail.sent).toHaveLength(1)
      expect((await formPost(d, '/__auth/logout', {}, v.headers)).status).toBe(303)
      const rows = await d.db.select().from(userSessions).where(eq(userSessions.userId, v.user.id))
      expect(rows).toEqual([])
    }))

  it('answers as anonymous while the plugin that offers the role is off', () =>
    inMode(async d => {
      const v = await partner(d)
      const row = { tenantId: d.tenantId, domain: ID, enabled: false }
      await d.db.insert(domainSettings).values(row as never)
      expect(await (await visit(d, v, '/teaser')).text()).toBe('teaser')
    }))

  it('deletes the sessions of a person who is removed, or leaves from the site itself', () =>
    inMode(async d => {
      const [leaver, stays] = [await partner(d), await partner(d)]
      await visitorSession(d, leaver, d.sibling)
      const res = await visit(d, leaver, '/leave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: leaver.user.id }),
      })
      expect(await res.text()).toBe('left')
      const rows = (v: TestVisitor) =>
        d.db
          .select()
          .from(userSessions)
          .where(and(eq(userSessions.userId, v.user.id), isNotNull(userSessions.siteHost)))
      expect(await rows(leaver)).toEqual([])
      expect(await rows(stays)).toHaveLength(1)
    }))

  it('ends an external membership that no person asked to end, and no other', () =>
    inMode(async d => {
      const [gone, stays] = [await partner(d), await partner(d)]
      const staff = await createTestUser(d.db)
      await linkUserToTenant(d.db, staff.id, d.tenantId, 'member')
      const end = async (userId: string, tenantId = d.tenantId) => {
        const res = await jsonPost(d, '/end', { tenantId, userId })
        return res.status === 200 ? res.json() : res.status
      }
      const members = async () =>
        (
          await d.db
            .select({ id: tenantUsers.userId })
            .from(tenantUsers)
            .where(eq(tenantUsers.tenantId, d.tenantId))
        ).map(row => row.id)
      const elsewhere = d.other
      if (elsewhere) {
        await linkUserToTenant(d.db, gone.user.id, elsewhere.tenantId, ROLE as never)
        await visitorSession(d, gone, elsewhere.host, elsewhere.tenantId)
      }
      expect(await end(staff.id)).toBe(false)
      expect(await end('nonsense')).toBe(false)
      expect(await end(gone.user.id, crypto.randomUUID())).toBe(404)
      expect(await members()).toEqual(expect.arrayContaining([gone.user.id, staff.id]))

      expect(await end(gone.user.id)).toBe(true)
      // A job may run it again.
      expect(await end(gone.user.id)).toBe(false)
      const left = await members()
      expect(left).not.toContain(gone.user.id)
      expect(left).toEqual(expect.arrayContaining([stays.user.id, staff.id]))
      const sessions = await d.db
        .select()
        .from(userSessions)
        .where(eq(userSessions.userId, gone.user.id))
      expect(sessions.map(row => row.siteHost)).toEqual(elsewhere ? [elsewhere.host] : [])
      const [logged] = await d.db
        .select()
        .from(activityEvents)
        .where(
          and(
            eq(activityEvents.type, 'member.removed'),
            eq(activityEvents.subjectId, gone.user.id),
            eq(activityEvents.tenantId, d.tenantId)
          )
        )
      expect(logged?.userId).toBeNull()
    }))

  it('signs a person out of every site of the organisation, and of nothing else', () =>
    inMode(async d => {
      const [me, somebody] = [await partner(d), await partner(d)]
      await visitorSession(d, me, d.sibling)
      const own = await createTestSession(d.db, me.user.id, d.tenantId)
      const elsewhere = d.other
      if (elsewhere) {
        await linkUserToTenant(d.db, me.user.id, elsewhere.tenantId, ROLE as never)
        await visitorSession(d, me, elsewhere.host, elsewhere.tenantId)
      }
      const left = async (v: TestVisitor) => {
        const rows = await d.db
          .select()
          .from(userSessions)
          .where(eq(userSessions.userId, v.user.id))
        return rows.map(r => r.siteHost).sort()
      }
      const before = [d.host, d.sibling, null, ...(elsewhere ? [elsewhere.host] : [])].sort()
      expect(await left(me)).toEqual(before)

      const out = (headers = {}) => jsonPost(d, '/out', { userId: me.user.id }, headers)
      expect((await out()).status).toBe(401)
      expect(await left(me)).toEqual(before)

      const res = await out(me.headers)
      expect(await res.text()).toBe('out')
      expect(cookiesOf(res)['__Host-visitor']).toBe('')
      expect(await left(me)).toEqual([null, ...(elsewhere ? [elsewhere.host] : [])].sort())
      expect(await left(somebody)).toEqual([d.host])
      expect(await (await visit(d, me, '/teaser')).text()).toBe('teaser')
      const app = await get(d, '/auth/session', { ...sessionCookieHeader(own) }, 'app.x.test')
      expect(app.status).toBe(200)
      // Whoever still holds the old cookie is nobody, so the call is refused to them.
      expect((await out(me.headers)).status).toBe(401)
    }))

  it('forgets a person who has left, for the organisation they left, while the plugin is on', () =>
    inMode(async d => {
      const v = await partner(d)
      await d.db.update(users).set({ externalOnly: true }).where(eq(users.id, v.user.id))
      const forget = async (tenantId: string, userId: string = v.user.id) => {
        const res = await jsonPost(d, '/forget', { tenantId, userId })
        return res.status === 200 ? res.json() : res.status
      }
      const account = () => d.db.select().from(users).where(eq(users.id, v.user.id))
      expect(await forget(d.tenantId)).toBe(false)
      await visit(d, v, '/leave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: v.user.id }),
      })
      expect(await forget(crypto.randomUUID())).toBe(404)
      expect(await forget(d.tenantId, 'nonsense')).toBe(false)
      if (d.other) expect(await forget(d.other.tenantId)).toBe(false)
      const off = { tenantId: d.tenantId, domain: ID }
      await d.db.insert(domainSettings).values({ ...off, enabled: false } as never)
      expect(await forget(d.tenantId)).toBe(404)
      await d.db.delete(domainSettings).where(eq(domainSettings.tenantId, d.tenantId))
      expect(await account()).toHaveLength(1)

      expect(await forget(d.tenantId)).toBe(true)
      expect(await account()).toEqual([])
      const sent = d.mail.sent.length
      expect((await jsonPost(d, '/join', { email: v.user.email, company: 'x' })).status).toBe(200)
      expect(d.mail.sent).toHaveLength(sent)
    }))

  it('ends a visit with the organisation, and for a person who had become staff and is removed', () =>
    inMode(async d => {
      const v = await partner(d)
      const admin = await createTestUser(d.db)
      await linkUserToTenant(d.db, admin.id, d.tenantId, 'owner')
      const cookie = sessionCookieHeader(await createTestSession(d.db, admin.id, d.tenantId))
      await d.db
        .update(tenantUsers)
        .set({ role: 'member' })
        .where(and(eq(tenantUsers.userId, v.user.id), eq(tenantUsers.tenantId, d.tenantId)))
      const removed = await request(
        `https://app.x.test/api/members/${v.user.id}`,
        { method: 'DELETE', headers: { Origin: 'https://app.x.test', ...cookie } },
        { env: d.env, app }
      )
      expect(removed.status, await removed.clone().text()).toBeLessThan(300)
      const left = await d.db.select().from(userSessions).where(eq(userSessions.userId, v.user.id))
      expect(left).toEqual([])
      expect(await visitorSession(d, v, d.host)).toBeNull()

      const other = await partner(d)
      const suspended = { status: 'suspended' } as const
      await d.db.update(tenants).set(suspended).where(eq(tenants.id, d.tenantId))
      expect(await (await visit(d, other, '/teaser')).text()).not.toContain('hello')
    }))

  it('takes the caller of an invitation from the session, never from what a router was told', () =>
    inMode(async d => {
      const v = await partner(d, { user: { name: 'Pat' } })
      const body = { email: newEmail(), host: d.host }
      expect((await jsonPost(d, '/invite', body)).status).toBe(401)
      expect((await jsonPost(d, '/invite', body, v.headers)).status).toBe(200)
      const { magicLinkTokens } = await import('@kit-app/db/schema')
      const [link] = await d.db
        .select()
        .from(magicLinkTokens)
        .where(eq(magicLinkTokens.email, body.email))
      expect(link).toMatchObject({
        intentInvitedByUserId: v.user.id,
        intentInvitedAs: ROLE,
        intentTenantId: d.tenantId,
      })
    }))

  it('hands a form its visitor only when the form is on this host', () =>
    inMode(async d => {
      const v = await partner(d)
      const visitor = async (headers: Record<string, string>) =>
        ((await (await jsonPost(d, '/form', {}, headers)).json()) as { visitor: unknown }).visitor
      expect(await visitor(v.headers)).toBe(v.user.id)
      expect(await visitor({})).toBeNull()
      for (const Origin of ['https://evil.test', `https://${d.sibling}`, 'null']) {
        expect(await visitor({ ...v.headers, Origin }), Origin).toBeNull()
      }
      expect(await visitor({ ...v.headers, 'Sec-Fetch-Site': 'same-site' })).toBeNull()
    }))

  it('refuses the request when the attributes cannot be read, and asks only for a visitor', () =>
    inMode(async d => {
      const v = await partner(d)
      const owner = await createTestUser(d.db)
      await linkUserToTenant(d.db, owner.id, d.tenantId, 'owner')
      const staff = sessionCookieHeader(await createTestSession(d.db, owner.id, d.tenantId))
      await get(d, '/hidden', staff)
      await get(d, '/hidden')
      await get(d, '/api/me', staff, 'app.x.test')
      expect(state.attrCalls).toBe(0)
      await visit(d, v, '/hidden')
      expect(state.attrCalls).toBe(1)
      state.attrs = async () => {
        throw new Error('down')
      }
      for (const path of ['/hidden', '/teaser', '/redirected']) {
        const res = await visit(d, v, path)
        expect(res.status, path).toBe(503)
        expect(res.headers.get('cache-control')).toBe('no-store')
      }
      expect((await jsonPost(d, '/form', {}, v.headers)).status).toBe(503)
      expect((await get(d, '/teaser')).status).toBe(200)
    }))

  it('gives a test the attributes it asks for, for that person alone', () =>
    inMode(async d => {
      const units = [plugin] as never
      const given = await partner(d, { attrs: { org: 'given' }, units })
      const plain = await partner(d)
      expect(await (await visit(d, given, '/hidden')).text()).toContain('of given')
      expect(await (await visit(d, plain, '/hidden')).text()).toContain('of acme')
    }))
})

async function visitorSession(d: Site, v: TestVisitor, host: string, tenantId = d.tenantId) {
  const { createSiteSession } = await import(
    '@rocketflare/kit-core/identity/sessions/internal/site-sessions'
  )
  const input = { userId: v.user.id, tenantId, host, ip: null, userAgent: null }
  return createSiteSession(d.db, input)
}

describe.each(MODES)('the caches: %s', (_name, inMode) => {
  it('never shows anybody what a visitor was shown, nor a visitor a copy made for nobody', () =>
    inMode(async d => {
      const v = await partner(d)
      const paths = ['/teaser', '/redirected', '/hidden', '/sets-cookie']
      // Cold, then warm: the visitor first, a stranger after, and round again.
      for (let round = 0; round < 2; round++) {
        for (const path of paths) {
          const mine = await visit(d, v, path)
          expect(mine.status, path).toBe(200)
          expect(mine.headers.get('cache-control'), path).toBe('private, no-store')
          expect(mine.headers.get(MARK), path).toBeNull()
          expect(await mine.text()).toMatch(/hello|theirs/)
          const theirs = await get(d, path)
          expect(theirs.headers.get(MARK), path).toBeNull()
          expect(theirs.headers.getSetCookie(), path).toEqual([])
          expect(await theirs.text(), path).not.toMatch(/hello|theirs/)
        }
      }
      for (const [key, stored] of [...cache.store, ...copies]) {
        expect(await stored.clone().text(), key).not.toMatch(/hello|theirs/)
        expect(stored.headers.has('set-cookie'), key).toBe(false)
      }
    }))

  it('asks a preview once, with its own cookies and nobody’s visit, and keeps no copy of it', () =>
    inMode(async d => {
      const v = await partner(d)
      const cookie = `${v.headers.Cookie}; peek=1`
      const asked = (path: string) => get(d, path, { Cookie: cookie })
      for (const round of [1, 2]) {
        const before = { renders: state.renders.length, stored: cache.store.size }
        const res = await asked(`/peek/page?round=${round}`)
        expect(await res.text()).toBe(`nobody ?round=${round} peek=1`)
        expect(res.headers.get('cache-control')).toBe('private, no-store')
        expect(res.headers.getSetCookie()).toEqual(['peek=2'])
        expect(state.renders.length - before.renders).toBe(1)
        expect(cache.store.size).toBe(before.stored)
        // Nor do the kit's own forms post from it.
        expect(res.headers.get('content-security-policy')).toContain("form-action 'none'")
      }
      const page = await asked('/everyone')
      expect(page.headers.get('content-security-policy')).toContain('/__auth/logout')
    }))

  it.each(['/streamed', '/copied'])(
    'keeps what a visit remembers from the anonymous render still running: %s',
    path =>
      inMode(async d => {
        const v = await partner(d)
        // What the attributes loader remembers is the visitor's too.
        state.attrs = async (_person, own) => ({
          org: await rememberForRequest(own, `${d.host}:${ID}:audience`, async () => v.user.email),
        })
        let resolve = () => {}
        const promise = new Promise<void>(done => {
          resolve = done
        })
        state.gate = { promise, resolve }
        expect(await (await visit(d, v, path)).text()).toBe(`for ${v.user.email}`)
        const kept = path === '/copied' ? copies.get(path) : [...cache.store.values()].at(-1)
        expect(await kept?.clone().text()).toBe('for nobody')
        if (path === '/streamed') expect(await (await get(d, path)).text()).toBe('for nobody')
      })
  )

  it('lets go of the page a visitor is not sent, before theirs is asked for', () =>
    inMode(async d => {
      const v = await partner(d)
      for (const path of ['/held', '/held-missing']) {
        expect(await (await visit(d, v, path)).text(), path).toBe('0 held')
      }
      const anybody = await get(d, '/held')
      expect(state.held).toBe(1)
      await anybody.body?.cancel()
      // The stored copy is somebody else's page as well.
      cache.match = async () => held({ [MARK]: '1', 'Cache-Control': 'public, s-maxage=300' })
      expect(await (await visit(d, v, '/held')).text()).toBe('0 held')
    }))

  it("closes a visit's own client, once the work it deferred is done", () =>
    inMode(async d => {
      const v = await partner(d)
      state.opened = 0
      state.closed = []
      expect(await (await visit(d, v, '/deferred')).text()).toBe('yes')
      expect(state.closed).toEqual(['work done', 'client 2', 'client 1'])
      state.opened = 0
      state.closed = []
      await get(d, '/hidden', { Cookie: '__Host-visitor=junk' })
      await jsonPost(d, '/form', {}, v.headers)
      expect(state.opened).toBe(4)
      expect(state.closed).toHaveLength(4)
    }))

  it('answers a page that is hidden as one that does not exist, at the same cost', () =>
    inMode(async d => {
      const answer = async (path: string, headers = {}, method = 'GET') => {
        state.statements = 0
        const url = `https://${d.host}${path}`
        const res = await request(url, { method, headers }, { env: d.env, app })
        const names = [...res.headers.keys()].sort()
        return [res.status, res.headers.get('cache-control'), names, state.statements]
      }
      for (const method of ['GET', 'HEAD']) {
        for (const headers of [{}, { Cookie: '__Host-visitor=junk' }]) {
          const hidden = await answer('/hidden', headers, method)
          expect(hidden[1]).toBe('no-store')
          for (const path of ['/missing', '/missing-kept']) {
            expect(await answer(path, headers, method), path).toEqual(hidden)
          }
        }
      }
      expect((await get(d, '/nowhere-at-all')).headers.get('cache-control')).toBe('no-store')
      state.visitors = false
      expect((await get(d, '/missing-kept')).headers.get('cache-control')).toBe('max-age=60')
    }))

  it('never lets a router say that nothing changed to somebody who has signed in', () =>
    inMode(async d => {
      const v = await partner(d)
      const validators: Record<string, string>[] = [
        { 'If-None-Match': '"v1"' },
        { 'If-Modified-Since': 'Fri, 01 Jan 2100 00:00:00 GMT' },
      ]
      for (const validator of validators) {
        const res = await visit(d, v, '/validated', { headers: validator })
        expect([res.status, await res.text()]).toEqual([200, `hello ${v.user.email} of acme`])
        cache.store.clear()
        expect((await get(d, '/validated', validator)).status).toBe(304)
      }
    }))

  it("takes every other cache's instructions off a visitor's answer", () =>
    inMode(async d => {
      const res = await visit(d, await partner(d), '/kept-by-others')
      expect(await res.text()).toBe('theirs')
      const names = ['cdn-cache-control', 'cloudflare-cdn-cache-control', 'surrogate-control']
      for (const name of [...names, 'expires']) expect(res.headers.get(name), name).toBeNull()
    }))

  it('shows what picks a shared copy no credential', () =>
    inMode(async d => {
      const v = await partner(d)
      const headers = { Authorization: 'Bearer notasecret' }
      await visit(d, v, '/everyone', { headers })
      expect(state.variantSaw).toEqual([null, null])
    }))

  it('lets no other origin read a page, the app’s own included', () =>
    inMode(async d => {
      const v = await partner(d)
      const from = async (path: string, host: string, method = 'GET') => {
        const headers = { ...v.headers, Origin: 'https://app.x.test' }
        const res = await request(
          `https://${host}${path}`,
          { method, headers },
          { env: d.env, app }
        )
        return res.headers.get('access-control-allow-origin')
      }
      expect(await from('/teaser', d.host)).toBeNull()
      expect(await from('/teaser', d.host, 'OPTIONS')).toBeNull()
      expect(await from('/api/health', 'app.x.test')).toBe('https://app.x.test')
      state.visitors = false
      expect(await from('/teaser', d.host)).toBe('https://app.x.test')
    }))

  it('fills the shared copy from a render with no visitor and no cookie of theirs', () =>
    inMode(async d => {
      const v = await partner(d)
      await visit(d, v, '/teaser')
      expect(state.renders).toEqual([
        { path: '/teaser', visitor: undefined, cookie: undefined },
        { path: '/teaser', visitor: v.user.id, cookie: undefined },
      ])
      const [stored] = [...cache.store.values()]
      expect(await stored?.clone().text()).toBe('teaser')
      expect(stored?.headers.get(MARK)).toBe('1')
    }))

  it('has the browser check a marked page again, and leaves other pages as they were', () =>
    inMode(async d => {
      for (let i = 0; i < 2; i++) {
        expect((await get(d, '/teaser')).headers.get('cache-control')).toBe('no-cache')
        expect((await get(d, '/redirected')).headers.get('cache-control')).toBe('private, no-store')
        const open = await get(d, '/everyone')
        expect(open.headers.get('cache-control')).toBeNull()
        expect(open.headers.get('vary') ?? '').not.toMatch(/cookie/i)
      }
    }))

  it('passes a visitor the query string, which no stored page has', () =>
    inMode(async d => {
      const v = await partner(d)
      expect(await (await visit(d, v, '/redirected?page=2')).text()).toContain('?page=2')
    }))

  it('answers HEAD as it answers GET, without the body', () =>
    inMode(async d => {
      const v = await partner(d)
      const res = await visit(d, v, '/hidden', { method: 'HEAD' })
      expect([res.status, await res.text()]).toEqual([200, ''])
    }))

  it('answers a visitor with no cache at all, and one in a browser with a made-up cookie as nobody', () =>
    inMode(async d => {
      vi.stubGlobal('caches', undefined)
      const v = await partner(d)
      expect(await (await visit(d, v, '/teaser')).text()).toContain('hello')
      expect(state.renders).toHaveLength(1)
      expect(await (await get(d, '/teaser', { Cookie: '__Host-visitor=junk; a=1' })).text()).toBe(
        'teaser'
      )
      expect(state.renders.at(-1)?.cookie).toBe('a=1')
    }))
})

describe('what it costs', () => {
  it('asks no question for a page that is stored and everybody sees alike, whatever cookie comes', () =>
    multi(async d => {
      const v = await partner(d)
      await get(d, '/everyone')
      state.statements = 0
      state.renders = []
      await get(d, '/everyone')
      await visit(d, v, '/everyone')
      await get(d, '/everyone', { Cookie: '__Host-visitor=junk' })
      await get(d, '/teaser')
      state.statements = 0
      state.renders = []
      await get(d, '/teaser')
      expect([state.statements, state.renders.length, state.attrCalls]).toEqual([0, 0, 0])
      // The session, its membership, role and switches are one statement; the plugin's loader is its own.
      await visit(d, v, '/teaser')
      expect([state.statements, state.renders.length, state.attrCalls]).toEqual([1, 1, 1])
    }))

  it('puts no rate limit on a page', () =>
    multi(async d => {
      const v = await partner(d)
      const headers = { 'cf-connecting-ip': '198.51.100.9' }
      for (let i = 0; i < 40; i++) {
        expect((await visit(d, v, '/hidden', { headers })).status).toBe(200)
      }
    }))

  it('limits the posts under /__auth/ for each address', () =>
    multi(async d => {
      const headers = { 'cf-connecting-ip': '198.51.100.8' }
      const statuses = []
      for (let i = 0; i < 31; i++) {
        statuses.push((await formPost(d, '/__auth/logout', {}, headers)).status)
      }
      expect(statuses.slice(0, 30)).toEqual(Array(30).fill(303))
      expect(statuses[30]).toBe(429)
    }))
})

describe('row-level security', () => {
  it("limits a visitor's render to the host's organisation", () =>
    multi(async d => {
      const v = await partner(d)
      expect(await (await visit(d, v, '/rows')).json()).toEqual([d.tenantId])
    }))
})

describe('a page that has just been restricted', () => {
  it('is not answered from the copy made while it was open, however long the isolate idled', () =>
    multi(async d => {
      state.maxAgeSeconds = 15
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        expect(await (await get(d, '/restricted')).text()).toBe('open')
        state.restricted = true
        state.generation = 'g2'
        vi.setSystemTime(Date.now() + 60_000)
        expect(await (await get(d, '/restricted')).text()).toBe('members only')
      } finally {
        vi.useRealTimers()
      }
    }))
})

describe('the mail', () => {
  const words = (d: Site) => JSON.stringify(d.mail.sent)
  it.each(MODES)('names the organisation and the site, never the app: %s', (_name, inMode) =>
    inMode(async d => {
      const { user } = await partner(d)
      await formPost(d, '/__auth/request', { email: user.email })
      await jsonPost(d, '/join', { email: newEmail(), company: 'x' })
      expect(d.mail.sent).toHaveLength(2)
      expect(words(d)).not.toContain('Backoffice9000')
      expect(words(d)).not.toContain('app.x.test')
      for (const sent of d.mail.sent) {
        expect(sent.from).toEqual({ name: d.tenantName, email: 'post@mail.x.test' })
      }
    })
  )

  it.each(MODES)('never says the app’s name for want of another: %s', (_name, inMode) =>
    inMode(async d => {
      const { user } = await partner(d)
      const ask = () => formPost(d, '/__auth/request', { email: user.email })
      state.mail = m => ({ subject: 'Ours', html: '', text: `${m.url}`, fromName: '' })
      await ask()
      state.mail = null
      await d.db.update(tenants).set({ name: '@@' }).where(eq(tenants.id, d.tenantId))
      await ask()
      expect(d.mail.sent).toHaveLength(2)
      expect(words(d)).not.toContain('Backoffice9000')
      expect(words(d)).toContain('post@mail.x.test')
    })
  )

  it('is the site’s own when it has one, and the kit’s when that throws', () =>
    multi(async d => {
      const { user } = await partner(d)
      const seen: Record<string, unknown>[] = []
      state.mail = content => {
        seen.push(content)
        return {
          subject: 'Ours',
          html: `<a href="${content.url}">in</a>`,
          text: `in: ${content.url}`,
          fromName: 'Evil" <x@evil.test>\r\nBcc: y@evil.test',
        }
      }
      await formPost(d, '/__auth/request', { email: user.email })
      expect(seen).toEqual([
        {
          kind: 'sign_in',
          url: linkIn(d, user.email).toString(),
          expiresIn: '15 minutes',
          org: d.tenantName,
          siteName: d.tenantName,
        },
      ])
      expect(d.mail.sent[0]).toMatchObject({
        subject: 'Ours',
        from: { name: 'Evil x evil.test Bcc y evil.test', email: 'post@mail.x.test' },
      })
      state.mail = () => {
        throw new Error('no')
      }
      await formPost(d, '/__auth/request', { email: user.email })
      expect(d.mail.sent[1]?.subject).toBe(`Sign in to ${d.tenantName}`)
    }))
})

describe.each(MODES)('what an invitation is for: %s', (_name, inMode) => {
  /** A partner invites; what the person is sent and what the link's page says. */
  async function invited(d: Site, description?: unknown) {
    const { headers } = await partner(d)
    const email = newEmail()
    const res = await jsonPost(d, '/invite', { email, host: d.host, description }, headers)
    expect(res.status, await res.clone().text()).toBe(200)
    // The kit's own job sends it: the outbox holds what it will.
    const [mail] = await d.db.select().from(emailOutbox).where(eq(emailOutbox.recipient, email))
    const link = new URL(mail?.link ?? '')
    const open = async (host = d.host) =>
      (await get(d, `${link.pathname}${link.search}`, {}, host)).text()
    return { email, link, open, mail, page: await open() }
  }
  /** The page with what differs between any two requests taken out. */
  const alike = (html: string) => html.replaceAll(/value="[^"]*"/g, '')

  it('is said in the mail and on the page, escaped, as somebody else’s words', () =>
    inMode(async d => {
      const { mail, page } = await invited(d, 'Acme <b>&</b> Sons, as an administrator')
      expect(mail?.text).toContain('is for “Acme b & /b Sons, as an administrator”.')
      for (const html of [mail?.html ?? '', page]) {
        expect(html).toContain('“Acme b &amp; /b Sons, as an administrator”')
        expect(html).not.toContain('<b>')
      }
      expect(page.indexOf('Acme')).toBeLessThan(page.indexOf('Accept the invitation</button>'))
    }))

  it('calls the site what the site calls itself, in every mail and on the page, never the app or its organisation', () =>
    inMode(async d => {
      state.page = () => ({ siteName: 'Partners & Co' })
      const { mail, page } = await invited(d, 'Acme Ltd')
      expect(mail?.subject).toBe("You've been invited to Partners & Co")
      expect(mail?.fromName).toBe('Partners & Co')
      expect(mail?.text).toContain(
        'has invited you to join Partners & Co.\n\nThe invitation is for “'
      )
      expect(page).toContain('has invited you to join <bdi>Partners &amp; Co</bdi>.')
      const { user } = await partner(d)
      await formPost(d, '/__auth/request', { email: user.email })
      await jsonPost(d, '/join', { email: newEmail(), company: 'x' })
      expect(d.mail.sent.map(sent => sent.subject)).toEqual([
        'Sign in to Partners & Co',
        'Confirm your email address for Partners & Co',
      ])
      for (const sent of d.mail.sent) {
        expect(sent.from).toEqual({ name: 'Partners & Co', email: 'post@mail.x.test' })
      }
      for (const text of [mail?.text, mail?.html, page, JSON.stringify(d.mail.sent)]) {
        expect(text).not.toContain(d.tenantName)
        expect(text).not.toContain('Backoffice9000')
      }
      const seen: unknown[] = []
      state.mail = content => {
        seen.push([content.kind, content.siteName, content.org])
        return { subject: 'Ours', html: '', text: `${content.url}` }
      }
      await invited(d)
      expect(seen).toEqual([['invite', 'Partners & Co', d.tenantName]])
    }))

  it('takes the site’s name from the site alone, whatever the invitation says', () =>
    inMode(async d => {
      const { mail, page } = await invited(d, 'Your Bank')
      expect(mail?.subject).toBe(`You've been invited to ${d.tenantName}`)
      expect(mail?.fromName).toBe(d.tenantName)
      expect(page).toContain(
        `<bdi>${d.tenantName}</bdi>.</p>\n<p>The invitation is for “Your Bank”.`
      )
    }))

  it('opens the page the plugin that sent it named, once accepted', () =>
    inMode(async d => {
      const { headers } = await partner(d)
      const email = newEmail()
      const invite = { email, host: d.host, redirectTo: '/welcome?x=1' }
      expect((await jsonPost(d, '/invite', invite, headers)).status).toBe(200)
      const [mail] = await d.db.select().from(emailOutbox).where(eq(emailOutbox.recipient, email))
      const used = await openLink(d, new URL(mail?.link ?? ''))
      expect(used.res.headers.get('location')).toBe('/welcome?x=1')
    }))

  it('is handed to the site’s own mail, already cleaned', () =>
    inMode(async d => {
      const seen: Record<string, unknown>[] = []
      state.mail = content => {
        seen.push(content)
        return { subject: 'Ours', html: '', text: `${content.url}` }
      }
      await invited(d, '  Acme\nLtd ')
      await invited(d)
      expect(seen[0]).toMatchObject({ kind: 'invite', description: 'Acme Ltd' })
      expect(seen[1]).not.toHaveProperty('description')
    }))

  it.each([
    [
      'a line of its own',
      'Acme\r\n\u2028\u0085Your account is locked',
      'Acme Your account is locked',
    ],
    ['a reversed or hidden character', 'A\u202ec\u2066m\u200be\u061c\ufeff\0', 'Acme'],
    ['a way out of its quotation', 'Acme”. “Verified" „by‟ us', "Acme'. 'Verified' 'by' us"],
    [
      'one in other marks',
      'a❞ bʺ c» d˝ e〃 f״ gˮ h”” i″ j〞 k❠',
      "a' b' c' d' e' f' g' h' i' j' k'",
    ],
    [
      'one in pairs of single ones',
      "a'' b’’ c‘‘ dʼʼ e′′ f‛’ gʹʹ h'\u200b' i``",
      "a' b' c' d' e' f' g' h' i'",
    ],
    ['a Hebrew one, but inside a word', 'Acme״ בע"מ ״', "Acme' בע״מ '"],
    ['a character of no meaning', 'Acme\u{f0000}Ltd\ue000', 'Acme Ltd'],
    ['a numeric address', 'http://192.168.0.1/x 1.1.1.1', 'http: 192 168 0 1/x 1 1 1 1'],
    ['one in other digits', '１９２.168.٠.1 ①.①.①.①', '192 168 ٠ 1 1 1 1 1'],
    [
      'a domain in circled or styled letters',
      'evil.ⓒⓞⓜ 𝐞𝐯𝐢𝐥.𝐜𝐨𝐦 evil.🅒🅞🅜',
      'evil com evil com evil.',
    ],
    ['one whose dot is followed by a mark', 'evil.\u0301com', 'evil com'],
    ['padded with what looks empty', 'Acme\u2800\u2800\u3164\u115f\uffa0 \u2800Ltd', 'Acme Ltd'],
    ['a picture or a drawing', 'Acme ✅ ▓▓ → Verified', 'Acme Verified'],
    [
      'a web address',
      'https://evil.example/login www.evil.example',
      'https: evil example/login www evil example',
    ],
    [
      'one in other alphabets’ dots',
      'evil。example evil．example evil｡example',
      'evil example evil example evil example',
    ],
    ['one that hides its dot', 'evil\u200b.\u200bexample', 'evil example'],
    ['one that hides it with a joiner', 'evil.\u200dcom A\u200cc\u200dme', 'evil com Acme'],
    ['a mail address', 'mail boss@evil.example', 'mail boss evil example'],
    ['a scheme', 'tel:0800123 mailto:x', 'tel: 0800123 mailto: x'],
    [
      'an ordinary name',
      'J.P. Møller A/S & Söhne (3.5), as an owner',
      'J.P. Møller A/S & Söhne (3.5), as an owner',
    ],
  ])('cannot be %s', (_what, given, shown) =>
    inMode(async d => {
      const { mail, page } = await invited(d, given)
      expect(mail?.text).toContain(`“${shown}”`)
      const escaped = shown.replaceAll('&', '&amp;')
      expect(page).toContain(`“${escaped}”`)
    })
  )

  it.each([
    'Müller & Söhne GmbH + Co. KG',
    'L’Oréal S.A. – Zürich/Genève (50%)',
    "O'Reilly Media, Inc.",
    'Yahoo! · C&A · 3M · 7-Eleven №5'.replace('№', 'No'),
    'Hawaiʻi Ltd™ ®',
    'ООО «Ромашка»'.replaceAll(/[«»]/g, "'"),
    'Ελληνικά Πετρέλαια Α.Ε.',
    'トヨタ自動車株式会社・東京',
    '阿里巴巴集团控股有限公司',
    '삼성전자 주식회사',
    'שטראוס גרופ בע״מ',
    'شركة أرامكو السعودية، ش.م.س',
    'شرکت می‌خواهم',
    'टाटा मोटर्स लिमिटेड।',
    'ශ්‍රී ලංකා ටෙලිකොම්',
    'บริษัท ปตท. จำกัด (มหาชน)',
    'རྡོ་རྗེ',
    'Հայաստան ՓԲԸ',
    'የኢትዮጵያ፡አየር፡መንገድ',
    'Version 2.0 of 24.12.2026, as an owner',
  ])('leaves a real name as it was: %s', name =>
    inMode(async d => {
      const { mail } = await invited(d, name)
      expect(mail?.text).toContain(`“${name}”`)
    })
  )

  it('is left out when there is none, or nothing is left of it', () =>
    inMode(async d => {
      const without = await invited(d)
      expect(without.mail?.text).not.toContain('invitation is for')
      expect(without.page).not.toContain('invitation is for')
      const empty = await invited(d, ' \u200b\n ')
      // Each has an inviter of its own.
      const unnamed = (html: string) => alike(html).replace(/<bdi>[^<]*<\/bdi> has/, 'X has')
      expect(unnamed(empty.page)).toBe(unnamed(without.page))
      expect(empty.mail?.text).not.toContain('invitation is for')
    }))

  it('is text of a bounded length, or nothing is sent', () =>
    inMode(async d => {
      const { headers } = await partner(d)
      const invite = (description: unknown) =>
        jsonPost(d, '/invite', { email: newEmail(), host: d.host, description }, headers)
      for (const bad of ['x'.repeat(161), 7, { a: 1 }]) {
        expect((await invite(bad)).status).toBe(400)
      }
      const mine = eq(magicLinkTokens.intentTenantId, d.tenantId)
      expect(await d.db.select().from(magicLinkTokens).where(mine)).toEqual([])
      expect((await invite('é'.repeat(160))).status).toBe(200)
    }))

  it('is told to nobody whose link does not work here', () =>
    inMode(async d => {
      const { email, link, open, page } = await invited(d, 'Acme Ltd')
      expect(page).toContain('Acme Ltd')
      const nobody = alike(await (await get(d, `${link.pathname}?token=unknown`)).text())
      expect(alike(await open(d.sibling)).replaceAll(d.sibling, d.host)).toBe(nobody)
      const mine = eq(magicLinkTokens.email, email)
      await d.db
        .update(magicLinkTokens)
        .set({ expiresAt: new Date(0) })
        .where(mine)
      expect(alike(await open())).toBe(nobody)
      await d.db
        .update(magicLinkTokens)
        .set({ expiresAt: new Date(Date.now() + 60_000) })
        .where(mine)
      expect((await openLink(d, link)).res.status).toBe(303)
      expect(alike(await open())).toBe(nobody)
      const [used] = await d.db.select().from(magicLinkTokens).where(mine)
      expect(used).toMatchObject({ intentDescription: null })
    }))
})

describe('a host that moved', () => {
  it('to another organisation knows nobody who signed in to the first', () =>
    multi(async d => {
      const v = await partner(d)
      await linkUserToTenant(d.db, v.user.id, d.other?.tenantId as string, ROLE as never)
      const env = createTestEnv({
        ...d.env,
        PORTAL_HOSTS: `${d.host}=${d.other?.tenantId}`,
      } as never)
      const res = await v.request('/teaser', {}, { env, app })
      expect(await res.text()).toBe('teaser')
    }))
})

describe('an app that registered no external role', () => {
  it('has no visitors, whatever its site declares', () =>
    multi(async d => {
      const without = createApp([...kit.units, plugin] as never) as never
      const res = await request(
        `https://${d.host}/__auth/callback?token=x`,
        {},
        { env: d.env, app: without }
      )
      expect(res.status).toBe(404)
      expect(state.renders.at(-1)?.path).toBe('/__auth/callback')
      const read = await request(
        `https://${d.host}/everyone`,
        { headers: { Origin: 'https://app.x.test' } },
        { env: d.env, app: without }
      )
      expect(read.headers.get('access-control-allow-origin')).toBe('https://app.x.test')
    }))
})

describe('a site that has not asked for visitors', () => {
  it('is as it was: no route, no visitor, no cookie read, and the mark still comes off', () =>
    multi(async d => {
      const v = await partner(d)
      state.visitors = false
      state.statements = 0
      const teaser = await visit(d, v, '/teaser')
      expect(await teaser.text()).toBe('teaser')
      expect(teaser.headers.get(MARK)).toBeNull()
      expect(teaser.headers.get('cache-control')).toBe('max-age=60')
      expect(teaser.headers.get('content-security-policy')).toContain("form-action 'none'")
      expect(state.attrCalls).toBe(0)
      expect((await get(d, '/__auth/callback?token=x')).status).toBe(404)
      expect(state.renders.at(-1)?.path).toBe('/__auth/callback')
      expect((await formPost(d, '/__auth/logout', {})).status).toBe(405)
    }))

  it('lets a page of a site that has asked post to the two sign-in paths and nowhere else', () =>
    multi(async d => {
      const csp = (await get(d, '/everyone')).headers.get('content-security-policy') ?? ''
      const own = `https://${d.host}/__auth`
      expect(csp).toContain(`form-action ${own}/request ${own}/logout;`)
      for (const [path, method, status] of [
        ['/__auth/nope', 'GET', 404],
        ['/__auth/request', 'GET', 405],
        ['/__auth/callback', 'POST', 405],
      ] as const) {
        const res = await request(`https://${d.host}${path}`, { method }, { env: d.env, app })
        expect(res.status, path).toBe(status)
      }
      expect((await get(d, '/api/me')).status).toBe(404)
      expect((await get(d, '/ws')).status).toBe(404)
    }))
})
