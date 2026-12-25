/**
 * The path prefixes the Worker owns, in ONE place, because two very different things read them.
 *
 * 1. The SPA catch-all in `api/index.ts`: an unmatched path under one of these is a JSON 404,
 *    never `index.html`.
 * 2. **`run_worker_first` in both wrangler tomls.** Cloudflare's static-asset router runs BEFORE
 *    the Worker, and `not_found_handling = "single-page-application"` answers anything it considers
 *    a navigation with `index.html` without invoking `fetch` at all. `Sec-Fetch-Mode: navigate` is
 *    not just the address bar — an `<object>`/`<iframe>` embed and an `<a download>` click are
 *    navigations too — so without `run_worker_first` these routes are silently served the app shell
 *    for exactly those requests. That is invisible to the test suite, which drives the Hono app
 *    directly and never goes near the asset router, so `wrangler-parity.test.ts` asserts the tomls
 *    mirror this list, plus {@link INTERNAL_PATH_PREFIX}, instead.
 *
 * `/ws` is the realtime upgrade; `/mcp` is the MCP server; `/oauth` and the three OAuth discovery
 * documents are its authorization server (the consent PAGE is the SPA's `/consent`, outside them). The analytics plugin adds `/cubejs-api`.
 *
 * A plugin may own a prefix OUTSIDE `/api` — a protocol endpoint, say. Those are unioned in
 * from the unit list the caller holds (`apiPrefixes(units)`, never read at import), which means
 * installing such a plugin also means adding its patterns to `run_worker_first` in BOTH tomls by
 * hand: the parity test reads this list, so a forgotten one fails the gate rather than silently
 * serving the app shell.
 */
import type { CoreUnit } from '../units/units'

const CORE_API_PREFIXES = [
  '/api',
  '/auth',
  '/ws',
  '/mcp',
  '/oauth',
  // The OAuth discovery documents (the rest of `/.well-known` stays the asset router's).
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-authorization-server',
  '/.well-known/openid-configuration',
] as const

/**
 * Paths core owns that no plugin may claim — as a mount, an `apiPrefixes` entry or a public
 * mount: the MCP server, its authorization server, and the OAuth discovery documents. A plugin
 * there would shadow the server or answer for its identity.
 */
export const RESERVED_PLUGIN_PATHS = ['/mcp', '/oauth', '/.well-known/oauth-'] as const

/** Does `path` fall on a reserved path (`/mcp`, `/mcp/…`, `/oauth/…`, `/.well-known/oauth-…`)? */
export function isReservedPath(path: string): boolean {
  const p = path.toLowerCase()
  return (
    p === '/mcp' ||
    p.startsWith('/mcp/') ||
    p === '/oauth' ||
    p.startsWith('/oauth/') ||
    p.startsWith('/.well-known/oauth-') ||
    p === '/.well-known/openid-configuration'
  )
}

interface PluginPaths {
  id: string
  mounts?: readonly (readonly [string, ...unknown[]])[]
  apiPrefixes?: readonly string[]
  publicMounts?: readonly (readonly [string, ...unknown[]])[]
}

/** Throw, naming the plugin and the path, when any installed plugin claims a reserved path. */
export function assertNoReservedPluginPaths(plugins: readonly PluginPaths[]): void {
  for (const plugin of plugins) {
    const claimed = [
      ...(plugin.mounts ?? []).map(m => m[0]),
      ...(plugin.apiPrefixes ?? []),
      ...(plugin.publicMounts ?? []).map(m => m[0]),
    ]
    const reserved = claimed.find(isReservedPath)
    if (reserved) {
      throw new Error(
        `plugin "${plugin.id}" claims ${reserved}, which core reserves for the MCP server ` +
          'and its authorization server — move it under /api/<plugin id>'
      )
    }
  }
}

/** The kit's prefixes, then every unit's `apiPrefixes`, in list order. */
export function apiPrefixes(units: readonly Pick<CoreUnit, 'apiPrefixes'>[]): readonly string[] {
  return [...CORE_API_PREFIXES, ...units.flatMap(p => p.apiPrefixes ?? [])]
}

/** Is `pathname` one of `prefixes` or beneath one ({@link apiPrefixes}). */
export function isApiPath(prefixes: readonly string[], pathname: string): boolean {
  return prefixes.some(p => pathname === p || pathname.startsWith(`${p}/`))
}

/**
 * `run_worker_first` while an installed plugin serves public sites. The asset router ignores the
 * host, so a prefix list would answer `/about` on a site host with the app's `index.html`; instead
 * every request but the two hashed bundles (`/assets/*` for the admin UI, `/site-assets/*` for
 * public sites) reaches the Worker, and app navigations go through the SPA catch-all. Must equal the copy in `packages/kit-tools/src/plugins/internal/plugin-lib.mjs`, which writes it into both tomls
 * (`wrangler-parity.test.ts` pins the two together).
 */
export const PUBLIC_SITES_WORKER_FIRST: readonly string[] = ['/*', '!/assets/*', '!/site-assets/*']

/** The value `[assets] run_worker_first` must hold in BOTH tomls for this set of prefixes. */
export function workerFirstPatterns(
  prefixes: readonly string[],
  hasPublicSites: boolean
): string[] {
  return hasPublicSites ? [...PUBLIC_SITES_WORKER_FIRST] : prefixes.flatMap(p => [p, `${p}/*`])
}

/**
 * The Worker's internal routes: the relay's `POST /__internal/dispatch` (kit-platform-cloudflare's
 * `DISPATCH_PATH`), reached over the `SELF` service binding. Worker-first, because the asset router
 * answers a POST it owns with 405 before `fetch` runs; never an API prefix, so a request the relay's
 * gate refuses gets the catch-all's answer, the same as every other path under it.
 */
const INTERNAL_PATH_PREFIX = '/__internal'

/**
 * `run_worker_first` for this unit list: its prefixes and {@link INTERNAL_PATH_PREFIX}, or every
 * path when one serves sites.
 */
export function workerFirstPatternsOf(units: readonly CoreUnit[]): string[] {
  return workerFirstPatterns(
    [...apiPrefixes(units), INTERNAL_PATH_PREFIX],
    units.some(p => p.publicSites)
  )
}
