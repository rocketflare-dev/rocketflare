/**
 * CORS: function origin because config is per-isolate, not import-time. In production
 * the SPA is same-origin (ASSETS) so only `APP_URL` is allowed; outside production the default
 * dev origin (:3000, the one `pnpm dev` port: Vite with the Worker inside it) is added, plus the
 * loopback twin of `APP_URL` and of the request's own loopback origin — so a custom dev port
 * (`DEV_PORT`, `packages/kit-tools/src/setup/dev-ports.mjs`) works with only `APP_URL` following it:
 * the Worker cannot read the shell's environment. A tunnel's origin arrives as `APP_URL`. In
 * development only, a request on an `http://<name>.localhost` host adds its own origin, so a second
 * local host (a public site's) works while `APP_URL` stays `http://localhost:<port>`. Runs BEFORE
 * csrf so preflights are answered.
 * A public site with visitors answers no other origin, `APP_URL`'s included: its cookie goes with a
 * request from a sibling host, and a page of the app must not read what a visitor is shown.
 * `/mcp` bypasses it too: the MCP server allows any origin WITHOUT credentials, which this handler
 * (credentials on) must never answer for. WebSocket upgrades (`/ws`) bypass it: CORS does not govern the handshake (the route checks
 * membership), and the DO's 101 response has immutable headers that `cors()` would try to set.
 */
import { cors } from 'hono/cors'
import { createMiddleware } from 'hono/factory'
import type { CoreConfig } from '../../config'
import type { AppContext, AppEnv } from '../types'
import { publicSiteClaimFor, siteHasVisitors } from './public-site-claims'

export const DEV_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000']

const LOOPBACK = ['localhost', '127.0.0.1']

/** `http://localhost:5199` → both it and `http://127.0.0.1:5199`; a non-loopback URL → []. */
function loopbackOrigins(value: string): string[] {
  try {
    const url = new URL(value)
    if (!LOOPBACK.includes(url.hostname)) return []
    return LOOPBACK.map(host => {
      const twin = new URL(url.origin)
      twin.hostname = host
      return twin.origin
    })
  } catch {
    return []
  }
}

/**
 * Allowed browser origins: APP_URL's origin; outside production also the default dev origins,
 * APP_URL's loopback twin and — given `requestUrl` — the request's own loopback origin (a browser
 * on the dev port, whatever it is); in development, the request's own `http://*.localhost` origin.
 * Only the request URL's origin is ever added, never an incoming `Origin`.
 */
export function allowedOrigins(cfg: CoreConfig, requestUrl?: string): Set<string> {
  const allowed = new Set<string>()
  try {
    allowed.add(new URL(cfg.APP_URL).origin)
  } catch {
    // APP_URL is validated as a URL by the config schema; defensive only.
  }
  if (cfg.APP_ENV === 'production') return allowed
  for (const o of DEV_ORIGINS) allowed.add(o)
  for (const o of loopbackOrigins(cfg.APP_URL)) allowed.add(o)
  if (requestUrl) for (const o of loopbackOrigins(requestUrl)) allowed.add(o)
  if (cfg.APP_ENV === 'development' && requestUrl) {
    const own = localhostSubdomainOrigin(requestUrl)
    if (own) allowed.add(own)
  }
  return allowed
}

/** `<label>.localhost` and deeper (RFC 6761): a browser resolves it to loopback, never through DNS. */
const LOCALHOST_SUBDOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+localhost$/

/** `http://crm.localhost:3000/x` → `http://crm.localhost:3000`; any other URL → null. */
function localhostSubdomainOrigin(value: string): string | null {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' && LOCALHOST_SUBDOMAIN.test(url.hostname) ? url.origin : null
  } catch {
    return null
  }
}

/** Is this the host of a public site with visitors? Its pages need no CORS, being same-origin. */
function isVisitorSite(c: AppContext): boolean {
  const units = c.get('units')
  if (!units?.some(unit => unit.publicSites?.visitors)) return false
  const { hostname } = new URL(c.req.url)
  const claim = publicSiteClaimFor(units, c.get('config'), c.get('logger'), hostname)
  return !!claim && siteHasVisitors(units, claim.site.declaration, claim.binding)
}

const corsHandler = cors({
  origin: (origin, c) =>
    allowedOrigins(c.get('config'), c.req.url).has(origin) && !isVisitorSite(c) ? origin : null,
  credentials: true,
  allowMethods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
  exposeHeaders: ['X-Request-Id'],
  maxAge: 600,
})

function isWebSocketUpgrade(c: { req: { header(name: string): string | undefined } }) {
  return c.req.header('Upgrade')?.toLowerCase() === 'websocket'
}

/**
 * `/mcp`, the token and revocation endpoints and the OAuth discovery documents answer CORS
 * themselves — any origin, never credentials (`routes/mcp.ts`,
 * `@rocketflare/kit-mcp/oauth-router`). One trailing slash is the same path, so `/oauth/token/` is
 * never answered with credentialed CORS.
 */
export function isMcpPath(path: string): boolean {
  const pathname = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path
  return (
    pathname === '/mcp' ||
    pathname.startsWith('/mcp/') ||
    pathname === '/oauth/token' ||
    pathname === '/oauth/revoke' ||
    pathname.startsWith('/.well-known/oauth-') ||
    pathname === '/.well-known/openid-configuration'
  )
}

export const corsMiddleware = createMiddleware<AppEnv>((c, next) =>
  isWebSocketUpgrade(c) || isMcpPath(c.req.path) ? next() : corsHandler(c, next)
)
