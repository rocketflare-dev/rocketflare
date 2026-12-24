/**
 * Whole public websites served from this Worker on hostnames of their own
 * (`ServerPlugin.publicSites`). On a host a plugin claims, its router answers everything, so
 * `/api/*`, `/auth/*` and `/ws` do not exist there. Elsewhere this is a pass-through, and with no
 * plugin declaring `publicSites` the middleware is a bare `next()`.
 *
 * Why a nested Hono app per plugin rather than `app.route()`: routes cannot be gated on the host.
 * The plugin's router runs as its own dispatch, with the outer context's variables (`db`, `config`,
 * `logger`…) copied across, so a handler reads them exactly as it does on a mount.
 *
 * The router may be a loader (`http/lazy-router.ts`): the dispatcher around it is built on the
 * first request the cache does not answer (once per isolate, retried after a failed load), so a
 * site served from the cache never loads its rendering code.
 *
 * The cached body is what the router returned, before any outer middleware adds headers, so
 * `securityHeaders` applies `publicSiteCsp` to hits and misses alike.
 *
 * Hits never touch Postgres: `databaseMiddleware` opens a handle per request but neither driver
 * connects until the first query, and `cache.generation` must not run one.
 *
 * The cache key is `host / deployment / generation / path`: the deployment (`DEPLOYMENT_ID`,
 * which the deploy scripts set uniquely) means new rendering code is never hidden behind a page an older deploy stored, and the
 * generation is the plugin's publish counter, joined with the unit's kill-switch value
 * (`org/internal/public-site-switch.ts`) so switching the unit off for an organisation stops its
 * stored pages being served. A declaration may let an isolate reuse its last
 * generation for a few seconds (`generationMaxAgeSeconds`), which takes the counter's read off
 * the hot path.
 *
 * Each host has a binding (`http/internal/public-site-hosts.ts`), taken from the deployment's config:
 * whose organisation it is. A host bound by tenant id answers 404 before the router runs once that
 * tenant is gone or not active. That is one query, on a miss and on a form, never on a hit: a
 * suspension or a deletion moves the kill-switch value above, so what was stored is not served.
 */
import type { Hono, MiddlewareHandler, ExecutionContext as RequestExecution } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { CoreConfig } from '../../config'
import { asAppConfig } from '../../config/registry'
import { readPublicSiteSwitch } from '../../org/internal/public-site-switch'
import { resolvePublicSiteTenant } from '../../org/internal/public-site-tenant'
import {
  appHostOf,
  PUBLIC_SITE_HOST,
  type PublicSiteBinding,
  publicSiteHosts,
  unnamedPublicSiteBinding,
} from '../internal/public-site-hosts'
import type { MountedRouter } from '../lazy-router'
import { loadOnce } from '../load-once'
import { createRouter } from '../router'
import type { AppContext, AppEnv, AppVariables } from '../types'
import { publicBodyCeiling } from './body-limit'
import { deferOrAwait } from './database'
import { errorHandler, notFoundHandler } from './error-handler'
import { bindPublicSite, publicSiteBindingOf } from './internal/public-site-binding'
import type {
  PublicSiteCsp,
  PublicSiteFormPath,
  PublicSitesDeclaration,
  PublicSiteUnit,
} from './internal/public-types'
import { platformOf } from './platform'
import { PUBLIC_MOUNT_RATE_LIMIT } from './public-mounts'
import { rateLimit } from './rate-limit'
import { publicSiteCsp } from './security-headers'

export { PUBLIC_SITE_HOST }

/** A form's body cap when it declares none: enough for a contact form, not for a file. */
export const DEFAULT_PUBLIC_FORM_BODY_BYTES = 64 * 1024

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * A router's per-page additions to the public CSP (JSON, `PublicSiteCsp` shape): the CSP sources of
 * a page that embeds something, without opening them on every other page of the site. It rides the
 * response into the cache and back out, is applied on hits and misses alike, and the middleware
 * removes it before the browser sees anything. `publicSiteCsp` drops any source that would weaken
 * the policy, as it does for what `csp` declared.
 */
export const PUBLIC_SITE_PAGE_CSP_HEADER = 'x-public-site-page-csp'

/** A stored entry's `Cache-Control` drives the edge; the router's own value rides beside it. */
const ROUTER_CACHE_CONTROL = 'x-public-site-cache-control'

interface Site {
  id: string
  declaration: PublicSitesDeclaration
  /** The plugin's router inside its own dispatch; built on first use when the router is a loader. */
  dispatcher: () => Hono<AppEnv> | Promise<Hono<AppEnv>>
}

interface SiteClaim {
  site: Site
  binding: PublicSiteBinding
}

interface SiteClaims {
  hosts: ReadonlyMap<string, SiteClaim>
  /** A plugin's `hosts` returned null or threw: foreign hosts get a 503. */
  dormant: boolean
}

/** How a nested dispatch finds the outer context: no other argument survives `fetch`. */
const parentContexts = new WeakMap<Request, AppContext>()

function dispatcherFor(
  router: MountedRouter,
  unitId: string
): () => Hono<AppEnv> | Promise<Hono<AppEnv>> {
  if (typeof router === 'function')
    return loadOnce(async () => buildDispatcher(await router(), unitId))
  const dispatcher = buildDispatcher(router, unitId)
  return () => dispatcher
}

function buildDispatcher(router: Hono<AppEnv>, unitId: string): Hono<AppEnv> {
  const dispatcher = createRouter()
  dispatcher.onError(errorHandler)
  dispatcher.notFound(notFoundHandler)
  dispatcher.use('*', async (c, next) => {
    const parent = parentContexts.get(c.req.raw)
    if (parent) {
      for (const [key, value] of Object.entries(parent.var)) {
        c.set(key as keyof AppVariables, value as never)
      }
      const binding = publicSiteBindingOf(parent)
      if (binding) bindPublicSite(c, binding)
    }
    // Whose public site this is, so `publicCtx(c).requireOn(tenantId)` reads its kill switch.
    c.set('unitId', unitId)
    await next()
  })
  dispatcher.route('/', router)
  return dispatcher
}

/** Evaluate every plugin's claim once per config, so a bad one is logged once per isolate. */
function resolveClaims(sites: readonly Site[], c: AppContext, config: CoreConfig): SiteClaims {
  const logger = c.get('logger')
  const appHost = appHostOf(config)
  const hosts = new Map<string, SiteClaim>()
  let dormant = false
  for (const site of sites) {
    const { hostsVar } = site.declaration
    const named = hostsVar === undefined ? null : publicSiteHosts(config, hostsVar)
    if (named && !named.ok) {
      const problems = named.problems.map(problem => problem.message)
      logger.error({ plugin: site.id, problems }, 'public site hosts refused; plugin is dormant')
      dormant = true
      continue
    }
    let claimed: readonly string[] | null
    try {
      claimed = site.declaration.hosts(asAppConfig(config))
    } catch (err) {
      logger.error({ err, plugin: site.id }, 'public site hosts() threw; plugin is dormant')
      claimed = null
    }
    if (claimed === null) {
      dormant = true
      continue
    }
    for (const host of claimed) {
      const owner = hosts.get(host)
      if (!PUBLIC_SITE_HOST.test(host) || host === appHost || (owner && owner.site !== site)) {
        logger.error({ plugin: site.id, host }, 'public site host claim ignored')
        continue
      }
      const binding = named?.bindings.get(host) ?? unnamedPublicSiteBinding(config, host)
      hosts.set(host, { site, binding })
    }
  }
  return { hosts, dormant }
}

function declaredCsp(
  site: Site,
  c: AppContext,
  host: string,
  config: CoreConfig,
  pathname: string
): PublicSiteCsp {
  try {
    return site.declaration.csp?.(host, asAppConfig(config), pathname) ?? {}
  } catch (err) {
    c.get('logger').error({ err, plugin: site.id, host }, 'public site csp() threw')
    return {}
  }
}

async function runRouter(c: AppContext, site: Site, request: Request): Promise<Response> {
  const binding = publicSiteBindingOf(c)
  if (binding?.tenant.by === 'id') {
    const tenant = await resolvePublicSiteTenant(c.get('db'), c.get('config'), binding)
    if (!tenant) return c.text('Not Found', 404, { 'Cache-Control': 'no-store' })
  }
  const dispatcher = await site.dispatcher()
  parentContexts.set(request, c)
  let ctx: RequestExecution | undefined
  try {
    ctx = c.executionCtx
  } catch {
    ctx = undefined
  }
  return dispatcher.fetch(request, c.env, ctx)
}

const CSP_LIST_KEYS = ['scriptSrc', 'frameSrc', 'imgSrc', 'connectSrc', 'formAction'] as const

/** What the router's own header adds, or nothing if it is malformed; a list of strings or absent. */
function pageCsp(c: AppContext, raw: string): PublicSiteCsp {
  try {
    const value = JSON.parse(raw) as Partial<Record<(typeof CSP_LIST_KEYS)[number], unknown>>
    const parsed: PublicSiteCsp = {}
    for (const key of CSP_LIST_KEYS) {
      const list = value[key]
      if (Array.isArray(list) && list.every(item => typeof item === 'string')) parsed[key] = list
    }
    return parsed
  } catch {
    c.get('logger').warn('public site page CSP header could not be read')
    return {}
  }
}

/** Apply a page's own CSP additions and take the private header off the response. */
function applyPageCsp(
  c: AppContext,
  response: Response,
  declared: PublicSiteCsp,
  origin: string
): Response {
  const raw = response.headers.get(PUBLIC_SITE_PAGE_CSP_HEADER)
  if (raw === null) return response
  const page = pageCsp(c, raw)
  const merged: PublicSiteCsp = { ...declared }
  for (const key of CSP_LIST_KEYS) {
    if (page[key]) merged[key] = [...(declared[key] ?? []), ...page[key]]
  }
  c.set('publicSiteCsp', publicSiteCsp(origin, merged))
  const stripped = new Response(response.body, response)
  stripped.headers.delete(PUBLIC_SITE_PAGE_CSP_HEADER)
  return stripped
}

const methodNotAllowed = (c: AppContext, allow: string) =>
  c.text('Method Not Allowed', 405, { Allow: allow })

async function answerForm(
  c: AppContext,
  site: Site,
  host: string,
  form: PublicSiteFormPath
): Promise<Response> {
  const limit = bodyLimit({
    maxSize: Math.min(
      Math.max(0, form.bodyLimitBytes ?? DEFAULT_PUBLIC_FORM_BODY_BYTES),
      publicBodyCeiling(c)
    ),
    onError: tooLarge => tooLarge.text('Payload Too Large', 413),
  })
  let response: Response | undefined
  const { max, windowSeconds } = form.rateLimit ?? PUBLIC_MOUNT_RATE_LIMIT
  await rateLimit({ name: `site-form:${host}:${form.path}`, max, windowSeconds })(c, async () => {
    const refused = await limit(c, async () => {
      response = await runRouter(c, site, c.req.raw)
    })
    if (refused) response = refused
  })
  return response as Response
}

function edgeCache(): Cache | undefined {
  // The DOM lib's `CacheStorage` is the one in scope here and has no `default`; absent under Node.
  return typeof caches === 'undefined'
    ? undefined
    : (caches as unknown as { default: Cache }).default
}

/** A stored page is served to everyone, so the render that fills the cache never sees these. */
const CREDENTIAL_HEADERS = ['authorization', 'cookie', 'proxy-authorization']

function withoutCredentials(headers: Headers): Headers {
  const anonymous = new Headers(headers)
  for (const name of CREDENTIAL_HEADERS) anonymous.delete(name)
  return anonymous
}

/** Does the key separate everything `Vary` names? `Accept-Encoding` is the platform's to handle. */
function varyIsCovered(response: Response, covered: readonly string[]): boolean {
  const vary = response.headers.get('vary')
  if (!vary) return true
  const headers = new Set(covered.map(h => h.toLowerCase()))
  return vary
    .split(',')
    .map(h => h.trim().toLowerCase())
    .every(h => h === '' || h === 'accept-encoding' || headers.has(h))
}

function isStorable(response: Response, coveredVary: readonly string[]): boolean {
  return (
    response.status === 200 &&
    !response.headers.has('set-cookie') &&
    varyIsCovered(response, coveredVary) &&
    !/\b(?:no-store|private)\b/i.test(response.headers.get('cache-control') ?? '')
  )
}

function toCacheEntry(response: Response, ttlSeconds: number): Response {
  const entry = new Response(response.body, response)
  const routerValue = entry.headers.get('cache-control')
  if (routerValue) entry.headers.set(ROUTER_CACHE_CONTROL, routerValue)
  entry.headers.set('cache-control', `public, s-maxage=${ttlSeconds}`)
  return entry
}

/** The response as the router gave it. A new object: a matched entry's headers are immutable. */
function fromCacheEntry(entry: Response, head: boolean): Response {
  const headers = new Headers(entry.headers)
  const routerValue = headers.get(ROUTER_CACHE_CONTROL)
  headers.delete(ROUTER_CACHE_CONTROL)
  if (routerValue) headers.set('cache-control', routerValue)
  else headers.delete('cache-control')
  return new Response(head ? null : entry.body, { status: entry.status, headers })
}

/**
 * A cacheable request reaches the router without its query string, so a redirect it answers cannot
 * have kept one. Put it back, or an old link loses its campaign parameters.
 */
function withOriginalQuery(response: Response, search: string): Response {
  const location = response.headers.get('location')
  if (!search || !location || response.status < 300 || response.status > 399) return response
  if (location.includes('?')) return response
  const redirected = new Response(response.body, response)
  redirected.headers.set('location', `${location}${search}`)
  return redirected
}

/** The declared variant as a key suffix. A pathname cannot contain `?`, so it cannot forge one. */
function cacheVariantSuffix(declaration: PublicSitesDeclaration, request: Request): string {
  const variant = declaration.cache?.variant?.(request)
  return variant ? `?v=${encodeURIComponent(variant)}` : ''
}

/** Past `generationMaxAgeSeconds`, a memo up to this many times older is served while it refreshes. */
export const GENERATION_STALE_FACTOR = 30

interface GenerationMemo {
  value: string | null
  at: number
  refreshing: boolean
}

/** Per isolate, per config (one per environment), per site. */
const generationMemos = new WeakMap<CoreConfig, Map<string, GenerationMemo>>()

/**
 * One boot per `wrangler dev` reload: locally, a code change must show without a publish. Made on
 * first use: a deploy refuses a Worker that generates random values in global scope.
 */
let devBootId: string | undefined

/** The deployment's id: new on every deploy, so a page stored by older code is never served. */
function deploymentOf(config: CoreConfig): string {
  if (config.APP_ENV === 'development') {
    devBootId ??= crypto.randomUUID()
    return devBootId
  }
  return config.DEPLOYMENT_ID ?? config.RELEASE_VERSION
}

async function readGeneration(
  c: AppContext,
  site: Site,
  config: CoreConfig
): Promise<string | null> {
  const cache = site.declaration.cache
  if (!cache) return null
  try {
    // The kill switch's value rides in the key, so a page stored before the unit was switched off
    // (or on) for any organisation is never served after it (`org/internal/public-site-switch.ts`).
    const [generation, switched] = await Promise.all([
      cache.generation(c.env, asAppConfig(config)),
      readPublicSiteSwitch(platformOf(c).publicSiteSwitches, site.id),
    ])
    if (generation === null) return null
    return switched === null ? generation : `${generation}.${switched}`
  } catch (err) {
    c.get('logger').warn({ err, plugin: site.id }, 'public site generation failed; not caching')
    return null
  }
}

async function generationOf(c: AppContext, site: Site, config: CoreConfig): Promise<string | null> {
  const declared = site.declaration.cache?.generationMaxAgeSeconds
  const maxAgeMs =
    1000 *
    Math.max(0, (typeof declared === 'function' ? declared(asAppConfig(config)) : declared) ?? 0)
  if (maxAgeMs === 0) return readGeneration(c, site, config)

  let memos = generationMemos.get(config)
  if (!memos) {
    memos = new Map()
    generationMemos.set(config, memos)
  }
  const memo = memos.get(site.id)
  const age = memo ? Date.now() - memo.at : Number.POSITIVE_INFINITY
  if (memo && age <= maxAgeMs) return memo.value
  if (memo && age <= maxAgeMs * GENERATION_STALE_FACTOR) {
    if (!memo.refreshing) {
      memo.refreshing = true
      await deferOrAwait(c, async () => {
        const value = await readGeneration(c, site, config)
        memos.set(site.id, { value, at: Date.now(), refreshing: false })
      })
    }
    return memo.value
  }
  const value = await readGeneration(c, site, config)
  memos.set(site.id, { value, at: Date.now(), refreshing: false })
  return value
}

async function answerPage(
  c: AppContext,
  site: Site,
  host: string,
  url: URL,
  config: CoreConfig
): Promise<Response> {
  const declaration = site.declaration
  const head = c.req.method === 'HEAD'
  const logger = c.get('logger')
  const cache = edgeCache()
  const generation = cache ? await generationOf(c, site, config) : null
  const variantSuffix = generation === null ? '' : cacheVariantSuffix(declaration, c.req.raw)
  // A host moved to another tenant id without a deploy must not serve the first one's pages.
  const bound = publicSiteBindingOf(c)?.tenant
  const version =
    generation !== null && bound?.by === 'id' ? `${generation}@${bound.tenantId}` : generation
  const key =
    version === null
      ? null
      : new Request(
          `https://${host}/${encodeURIComponent(deploymentOf(config))}/${encodeURIComponent(version)}${url.pathname}${variantSuffix}`
        )

  if (cache && key) {
    const entry = await cache.match(key).catch((err: unknown) => {
      logger.warn({ err, plugin: site.id }, 'public site cache lookup failed')
      return undefined
    })
    if (entry) return fromCacheEntry(entry, head)
  }

  // What gets stored is served to everyone at this path, so it is rendered without the query
  // string or the visitor's credentials: otherwise `?preview=…` or a session cookie could put one
  // visitor's page in front of all of them.
  const request = key
    ? new Request(`${url.origin}${url.pathname}`, {
        method: 'GET',
        headers: withoutCredentials(c.req.raw.headers),
      })
    : c.req.raw

  const response = await runRouter(c, site, request)
  const answered = key ? withOriginalQuery(response, url.search) : response

  const coveredVary = variantSuffix ? (declaration.cache?.variantHeaders ?? []) : []
  if (cache && key && declaration.cache && isStorable(answered, coveredVary)) {
    const { ttlSeconds } = declaration.cache
    const ttl = typeof ttlSeconds === 'function' ? ttlSeconds(url.pathname) : ttlSeconds
    const entry = toCacheEntry(answered.clone(), ttl)
    await deferOrAwait(c, () =>
      cache.put(key, entry).catch((err: unknown) => {
        logger.warn({ err, plugin: site.id }, 'public site cache put failed')
      })
    )
  }
  return key && head ? new Response(null, answered) : answered
}

export function publicSitesMiddleware(
  plugins: readonly PublicSiteUnit[]
): MiddlewareHandler<AppEnv> {
  const sites: Site[] = plugins.flatMap(plugin =>
    plugin.publicSites
      ? [
          {
            id: plugin.id,
            declaration: plugin.publicSites,
            dispatcher: dispatcherFor(plugin.publicSites.router, plugin.id),
          },
        ]
      : []
  )
  if (sites.length === 0) return (_c, next) => next()

  // `loadConfig` caches per env, so this is once per isolate rather than once per request.
  const claimsByConfig = new WeakMap<CoreConfig, SiteClaims>()

  return async (c, next) => {
    const config = c.get('config')
    let claims = claimsByConfig.get(config)
    if (!claims) {
      claims = resolveClaims(sites, c, config)
      claimsByConfig.set(config, claims)
    }

    // The URL's own host, already lowercase and without a port. Never a forwarded header.
    const url = new URL(c.req.url)
    const host = url.hostname
    const claim = claims.hosts.get(host)
    if (!claim) {
      if (claims.dormant && host !== appHostOf(config) && !LOOPBACK_HOSTS.has(host)) {
        return c.text('Service Unavailable', 503, { 'Cache-Control': 'no-store' })
      }
      return next()
    }

    const { site, binding } = claim
    bindPublicSite(c, binding)

    const declared = declaredCsp(site, c, host, config, url.pathname)
    c.set('publicSiteCsp', publicSiteCsp(url.origin, declared))

    // Plain text, not the API envelope: this host has no API, and a visitor's browser reads it.
    const method = c.req.method
    if (method === 'GET' || method === 'HEAD') {
      return applyPageCsp(c, await answerPage(c, site, host, url, config), declared, url.origin)
    }
    const form = site.declaration.forms?.find(f => f.path === url.pathname)
    if (method === 'POST' && form) return answerForm(c, site, host, form)
    return methodNotAllowed(c, form ? 'GET, HEAD, POST' : 'GET, HEAD')
  }
}
