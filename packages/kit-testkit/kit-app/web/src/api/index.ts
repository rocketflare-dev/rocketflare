// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/index.ts`. Do not edit: it is written from the kit's own file.
/**
 * Hono app assembly. Middleware order is load-bearing — see
 * middleware/CLAUDE.md before reordering. `createApp(units)` builds it; `app` is the app's one
 * instance over `kit.units`, built when this module loads. The Worker entry
 * (`src/worker.ts`) adds `queue`/`scheduled`, and tests drive `app.request(path, init, env, ctx)`
 * without dragging Worker-only classes into Node.
 */

import { aguiRouter } from '@rocketflare/kit-ai/chat/agui-router'
import { CORE_SUBJECTS } from '@rocketflare/kit-contracts/registry/permissions'
import { uploadTargets } from '@rocketflare/kit-core/files/upload-targets'
import { LOCAL_UPLOAD_PREFIX, MAX_WORKER_UPLOAD_BYTES } from '@rocketflare/kit-core/files/uploads'
import {
  apiPrefixes,
  assertNoReservedPluginPaths,
  isApiPath,
} from '@rocketflare/kit-core/http/api-prefixes'
import { type MountedRouter, mountRouter } from '@rocketflare/kit-core/http/lazy-router'
import { appBuildHeader } from '@rocketflare/kit-core/http/middleware/app-build'
import {
  authMiddleware,
  globalAdminMiddleware,
  unitDoorMiddleware,
  unitMiddleware,
} from '@rocketflare/kit-core/http/middleware/auth'
import {
  apiBodyLimit,
  isUnderPrefix,
  jsonBodyLimit,
} from '@rocketflare/kit-core/http/middleware/body-limit'
import { configMiddleware } from '@rocketflare/kit-core/http/middleware/config'
import { contractsMiddleware } from '@rocketflare/kit-core/http/middleware/contracts'
import { corsMiddleware } from '@rocketflare/kit-core/http/middleware/cors'
import { csrfProtection } from '@rocketflare/kit-core/http/middleware/csrf'
import { databaseMiddleware } from '@rocketflare/kit-core/http/middleware/database'
import {
  errorHandler,
  notFoundBody,
  notFoundHandler,
} from '@rocketflare/kit-core/http/middleware/error-handler'
import { requireFeature } from '@rocketflare/kit-core/http/middleware/feature'
import { platformMiddleware } from '@rocketflare/kit-core/http/middleware/platform'
import {
  mountPublicRoutes,
  publicBodyLimitOverrides,
} from '@rocketflare/kit-core/http/middleware/public-mounts'
import { publicSitesMiddleware } from '@rocketflare/kit-core/http/middleware/public-sites'
import { authRateLimit } from '@rocketflare/kit-core/http/middleware/rate-limit'
import {
  requestIdMiddleware,
  requestLogger,
} from '@rocketflare/kit-core/http/middleware/request-logger'
import { responseHeaders } from '@rocketflare/kit-core/http/middleware/response-headers'
import { createSecurityHeaders } from '@rocketflare/kit-core/http/middleware/security-headers'
import { tracerMiddleware } from '@rocketflare/kit-core/http/middleware/tracing'
import { unitsMiddleware, unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import {
  assertOutsideMounts,
  kitApiPrefixes,
  outsideMountTables,
} from '@rocketflare/kit-core/http/outside-mounts'
import { createRouter } from '@rocketflare/kit-core/http/router'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import { identityEventsRouter } from '@rocketflare/kit-core/identity/idp/identity-events-router'
import { assertNativeSignInApps } from '@rocketflare/kit-core/identity/sign-in/native-apps'
import {
  describeUnitGrantScope,
  unitGrantScope,
} from '@rocketflare/kit-core/permissions/unit-grants'
import { wsRouter } from '@rocketflare/kit-core/realtime/ws-router'
import { assertMcpPrompts, mcpDeploymentGate, mcpRouter } from '@rocketflare/kit-mcp/mcp-router'
import { oauthRouter, wellKnownRouter } from '@rocketflare/kit-mcp/oauth-router'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import { kit } from '../kit'
import type { AppUnit } from '../units/server'
import { APP_CSP_SOURCES } from './csp-sources'
import { APP_RESPONSE_HEADERS } from './response-headers'
import { accessRequestsRouter } from './routes/access-requests'
import { activityRouter } from './routes/activity'
import { adminRouter } from './routes/admin'
import { agentsRouter } from './routes/agents'
import { aiAgentModelsRouter } from './routes/ai-agent-models'
import { aiConfigRouter } from './routes/ai-config'
import { aiDocumentsRouter } from './routes/ai-documents'
import { aiKnowledgeRouter } from './routes/ai-knowledge'
import { aiPromptsRouter } from './routes/ai-prompts'
import { aiUsageRouter } from './routes/ai-usage'
import { authRouter } from './routes/auth'
import { budgetOverridesRouter } from './routes/budget-overrides'
import { chatRouter } from './routes/chat'
import { domainGrantsRouter } from './routes/domain-grants'
import { evalsRouter } from './routes/evals'
import { featuresRouter } from './routes/features'
import { feedbackRouter } from './routes/feedback'
import { filesRouter } from './routes/files'
import { groupsRouter } from './routes/groups'
import { healthRouter } from './routes/health'
import { homeRouter } from './routes/home'
import { integrationsRouter } from './routes/integrations'
import {
  integrationsCallbackRouter,
  integrationsClientMetadataRouter,
} from './routes/integrations-callback'
import { integrationsHooksRouter } from './routes/integrations-hooks'
import { invitationsRouter } from './routes/invitations'
import { inviteRouter } from './routes/invite'
import { keysRouter } from './routes/keys'
import { knowledgeRouter } from './routes/knowledge'
import { mcpConnectionsRouter } from './routes/mcp-connections'
import { mcpSettingsRouter } from './routes/mcp-settings'
import { meRouter } from './routes/me'
import { membersRouter } from './routes/members'
import { notificationsRouter } from './routes/notifications'
import { searchRouter } from './routes/search'
import { tenantRouter } from './routes/tenant'
import { tenantsRouter } from './routes/tenants'
import { tracesRouter } from './routes/traces'
import { localUploadRouter, uploadsRouter } from './routes/uploads'

/**
 * The Hono app over `units` (`kit.units`): every route, the plugin mounts and the prefixes are
 * read from the list here, when the app is BUILT — never at import, so importing this module
 * reads no unit list (kit-core's `tests/config/units-import-order.test.ts`).
 */
export function createApp(units: readonly AppUnit[]): Hono<AppEnv> {
  const app = createRouter()

  // A unit's outside mounts (an exact path below /api, with a reason): a public one joins the
  // public mounts, an authed one the authed table. One on a kit route (read from the app built over
  // the kit's units alone), another unit's prefix or another outside path stops the app here.
  const outside = outsideMountTables(units)
  assertOutsideMounts(units, () => kitApiPrefixes(createApp(units.filter(u => u.kind === 'kit'))))
  /** Every installed plugin's unauthenticated mounts — read twice below (body cap, then routes). */
  const publicMounts = [...units.flatMap(p => p.publicMounts ?? []), ...outside.public]

  // The MCP server and its authorization server own `/mcp`, `/oauth` and the OAuth `.well-known`
  // documents; a plugin claiming any of them would shadow or impersonate them. Refused at load.
  assertNoReservedPluginPaths(units)
  // A unit's MCP prompt whose name is not an MCP name, or one another unit's prompt already has.
  assertMcpPrompts(units)
  // A native app whose sign-in redirect is unsafe, malformed or two units' at once.
  assertNativeSignInApps(units)
  // A unit granting on a subject it does not declare is reported once per app built, not refused
  // yet: the rule still runs (`permissions/unit-grants.ts`).
  warnUnitGrantScope(units)

  // 1. Error envelope first so every later failure (including config validation) uses it.
  app.onError(errorHandler)
  app.notFound(notFoundHandler)

  /**
   * The runtime's own namespace, answered BEFORE the logger so it never reaches the app at all.
   * `wrangler dev` sends its reload control to the Worker on `/cdn-cgi/ProxyWorker/pause|play`
   * whenever its internal auth header does not match the ProxyWorker's, and the SPA catch-all would
   * otherwise answer those with `index.html` and a 200 — wrong, and a stream of `GET /cdn-cgi/ProxyWorker/pause
   * 200` lines burying the app's own in the dev log. Cloudflare answers `/cdn-cgi/*` at the edge in
   * production, so nothing legitimate arrives here. Miniflare's own endpoints (`/cdn-cgi/local/…`,
   * the local cron trigger) never reach the Worker — it handles them itself.
   */
  app.all('/cdn-cgi/*', c => c.body(null, 404))

  // 2–4. Request id + logger → validated config → the request's platform (the host maps the
  //    bindings to it), the app's units and its contracts → security headers (wraps everything below).
  //    The logger reads the platform only for the app's telemetry (its log transmit).
  app.use('*', requestIdMiddleware, requestLogger(kit.config, kit.platform))
  app.use('*', configMiddleware(kit.config))
  app.use(
    '*',
    platformMiddleware(c => kit.platform(c.env, c.get('config')))
  )
  app.use('*', unitsMiddleware(units))
  app.use('*', contractsMiddleware(kit.contracts))
  // The kit's CSP takes the app's https origins (`APP_CSP_SOURCES`, `./csp-sources.ts`) and each
  //    unit's `cspSources`, checked here, when the app is built (`middleware/security-headers.ts`).
  app.use('*', createSecurityHeaders(units, APP_CSP_SOURCES))
  // 4b. The app's own headers and every unit's `responseHeaders`, inside the kit's: refused at build
  //    for a name the kit owns or two sources set (`middleware/response-headers.ts`).
  app.use('*', responseHeaders(units, APP_RESPONSE_HEADERS))

  // 5. Reject oversized bodies before any parsing or DB work. No core route takes a file (uploads
  //    go through `/api/uploads`); a public mount's `bodyLimitBytes` replaces the 1 MB cap beneath
  //    its prefix; the Worker's own upload URL takes up to the largest target in development and
  //    `MAX_WORKER_UPLOAD_BYTES` deployed — see middleware/body-limit.ts.
  const largestUploadTarget = (c: Context<AppEnv>) =>
    Math.max(...[...uploadTargets(unitsOf(c)).values()].map(t => t.maxBytes))
  app.use(
    '/api/*',
    apiBodyLimit({
      overrides: publicBodyLimitOverrides(publicMounts),
      workerUpload: {
        prefix: LOCAL_UPLOAD_PREFIX,
        maxBytes: c =>
          c.get('config').APP_ENV === 'development'
            ? largestUploadTarget(c)
            : Math.min(largestUploadTarget(c), MAX_WORKER_UPLOAD_BYTES),
      },
    })
  )
  // A plugin may own a prefix outside `/api` (a protocol endpoint); it gets the JSON cap too.
  for (const prefix of units.flatMap(p => p.apiPrefixes ?? [])) {
    if (!isUnderPrefix(prefix, '/api')) app.use(`${prefix}/*`, jsonBodyLimit)
  }
  // Hono's `/x/*` also matches `/x` itself: one registration per prefix, or it runs twice there.
  app.use('/auth/*', jsonBodyLimit)
  app.use('/oauth/*', jsonBodyLimit)
  app.use('/mcp/*', jsonBodyLimit)

  // 6–7. CORS answers preflights before CSRF can reject them; CSRF is cookie-only, no DB.
  app.use('*', corsMiddleware)
  app.use('*', csrfProtection)

  // 8. Per-request DB client — last of the globals because it is the first thing with real cost.
  app.use(
    '*',
    databaseMiddleware(c => kit.database(c.env, c.get('config')))
  )

  // 9. Public site hosts: on a host a plugin claims, its router answers everything, so none of the
  //    mounts below is reachable there. Unconditional pass-through with no `publicSites` plugin.
  app.use('*', publicSitesMiddleware(units))

  // 10. Per-request tracer: OTLP export when a backend is configured + the `ai_spans` store; flushed in
  //    `waitUntil` after the handler. Streaming routes flush again before their stream closes.
  app.use('/api/*', tracerMiddleware)
  app.use('/mcp/*', tracerMiddleware)
  // The build this Worker runs on every API answer (`X-App-Build`): a tab open across a deploy
  //    sees the new build and reloads at its next navigation (CONCEPTS §7, "Deploy skew").
  app.use('/api/*', appBuildHeader)

  // 11. Mounts — auth is applied PER MOUNT so the public surface is enumerable: health, /auth/*,
  //    /api/invite/:token (details; accept resolves the cookie itself), /api/identity/events
  //    (signed by the OIDC issuer). `/api/admin/*` is the only tenant-free cross-tenant path
  //    (globalAdminMiddleware); everything else is `authMiddleware`.
  app.route('/api', healthRouter)
  app.route('/auth', authRouter)
  // The OIDC issuer's signed identity events; the signature is the authentication.
  app.route('/api/identity', identityEventsRouter)
  app.use('/api/invite/:token/accept', authRateLimit)
  app.route('/api/invite', inviteRouter)
  // The Worker's stand-in for R2's presigned PUT, handed out when the R2 key pair is not set: the
  // URL's token is its credential, as the signature is R2's, so it is not in the authed table.
  app.route(LOCAL_UPLOAD_PREFIX, localUploadRouter)
  // The MCP server: an OAuth access token is its only credential, resolved by the route itself
  // (never `authMiddleware`, which takes cookies and API keys). Its own CORS, deployment gate and
  // Origin rule are in `routes/mcp.ts`; the global CORS skips it (`middleware/cors.ts`).
  app.route('/mcp', mcpRouter)
  // Its authorization server and discovery documents — public by nature (a client has no
  // credential yet), each step checking what it needs itself; `routes/oauth.ts`.
  app.route('/oauth', oauthRouter)
  app.route('/.well-known', wellKnownRouter)
  app.use('/api/admin/*', globalAdminMiddleware)
  app.route('/api/admin', adminRouter)
  // WebSocket upgrade resolves the cookie itself (no authMiddleware: browsers can't set headers here).
  app.route('/ws', wsRouter)
  // A mount may carry a third element: a feature gate. `requireFeature('x')` 404s
  // `feature_disabled` on every route beneath the prefix, so a surface that ships dark is dark as a
  // WHOLE rather than route by route — declared once here, like auth, instead of remembered in each
  // handler. Core's one gated mount is `/api/knowledge` (`knowledge-facts`); an app adds
  // `['/api/thing', thingRouter, requireFeature('thing')]`.
  // Remember the other doors too: a surface with no nav entry (an analytics cube, a dashboard
  // template, a CLI command) leaks independently of this one.
  // A plugin's PUBLIC mounts — consent callbacks and webhooks a third party calls with no
  // session. Only under `/api/hooks/<plugin id>` (the config test refuses anything else, and refuses
  // an authed mount there), so this line is the whole of the plugin-owned unauthenticated surface.
  // Before the authed table, which never claims `/api/hooks`, so order is belt and braces. Each is
  // rate-limited per IP in its own bucket unless it opts out (`middleware/public-mounts.ts`).
  mountPublicRoutes(app, publicMounts)
  // The vendor's redirect back after a sign-in or an admin consent to an integration: the URL a
  // vendor registers, so a public route beneath the authed mount below. The person is proved by the
  // signed state AND their session; every outcome redirects to Settings (`routes/integrations-callback.ts`).
  app.use('/api/integrations/callback', authRateLimit)
  app.route('/api/integrations/callback', integrationsCallbackRouter)
  // The app as an OAuth client: the metadata document a remote MCP server fetches by its URL, the
  // client id the app signs in with. Public, the same JSON for everyone (`routes/integrations-callback.ts`).
  app.route('/api/integrations/client-metadata.json', integrationsClientMetadataRouter)
  // A vendor's webhook deliveries to a connected integration: public, the signature is the
  // authentication. Its own rate limit (per endpoint and IP), body cap and flag gate run in the
  // service, and every miss is one 404 (`routes/integrations-hooks.ts`).
  app.route('/api/hooks/integrations', integrationsHooksRouter)
  const mounts: readonly (readonly [string, MountedRouter, MiddlewareHandler?, string?])[] = [
    ['/api/me', meRouter],
    ['/api/tenant', tenantRouter],
    ['/api/tenants', tenantsRouter],
    ['/api/members', membersRouter],
    ['/api/groups', groupsRouter],
    ['/api/domain-grants', domainGrantsRouter],
    ['/api/budget-overrides', budgetOverridesRouter],
    ['/api/features', featuresRouter],
    ['/api/invitations', invitationsRouter],
    ['/api/keys', keysRouter],
    ['/api/notifications', notificationsRouter],
    ['/api/activity', activityRouter],
    ['/api/home', homeRouter],
    ['/api/search', searchRouter],
    ['/api/access-requests', accessRequestsRouter],
    ['/api/files', filesRouter],
    ['/api/uploads', uploadsRouter],
    ['/api/ai/config', aiConfigRouter],
    ['/api/ai/prompts', aiPromptsRouter],
    ['/api/ai/usage', aiUsageRouter],
    ['/api/ai/agent-models', aiAgentModelsRouter],
    ['/api/ai/documents', aiDocumentsRouter],
    // Settings → Knowledge. Outside `/api/knowledge`, which is dark while the facts are off.
    ['/api/ai/knowledge', aiKnowledgeRouter],
    // Knowledge facts review (D43): dark unless the tenant has the flag — a 404 `feature_disabled`.
    ['/api/knowledge', knowledgeRouter, requireFeature('knowledge-facts')],
    // Integrations: the overview, installations and connections. Dark unless the deployment ships
    // `integrations`; each service asserts the flag and the ability itself.
    ['/api/integrations', integrationsRouter, requireFeature('integrations')],
    // The MCP server's settings (admin+), dark unless the deployment ships `mcp`.
    ['/api/mcp', mcpSettingsRouter, requireFeature('mcp')],
    // A person's own AI-client connections across organisations — the deployment gate only.
    ['/api/mcp-connections', mcpConnectionsRouter, mcpDeploymentGate],
    ['/api/chat', chatRouter],
    // A protocol surface with its own auth story, mounted beside chat rather than under it: this
    // list is the enumerable auth surface.
    ['/api/agui', aguiRouter],
    ['/api/agents', agentsRouter],
    // The local AI trace store, read by `rocketflare traces` — admin+ (`read Trace`).
    ['/api/traces', tracesRouter],
    // Thumbs on AI answers (member create; admin+ read) and the eval-case export (admin+).
    ['/api/feedback', feedbackRouter],
    ['/api/evals', evalsRouter],
    // Installed plugins, last, so a plugin can never shadow a core prefix — Hono matches in
    // registration order. Each mount gets `authMiddleware` and its own optional gate exactly like a
    // core mount; the convention is `/api/<plugin id>`, and `packages/kit-testkit/checks/config/plugins.test.ts` is what
    // keeps two plugins from claiming the same one.
    // Each carries its unit's id, stamped beside auth so `requestCtx` knows whose role to read.
    ...units.flatMap(p =>
      (p.mounts ?? []).map(([prefix, router, gate]) => [prefix, router, gate, p.id] as const)
    ),
    ...outside.authed,
  ]
  // `${prefix}/*` also matches the prefix itself (Hono), so each middleware is registered once: on
  // both, it ran twice for a request to the mount's own path (the middleware-once kit check).
  for (const [prefix, router, gate, unitId] of mounts) {
    app.use(`${prefix}/*`, authMiddleware)
    if (unitId) {
      app.use(`${prefix}/*`, unitMiddleware(unitId))
      // The unit's door: 404 for a person it is not open to here, or once it is turned off.
      app.use(`${prefix}/*`, unitDoorMiddleware(unitId))
    }
    // After auth, never before: the gate reads `auth.features`, which `authMiddleware` sets.
    if (gate) app.use(`${prefix}/*`, gate)
    // A router may be a loader: loaded on the mount's first request, after the middleware above,
    // and dispatched within this context (`@rocketflare/kit-core/http/lazy-router`).
    mountRouter(app, prefix, router)
  }

  // 12. SPA via Workers Static Assets. Hashed files are served by the assets layer before the
  //     Worker runs; only navigations reach here. Under `not_found_handling =
  //     "single-page-application"` ASSETS returns index.html for client routes itself. Under `"none"`,
  //     which a plugin serving public sites sets, it answers 404 and the shell is fetched here. An
  //     API-shaped path must 404 as JSON.
  const prefixes = apiPrefixes(units)
  app.all('*', async c => {
    const { pathname } = new URL(c.req.url)
    if (isApiPath(prefixes, pathname)) return c.json(notFoundBody(pathname), 404)
    // No ASSETS binding (Vite serves the UI in dev, or a bare `app.request` in tests).
    if (!c.env.ASSETS) return c.text('Not Found', 404)
    const res = await c.env.ASSETS.fetch(c.req.raw)
    if (res.status !== 404 || !isShellNavigation(c.req.raw, pathname)) return res
    return c.env.ASSETS.fetch(new Request(new URL('/', c.req.url), c.req.raw))
  })
  return app
}

/** A browser navigating to a client route, not a request for a file that does not exist. */
function isShellNavigation(req: Request, pathname: string): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false
  const navigating =
    req.headers.get('Sec-Fetch-Mode') === 'navigate' ||
    (req.headers.get('Accept') ?? '').includes('text/html')
  // The bundles are hashed files, and a root-level name with a dot is `/robots.txt`, not a route.
  return (
    navigating && !/^\/(site-)?assets(\/|$)/.test(pathname) && !/^\/[^/]*\.[^/]*$/.test(pathname)
  )
}

function warnUnitGrantScope(units: readonly AppUnit[]): void {
  const findings = unitGrantScope(
    units,
    kit.contracts.units,
    CORE_SUBJECTS,
    kit.contracts.features.FEATURE_KEYS
  )
  for (const finding of findings) console.warn(`[roles] ${describeUnitGrantScope(finding)}`)
}

/**
 * The app's one Hono app over `kit.units`, as the Worker (`worker.ts`, `fetch`) and the tests
 * (`app.request(path, init, env, ctx)`) drive it.
 */
export const app: Hono<AppEnv> = createApp(kit.units)
