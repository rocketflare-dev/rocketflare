/**
 * Security headers on every response, set after `next()`. Placed early so it also covers 4xx/5xx
 * produced by later middleware. The CSP is the kit's list below; an app or a unit that loads from a
 * third party (a payment provider's script and frames, a tag manager) adds its https origins to a
 * named directive through `cspSources` (`createSecurityHeaders`), checked when the app is built,
 * never by editing this file or setting the header (`response-headers.ts` refuses it). There is
 * ONE exception, opt-in per response: a route that has proved its content type may
 * `c.set('embeddable', true)` and get `SAMEORIGIN` + `frame-ancestors 'self'` instead, which is
 * what lets the document viewer frame a PDF. A 101
 * (WebSocket upgrade from the `NotificationsHub` DO) is returned untouched: its headers are
 * immutable and re-wrapping a 101 `Response` drops the socket.
 *
 * The SPA shell and the static files are answered by the asset layer before the Worker runs, so
 * this never sees them: the app's `src/ui/public/_headers` gives them the same strict CSP and
 * headers, and the `shell-headers` kit check holds the two equal. A change to a value here is a
 * change to that file.
 *
 * `NO_INDEX = "true"` adds `X-Robots-Tag: noindex, nofollow` to every app response (never a
 * public site's). The app's and the units' own headers are `response-headers.ts`, inside this one.
 *
 * In development the app's HTML allows inline script (`DEVELOPMENT_HTML_CONTENT_SECURITY_POLICY`:
 * Vite's dev preamble); nothing else changes, and no other environment sends it.
 *
 * An API answer (`/api`, `/auth`, a unit's own prefix) goes out `Cache-Control: no-store` unless its
 * handler set a `Cache-Control`: without one a browser may keep it on disk, where signing out does
 * not reach. Here because this wraps every answer, an error's included.
 *
 * A second kind of response has its own policy: one from a public site host, where
 * `middleware/public-sites.ts` has set `publicSiteCsp`. Its bytes may come from the cache, which
 * holds no security headers, so this is the one place both hits and misses get theirs.
 */
import { createMiddleware } from 'hono/factory'
import { apiPrefixes, isApiPath } from '../api-prefixes'
import type { AppEnv } from '../types'
import type { PublicSiteCsp } from './internal/public-types'

/** Every directive except `frame-ancestors`, so the two policies below cannot drift apart. */
const CSP_BASE = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data:",
  "font-src 'self' https: data:",
  "connect-src 'self' wss: https:",
  "base-uri 'self'",
  "form-action 'self'",
]

/** The app shell and every JSON route: framable by nobody, including us. */
export const CONTENT_SECURITY_POLICY = [...CSP_BASE, "frame-ancestors 'none'"].join('; ')

/**
 * The ONE relaxation, for a response a route has opted in with `c.set('embeddable', true)` — today
 * exactly one class: a PDF byte stream from `/api/files/:id`, served `nosniff` with no script
 * context, so the document viewer can render it in the page. `DENY` forbids framing by ANY origin
 * including our own, so without this an `<object>` embed renders empty whatever the
 * `Content-Disposition` says. The app shell stays `'none'`.
 */
export const EMBEDDABLE_CONTENT_SECURITY_POLICY = [...CSP_BASE, "frame-ancestors 'self'"].join('; ')

/**
 * A declared source that would weaken the public CSP: inline or eval script (a hash or nonce is
 * inline script too), a wildcard, `data:`, or anything that could smuggle in another source or
 * directive. `publicSiteIssues` fails the gate on one; at runtime it is dropped.
 */
export function isForbiddenCspSource(source: string): boolean {
  return /'unsafe-|'nonce-|'sha(?:256|384|512)-|\*|data:|;|\s/i.test(source)
}

/** The one path a public site's own scripts and styles load from. */
export const SITE_ASSETS_PATH = '/site-assets/'

/**
 * Would this `script-src` source let a page on `host` load the admin bundle from `/assets/*`?
 * `'self'`, a bare scheme, the host with no path and the host's `/assets/` all do.
 */
export function reachesAdminBundle(source: string, host: string): boolean {
  if (/^'self'$/i.test(source) || /^[a-z][a-z0-9+.-]*:$/i.test(source)) return true
  const match = /^(?:[a-z][a-z0-9+.-]*:\/\/)?([^/]+)(\/.*)?$/i.exec(source)
  if (!match || match[1].toLowerCase().replace(/:\d+$/, '') !== host) return false
  const path = match[2]
  return !path || path === '/' || /^\/assets(\/|$)/.test(path)
}

/**
 * The strict policy of a public site, extended by what its developer declared. Scripts and styles
 * come from `SITE_ASSETS_PATH` on the request's own origin, port included, and never `'self'`: a
 * browser enforces the path, so a page cannot load the admin bundle even through an injection.
 */
export function publicSiteCsp(origin: string, declared: PublicSiteCsp = {}): string {
  const siteAssets = `${origin}${SITE_ASSETS_PATH}`
  const host = new URL(origin).hostname
  const allowed = (sources: readonly string[] = []) =>
    sources.filter(source => !isForbiddenCspSource(source))
  const orNone = (sources: readonly string[]) => (sources.length > 0 ? sources.join(' ') : "'none'")
  // A bare path is not a valid CSP source. Pinned here, it means exactly that path on this origin.
  const pinned = (sources: readonly string[]) =>
    sources.map(source => (source.startsWith('/') ? `${origin}${source}` : source))
  const scripts = allowed(declared.scriptSrc).filter(source => !reachesAdminBundle(source, host))
  return [
    "default-src 'none'",
    `script-src ${scripts.length > 0 ? [siteAssets, ...scripts].join(' ') : "'none'"}`,
    `style-src ${siteAssets}`,
    `img-src ${["'self'", ...allowed(declared.imgSrc)].join(' ')}`,
    "font-src 'self'",
    `connect-src ${orNone(pinned(allowed(declared.connectSrc)))}`,
    `frame-src ${orNone(allowed(declared.frameSrc))}`,
    "base-uri 'none'",
    `form-action ${orNone(pinned(allowed(declared.formAction)))}`,
    "frame-ancestors 'none'",
  ].join('; ')
}

/**
 * Development only, and only on the app's HTML: `script-src` also allows inline script. Under
 * `@cloudflare/vite-plugin` a Worker-first path (a public-sites app runs every path through the
 * Worker) answers with Vite's dev HTML, whose React Refresh preamble is an inline module script
 * that `script-src 'self'` blocks, so the dev app would not boot. A built `index.html` has no
 * inline script, so the strict policy is the only one any deployed environment sends.
 */
export const DEVELOPMENT_HTML_CONTENT_SECURITY_POLICY = [
  ...CSP_BASE.map(d => (d.startsWith('script-src ') ? `${d} 'unsafe-inline'` : d)),
  "frame-ancestors 'none'",
].join('; ')

/**
 * The directives `cspSources` may add to, by the slot's key: where a page loads script, styles,
 * images, fonts, frames from and what it connects to. Never `default-src`, `base-uri`,
 * `form-action`, `object-src` or `frame-ancestors`: those stay the kit's.
 */
export const CSP_SOURCE_DIRECTIVES = Object.freeze({
  scriptSrc: 'script-src',
  styleSrc: 'style-src',
  imgSrc: 'img-src',
  fontSrc: 'font-src',
  connectSrc: 'connect-src',
  frameSrc: 'frame-src',
} as const)

/** An app's or a unit's extra sources, by directive: each an https origin, `https://host[:port]`. */
export type CspSources = {
  readonly [K in keyof typeof CSP_SOURCE_DIRECTIVES]?: readonly string[]
}

/** What `createSecurityHeaders` reads of a unit: its id, its `cspSources` and its `apiPrefixes`. */
export interface CspSourcesUnit {
  readonly id: string
  readonly cspSources?: CspSources
  readonly apiPrefixes?: readonly string[]
}

/**
 * An https origin and nothing else: lower case, a DNS name of two labels or more ending in a
 * letter label (or punycode), an optional port. No wildcard, path, query, credentials, IP
 * literal, keyword or whitespace can match, so nothing a source holds can widen the policy beyond
 * that one origin or start another source or directive.
 */
const HTTPS_ORIGIN =
  /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})(?::(?:[1-9]\d{0,3}|[1-5]\d{4}|6[0-4]\d{3}|65[0-4]\d{2}|655[0-2]\d|6553[0-5]))?$/

/** Why `source` cannot be an extra CSP source, or null when it is an https origin. */
function cspSourceProblem(source: unknown): string | null {
  if (typeof source !== 'string') return 'is not an https origin (a string, https://host)'
  if (HTTPS_ORIGIN.test(source)) return null
  if (source.includes('*')) return 'is a wildcard: name each https origin'
  if (/^'.*'$/.test(source)) return 'is a keyword, not an https origin (https://host)'
  if (/^https:\/\/[^/?#\s;,]+[/?#]/.test(source)) {
    return 'has a path, query or fragment: an origin only (https://host[:port])'
  }
  return 'is not an https origin (https://host[:port], lower case, a public DNS name)'
}

/** The kit's three policies, `sources` added: what `createSecurityHeaders` sends. */
export interface ContentSecurityPolicies {
  readonly strict: string
  readonly embeddable: string
  readonly developmentHtml: string
}

/**
 * The app's policies: the kit's, with the app's `cspSources` and then each unit's appended to
 * their directives (a directive the kit's list leaves to `default-src` starts at `'self'`). Throws
 * when built, naming the source and who declared it, on a source that is not an https origin (a
 * keyword such as `'unsafe-inline'`, a nonce or hash, a wildcard, `data:`, `blob:`, `http:`, a
 * path, whitespace or `;`), a directive the slot does not open, a value that is not a list, and a
 * source in one directive that two declarations name (or one names twice).
 */
export function contentSecurityPolicies(
  units: readonly CspSourcesUnit[],
  app: CspSources = {}
): ContentSecurityPolicies {
  const added = new Map<string, { source: string; owner: string }[]>()
  const owners = [
    { owner: 'the app', sources: app },
    ...units.map(u => ({ owner: `the unit '${u.id}'`, sources: u.cspSources ?? {} })),
  ]
  const keys = Object.keys(CSP_SOURCE_DIRECTIVES).join(', ')
  for (const { owner, sources } of owners) {
    for (const [key, list] of Object.entries(sources)) {
      if (!Object.hasOwn(CSP_SOURCE_DIRECTIVES, key)) {
        throw new Error(
          `cspSources: '${key}' (${owner}) is not a directive cspSources may add to (${keys}).`
        )
      }
      if (!Array.isArray(list)) {
        throw new Error(`cspSources: ${key} (${owner}) is a list of https origins.`)
      }
      const directive = CSP_SOURCE_DIRECTIVES[key as keyof typeof CSP_SOURCE_DIRECTIVES]
      const seen = added.get(directive) ?? []
      for (const source of list as readonly unknown[]) {
        const why = cspSourceProblem(source)
        if (why)
          throw new Error(`cspSources: ${key} source ${JSON.stringify(source)} (${owner}) ${why}.`)
        const other = seen.find(s => s.source === source)
        if (other) {
          throw new Error(
            other.owner === owner
              ? `cspSources: ${String(source)} in ${key} is listed twice by ${owner}.`
              : `cspSources: ${String(source)} in ${key} is declared by both ${other.owner} and ${owner}: keep one.`
          )
        }
        seen.push({ source: source as string, owner })
      }
      added.set(directive, seen)
    }
  }
  const extra = (directive: string) => (added.get(directive) ?? []).map(s => s.source)
  const base = CSP_BASE.map(d => {
    const name = d.split(' ')[0] as string
    return [d, ...extra(name)].join(' ')
  })
  const frames = extra('frame-src')
  // `frame-src` is not in the kit's list (default-src 'self' governs frames): added only when declared,
  // right after connect-src, starting where default-src does.
  if (frames.length > 0) {
    base.splice(
      base.findIndex(d => d.startsWith('connect-src ')) + 1,
      0,
      ["frame-src 'self'", ...frames].join(' ')
    )
  }
  return {
    strict: [...base, "frame-ancestors 'none'"].join('; '),
    embeddable: [...base, "frame-ancestors 'self'"].join('; '),
    developmentHtml: [
      ...base.map(d => (d.startsWith('script-src ') ? `${d} 'unsafe-inline'` : d)),
      "frame-ancestors 'none'",
    ].join('; '),
  }
}

const isHtml = (res: Response) =>
  res.headers.get('content-type')?.toLowerCase().startsWith('text/html') === true

/** The OAuth discovery documents: public, the same for everyone, and a client may keep them. */
const DISCOVERY_PREFIX = '/.well-known/'

/** What `NO_INDEX = "true"` sends on every app response the Worker answers. */
export const NO_INDEX_ROBOTS = 'noindex, nofollow'

/**
 * The security headers over the app's policies: the kit's CSP with the app's `cspSources` and
 * every unit's (`contentSecurityPolicies`), checked here, when the app is built, so a refused
 * source stops the app where it is assembled. `api/index.ts` mounts it as
 * `createSecurityHeaders(units, APP_CSP_SOURCES)`.
 */
export function createSecurityHeaders(units: readonly CspSourcesUnit[] = [], app: CspSources = {}) {
  const policies = contentSecurityPolicies(units, app)
  const prefixes = apiPrefixes(units).filter(prefix => !prefix.startsWith(DISCOVERY_PREFIX))
  return createMiddleware<AppEnv>(async (c, next) => {
    await next()
    if (c.res.status === 101) return
    // HSTS is meaningless on http://localhost and would pin the browser if it ever saw https there.
    const config = c.get('config')
    if (config?.APP_ENV !== 'development') {
      // Only the app's own host may speak for its subdomains: a public site can sit on someone's apex.
      const isAppHost = config && new URL(c.req.url).hostname === new URL(config.APP_URL).hostname
      c.header(
        'Strict-Transport-Security',
        isAppHost ? 'max-age=31536000; includeSubDomains' : 'max-age=31536000'
      )
    }
    c.header('X-Content-Type-Options', 'nosniff')
    // Never on a public site's host, whose router owns every path and its caching.
    if (
      !c.res.headers.has('Cache-Control') &&
      !c.get('publicSiteCsp') &&
      isApiPath(prefixes, new URL(c.req.url).pathname)
    ) {
      c.header('Cache-Control', 'no-store')
    }
    const embeddable = c.get('embeddable') === true
    c.header('X-Frame-Options', embeddable ? 'SAMEORIGIN' : 'DENY')
    c.header(
      'Referrer-Policy',
      c.get('noReferrer') === true ? 'no-referrer' : 'strict-origin-when-cross-origin'
    )
    c.header('Permissions-Policy', 'geolocation=(), microphone=(), camera=()')
    // `NO_INDEX`: ask search engines to leave the app out. Never on a public site, which is not the
    // app and usually wants to be found.
    if (config?.NO_INDEX && !c.get('publicSiteCsp')) c.header('X-Robots-Tag', NO_INDEX_ROBOTS)
    const devHtml = config?.APP_ENV === 'development' && !embeddable && isHtml(c.res)
    c.header(
      'Content-Security-Policy',
      c.get('publicSiteCsp') ??
        (embeddable ? policies.embeddable : devHtml ? policies.developmentHtml : policies.strict)
    )
  })
}

/** The security headers with the kit's policies alone: no app or unit sources. */
export const securityHeaders = createSecurityHeaders()
