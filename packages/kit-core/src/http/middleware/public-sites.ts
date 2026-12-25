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
 *
 * **Signed-in visitors** (`PublicSitesDeclaration.visitors`) change none of that for a request without
 * their cookie. With it, a page is still looked up, and rendered, anonymously first, and only an answer
 * that says it depends on the visitor (`PUBLIC_SITE_BY_VISITOR_HEADER`, or one no cache may hold) is
 * asked for again as them (`answerPage`). So a page everybody sees alike costs a visitor, or a made-up
 * cookie, nothing; and what a visitor is shown is never stored, here or in the browser. The visitor is
 * handed to that one dispatch alone, never to the render that fills the cache.
 */
import type { Hono, MiddlewareHandler, ExecutionContext as RequestExecution } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { CoreConfig } from '../../config'
import { asAppConfig } from '../../config/registry'
import {
  clearVisitorCookie,
  cookieJar,
  readVisitorToken,
  setProfileNonceCookie,
  withoutVisitorCookies,
} from '../../identity/sessions/cookies'
import { readPublicSiteSwitch } from '../../org/internal/public-site-switch'
import { resolvePublicSiteTenant } from '../../org/internal/public-site-tenant'
import { appHostOf, PUBLIC_SITE_HOST } from '../internal/public-site-hosts'
import type { MountedRouter } from '../lazy-router'
import { loadOnce } from '../load-once'
import { createRouter } from '../router'
import type { AppContext, AppEnv, AppVariables } from '../types'
import { scopeToTenant } from './auth'
import { publicBodyCeiling } from './body-limit'
import { deferOrAwait } from './database'
import { errorHandler, notFoundHandler } from './error-handler'
import { bindPublicSite, publicSiteBindingOf } from './internal/public-site-binding'
import { SITE_AUTH_PATHS, SITE_AUTH_PREFIX } from './internal/public-site-paths'
import { bindPublicSiteVisitor, profileNonceOf, wasSignedOut } from './internal/public-site-visitor'
import type {
  PublicSiteCsp,
  PublicSiteFormPath,
  PublicSitesDeclaration,
  PublicSiteUnit,
} from './internal/public-types'
import { platformOf } from './platform'
import { PUBLIC_MOUNT_RATE_LIMIT } from './public-mounts'
import { claimPublicSiteHosts, type PublicSiteClaims, siteHasVisitors } from './public-site-claims'
import type { PublicSiteVisit } from './public-site-visits'
import { rateLimit } from './rate-limit'
import { publicSiteCsp } from './security-headers'
import { unitsOf } from './units'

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

/**
 * Set by a router (to `1`) on an answer that would differ for a signed-in visitor: a teaser, a
 * redirect to the sign-in page, a public page with a part of it left out. The kit keeps it on the
 * stored copy, never answers a visitor from that copy, and removes it from every response. A 404 needs
 * none: on a site with visitors every one is `no-store`, which does the same for a visitor and tells a
 * stranger nothing of which pages exist. A router that keeps
 * copies of its own must keep the mark with them, and look at none while it has a visitor.
 */
export const PUBLIC_SITE_BY_VISITOR_HEADER = 'x-public-site-by-visitor'

/** A stored entry's `Cache-Control` drives the edge; the router's own value rides beside it. */
const ROUTER_CACHE_CONTROL = 'x-public-site-cache-control'

interface Site {
  id: string
  declaration: PublicSitesDeclaration
  /** The plugin's router inside its own dispatch; built on first use when the router is a loader. */
  dispatcher: () => Hono<AppEnv> | Promise<Hono<AppEnv>>
}

interface Dispatch {
  parent: AppContext
  /** Who is answered; absent for everybody else, and always for a render that is stored. */
  visit?: PublicSiteVisit
}

/** How a nested dispatch finds the outer context: no other argument survives `fetch`. */
const dispatches = new WeakMap<Request, Dispatch>()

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
    const { parent, visit } = dispatches.get(c.req.raw) ?? {}
    if (parent) {
      for (const [key, value] of Object.entries(parent.var)) {
        c.set(key as keyof AppVariables, value as never)
      }
      const binding = publicSiteBindingOf(parent)
      if (binding) bindPublicSite(c, binding)
      if (visit) {
        bindPublicSiteVisitor(c, visit.visitor)
        // Their own client, so nothing remembered for them is read by the anonymous render of this
        // same request; and a proved organisation, so its rows alone.
        c.set('db', visit.handle.db)
        c.set('dbClose', visit.handle.close)
        c.set('deferred', visit.deferred)
        scopeToTenant(c, visit.visitor.tenantId)
      }
    }
    // Whose public site this is, so `publicCtx(c).requireOn(tenantId)` reads its kill switch.
    c.set('unitId', unitId)
    await next()
    const nonce = profileNonceOf(c)
    if (nonce) setProfileNonceCookie(cookieJar(c), nonce)
    if (wasSignedOut(c)) clearVisitorCookie(cookieJar(c))
  })
  dispatcher.route('/', router)
  return dispatcher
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

async function runRouter(
  c: AppContext,
  site: Site,
  request: Request,
  visit?: PublicSiteVisit
): Promise<Response> {
  const binding = publicSiteBindingOf(c)
  // A visitor's own query has just answered it: their organisation is the host's, and active.
  if (binding?.tenant.by === 'id' && !visit) {
    const tenant = await resolvePublicSiteTenant(c.get('db'), c.get('config'), binding)
    if (!tenant) return c.text('Not Found', 404, { 'Cache-Control': 'no-store' })
  }
  const dispatcher = await site.dispatcher()
  dispatches.set(request, { parent: c, ...(visit && { visit }) })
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

const loadVisits = loadOnce(() => import('./public-site-visits'))
const loadSiteAuth = loadOnce(() => import('./public-site-auth'))

/** Who the cookie names, or null. Any failure to find out refuses the request (`Unanswerable`). */
async function visitFor(c: AppContext, token: string): Promise<PublicSiteVisit | null> {
  const binding = publicSiteBindingOf(c)
  if (!binding) return null
  try {
    const { openPublicSiteVisit } = await loadVisits()
    return await openPublicSiteVisit(c, binding, token)
  } catch (err) {
    c.get('logger').error({ err, host: binding.host }, 'public site visitor could not be read')
    throw new Unanswerable()
  }
}

/** The visitor could not be read: neither their page nor a stranger's is the right answer. */
class Unanswerable extends Error {}

/** `request` without the visitor's own cookies: the kit resolves them, and a router never needs one. */
function withoutVisitor(c: AppContext, request: Request): Request {
  const cookies = request.headers.get('cookie')
  if (cookies === null) return request
  const kept = withoutVisitorCookies(c.get('config'), cookies)
  if (kept === cookies) return request
  const headers = new Headers(request.headers)
  if (kept === null) headers.delete('cookie')
  else headers.set('cookie', kept)
  return new Request(request, { headers })
}

const isMarked = (response: Response) => response.headers.has(PUBLIC_SITE_BY_VISITOR_HEADER)

const NOT_STORABLE = /\b(?:no-store|private)\b/i

/** Would the router answer somebody signed in differently? What it says of its anonymous answer. */
const dependsOnVisitor = (response: Response) =>
  isMarked(response) || NOT_STORABLE.test(response.headers.get('cache-control') ?? '')

/**
 * Take the mark off, whoever is answered. On a site with visitors, a browser checks a marked page
 * again each time, so the one it kept from before signing in is not shown after.
 */
function withoutMark(response: Response, visitors: boolean): Response {
  if (!isMarked(response)) return response
  const headers = new Headers(response.headers)
  headers.delete(PUBLIC_SITE_BY_VISITOR_HEADER)
  if (visitors && !/\b(?:no-store|no-cache)\b/i.test(headers.get('cache-control') ?? '')) {
    headers.set('cache-control', 'no-cache')
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

/** Headers a cache in front reads before, or beside, `Cache-Control`. */
const OTHER_CACHE_HEADERS = [
  'cdn-cache-control',
  'cloudflare-cdn-cache-control',
  'surrogate-control',
  'expires',
]

/** `response` with this `Cache-Control` and nothing else that says how long to keep it. */
function uncached(response: Response, cacheControl: string, head = false): Response {
  const headers = new Headers(response.headers)
  for (const name of OTHER_CACHE_HEADERS) headers.delete(name)
  headers.set('cache-control', cacheControl)
  return new Response(head ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

/**
 * On a site with visitors every 404 is sent alike: `no-store` on a gated page's alone would say that
 * the page exists. So each is also asked again for whoever carries a cookie, at the same cost.
 */
const alikeWhenMissing = (response: Response) =>
  response.status === 404 ? uncached(response, 'no-store') : response

/** A copy of the one on a browser's screen may be anybody's: a router's 304 would leave it there. */
function withoutConditions(headers: Headers): Headers {
  const plain = new Headers(headers)
  for (const name of ['if-none-match', 'if-modified-since']) plain.delete(name)
  return plain
}

/** What the router answers `visit`: never looked up, never stored, not by their browser either. */
async function answerVisitor(c: AppContext, site: Site, visit: PublicSiteVisit): Promise<Response> {
  const request = withoutVisitor(c, c.req.raw)
  const headers = withoutConditions(request.headers)
  try {
    const asked = new Request(request.url, { method: 'GET', headers })
    const response = await runRouter(c, site, asked, visit)
    return uncached(response, 'private, no-store', c.req.method === 'HEAD')
  } finally {
    await visit.close()
  }
}

/**
 * A page nobody will read: what it streams from is freed now. Not waited for: while a copy of it is
 * being stored, this half's cancellation settles only with the other's.
 */
function letGo(response: Response): void {
  void response.body?.cancel().catch(() => {})
}

const methodNotAllowed = (c: AppContext, allow: string) =>
  c.text('Method Not Allowed', 405, { Allow: allow })

async function answerForm(
  c: AppContext,
  site: Site,
  host: string,
  form: PublicSiteFormPath,
  visitors: boolean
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
      // A form posted from anywhere else is a stranger's, whatever cookie the browser added to it.
      const token = visitors ? readVisitorToken(cookieJar(c)) : undefined
      const { requestOrigin } = token ? await loadSiteAuth() : {}
      const own = requestOrigin?.(c.req.url, c.req.raw.headers) === 'own'
      const visit = token && own ? await visitFor(c, token) : null
      const request = visitors ? withoutVisitor(c, c.req.raw) : c.req.raw
      try {
        response = await runRouter(c, site, request, visit ?? undefined)
        if (visit) response = uncached(response, 'private, no-store')
        else if (visitors) response = alikeWhenMissing(response)
      } finally {
        await visit?.close()
      }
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
    !NOT_STORABLE.test(response.headers.get('cache-control') ?? '')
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

/**
 * Past `generationMaxAgeSeconds`, a memo up to this many times older is served while it refreshes.
 * Not on a site with visitors, which waits for the fresh one.
 */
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

async function generationOf(
  c: AppContext,
  site: Site,
  config: CoreConfig,
  visitors: boolean
): Promise<string | null> {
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
  // A page just restricted must not be answered from the copy made while it was public.
  if (memo && !visitors && age <= maxAgeMs * GENERATION_STALE_FACTOR) {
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

/**
 * A GET. For a visitor (`token`), in order:
 *
 * 1. The stored copy, when it is not marked: everybody's page, no query.
 * 2. No copy: the router is asked anonymously, and the answer stored, as for anybody.
 * 3. That answer, or the marked copy, depends on the visitor: read who they are. Nobody, and it is
 *    the answer; somebody, and the router is asked again as them.
 *
 * With nothing to look up (no cache, or this request is not cached) who they are is read first.
 *
 * A path that the declaration calls a preview skips all of it.
 */
async function answerPage(
  c: AppContext,
  site: Site,
  host: string,
  url: URL,
  config: CoreConfig,
  visitors: boolean
): Promise<Response> {
  const declaration = site.declaration
  if (declaration.previews?.(url.pathname)) {
    return uncached(await runRouter(c, site, withoutVisitor(c, c.req.raw)), 'private, no-store')
  }
  const head = c.req.method === 'HEAD'
  const logger = c.get('logger')
  const cache = edgeCache()
  const token = visitors ? readVisitorToken(cookieJar(c)) : undefined
  const generation = cache ? await generationOf(c, site, config, visitors) : null
  // What picks a shared copy must not be able to tell one person from another.
  const negotiated = visitors
    ? new Request(c.req.raw.url, { headers: withoutCredentials(c.req.raw.headers) })
    : c.req.raw
  const variantSuffix = generation === null ? '' : cacheVariantSuffix(declaration, negotiated)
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
    if (entry) {
      const visit = token && isMarked(entry) ? await visitFor(c, token) : null
      if (!visit) return fromCacheEntry(entry, head)
      letGo(entry)
      return answerVisitor(c, site, visit)
    }
  }

  if (!key && token) {
    const visit = await visitFor(c, token)
    if (visit) return answerVisitor(c, site, visit)
  }

  // What gets stored is served to everyone at this path, so it is rendered without the query
  // string or the visitor's credentials: otherwise `?preview=…` or a session cookie could put one
  // visitor's page in front of all of them.
  const plain = visitors ? withoutVisitor(c, c.req.raw) : c.req.raw
  const headers = key ? withoutCredentials(plain.headers) : plain.headers
  const asked = token ? withoutConditions(headers) : headers
  const request =
    key || token
      ? new Request(key ? `${url.origin}${url.pathname}` : plain.url, {
          method: key ? 'GET' : plain.method,
          headers: asked,
        })
      : plain

  const response = await runRouter(c, site, request)
  const found = key ? withOriginalQuery(response, url.search) : response
  const answered = visitors ? alikeWhenMissing(found) : found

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
  if (key && token && dependsOnVisitor(answered)) {
    const visit = await visitFor(c, token)
    if (visit) {
      letGo(answered)
      return answerVisitor(c, site, visit)
    }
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
  const claimsByConfig = new WeakMap<CoreConfig, PublicSiteClaims<Site>>()

  return async (c, next) => {
    const config = c.get('config')
    let claims = claimsByConfig.get(config)
    if (!claims) {
      claims = claimPublicSiteHosts(sites, config, c.get('logger'))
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

    const visitors =
      !!site.declaration.visitors && siteHasVisitors(unitsOf(c), site.declaration, binding)
    if (visitors && url.pathname.startsWith(SITE_AUTH_PREFIX)) {
      const { answerSiteAuth } = await loadSiteAuth()
      return answerSiteAuth(c, { ...site, binding })
    }

    const declared = { ...declaredCsp(site, c, host, config, url.pathname) }
    if (visitors && !site.declaration.previews?.(url.pathname)) {
      const posts = [SITE_AUTH_PATHS.request, SITE_AUTH_PATHS.logout]
      declared.formAction = [...(declared.formAction ?? []), ...posts]
    }
    c.set('publicSiteCsp', publicSiteCsp(url.origin, declared))

    // Plain text, not the API envelope: this host has no API, and a visitor's browser reads it.
    const method = c.req.method
    const finish = (response: Response) =>
      applyPageCsp(c, withoutMark(response, visitors), declared, url.origin)
    const form = site.declaration.forms?.find(f => f.path === url.pathname)
    try {
      if (method === 'GET' || method === 'HEAD') {
        return finish(await answerPage(c, site, host, url, config, visitors))
      }
      if (method === 'POST' && form) {
        return withoutMark(await answerForm(c, site, host, form, visitors), visitors)
      }
    } catch (err) {
      if (!(err instanceof Unanswerable)) throw err
      return c.text('Service Unavailable', 503, { 'Cache-Control': 'no-store' })
    }
    return methodNotAllowed(c, form ? 'GET, HEAD, POST' : 'GET, HEAD')
  }
}
