/**
 * The Worker half of a plugin: what a plugin contributes to the server and to the UI.
 *
 * Both interfaces are generic over the plugin's `SharedPlugin` so that `jobHandlers`, `agents` and
 * `prompts` are checked for exhaustiveness against the keys that same plugin declared — one
 * plugin's missing handler is a type error in the plugin, not a runtime dispatch failure in the
 * host. The host's side of the same bargain is the merged table's cast: each half is checked where
 * it is declared, and only the join is asserted.
 *
 * **This file names the agent runtime, which is a deletable surface.** `AnyAgentDefinition`,
 * `AgentToolContext` and `AgentForm` all live inside `feature-agents`, so this file is listed in
 * that surface's `registries[]` in `.rocketflare.json`: an adopter who deletes the agent runtime
 * deletes the four fields below too, exactly as they already delete lines from `worker.ts`,
 * `api/index.ts` and `App.tsx`. The alternative — restating a structural agent type here so the
 * seam survives on its own — was rejected because it buys nothing: the real types are what makes
 * `agents: Record<AgentKeyOf<S>, …>` an exhaustiveness check rather than a shape a plugin can get
 * subtly wrong, and a restated one would be a second definition to keep in step.
 */

import type { PromptDefinition } from '@rocketflare/shared/ai/prompts'
import type { UnitBudget } from '@rocketflare/shared/budgets'
import type { DomainAccess } from '@rocketflare/shared/domain-grants'
import type { JobType } from '@rocketflare/shared/jobs'
import type { EffectiveRole } from '@rocketflare/shared/permissions'
import type { AgentKeyOf, JobTypeOf, PromptKeyOf, SharedPlugin } from '@rocketflare/shared/plugins'
import type { Hono, MiddlewareHandler } from 'hono'
import type { ComponentType, LazyExoticComponent } from 'react'
import type { PluginLoginMethodDeclaration } from '../api/auth/plugin-login-methods'
import type { SsoPolicy } from '../api/auth/sso-policy'
import type { EmailHandler } from '../api/email'
import type { JobHandler } from '../api/queues/jobs'
import type { ScheduledTask } from '../api/scheduled'
import type { VisibilityResource } from '../api/services/access'
import type { AccessScope } from '../api/services/access-sql'
import type { AnyAgentDefinition } from '../api/services/agents/registry'
import type { AgentToolContext } from '../api/services/agents/tools'
import type { Tool } from '../api/services/ai/agent-loop'
import type { EventHandler } from '../api/services/events/types'
import type { EntityTypeRegistration } from '../api/services/knowledge/types'
import type { AppBindings, AppEnv } from '../api/types'
import type { AppConfig } from '../config'
import type { Database } from '../db/client'
import type { Tenant } from '../db/schema'
import type { RoleGrant } from '../permissions/abilities'
import type { NavItem } from '../ui/components/SideNav'
import type { TabConfig } from '../ui/components/shared'
import type { NavGuard } from '../ui/hooks/useNavGuard'
import type { AgentForm } from '../ui/pages/agents/forms'
import type { QuickLink } from '../ui/pages/home-links'
import type { PluginUploadTarget } from './api/uploads'

/** One entry of the mount table in `api/index.ts`: prefix, router, optional gate. */
export type PluginMount = readonly [string, Hono<AppEnv>, MiddlewareHandler?]

/**
 * How the host guards one public mount before its router runs. Both are applied by the HOST
 * (`api/index.ts`), never by the plugin's handlers, so every unauthenticated prefix is throttled
 * and size-capped by default.
 */
export interface PluginPublicMountOptions {
  /**
   * Per-IP KV sliding window, its bucket named after the prefix (no two mounts share one).
   * Omitted → `PUBLIC_MOUNT_RATE_LIMIT` (120 / 60 s / IP). `false` turns it off — for a webhook
   * sender with fixed IPs that batches, where the handler's proof of the caller is the gate.
   * A no-op without the `RATE_LIMIT_KV` binding, like every kit rate limit.
   */
  rateLimit?: { max: number; windowSeconds: number } | false
  /**
   * Replaces the global 1 MB body cap for everything beneath this prefix, whatever the content
   * type (JSON, `application/x-www-form-urlencoded`, `application/scim+json`…). At most
   * `MAX_PUBLIC_MOUNT_BODY_BYTES` (10 MB) — the config test refuses more, the host clamps.
   */
  bodyLimitBytes?: number
}

/**
 * One UNAUTHENTICATED mount: prefix, router and optional guards — no gate, because a feature gate
 * reads `auth.features` and there is no auth here. The prefix must be `/api/hooks/<plugin id>` or
 * beneath it; handlers build `publicCtx(c)` and prove who is calling before they touch a row.
 */
export type PluginPublicMount = readonly [string, Hono<AppEnv>, PluginPublicMountOptions?]

export interface PublicSiteFormPath {
  /** Exact path, e.g. `/forms/contact`. POST only. */
  path: string
  /** Own body cap. At most `MAX_PUBLIC_MOUNT_BODY_BYTES`; default 64 KiB. */
  bodyLimitBytes?: number
  /** Per-IP window; own bucket. Default `PUBLIC_MOUNT_RATE_LIMIT`. */
  rateLimit?: { max: number; windowSeconds: number }
}

/** Developer-declared additions to the strict public CSP. Inline script stays banned. */
export interface PublicSiteCsp {
  scriptSrc?: readonly string[]
  frameSrc?: readonly string[]
  imgSrc?: readonly string[]
  connectSrc?: readonly string[]
  /** An origin, or a path of this site (`/submit`), which is pinned to the request's origin. */
  formAction?: readonly string[]
}

/**
 * A public website answered from the Worker on its own hostnames (`api/middleware/public-sites.ts`).
 * The host owns the request's order: cache lookup, rate limit (misses only), router, cache put. It
 * does NOT resolve a tenant, render anything or know what a page is: all of that is the router's.
 */
export interface PublicSitesDeclaration {
  /**
   * Hosts this plugin answers (lowercase, no port). `null` means DORMANT: the plugin's config is
   * bad, so every host other than APP_URL's and loopback gets a plain, uncached 503.
   */
  hosts: (config: AppConfig) => readonly string[] | null
  /**
   * Answers everything on a matching host, so `/api/*`, `/auth/*` and `/ws` never reach core
   * there. On a cacheable request it receives the URL WITHOUT its query string: what is stored is
   * shared by every visitor to that path, so it must not depend on anything one of them sent.
   */
  router: Hono<AppEnv>
  /**
   * CSP additions for a host. Synchronous: it runs on cache hits too. A single page that needs
   * more sets `PUBLIC_SITE_PAGE_CSP_HEADER` on its own response instead; `pathname` is for a path
   * that must get less than the rest of the host, which a per-page addition cannot do.
   */
  csp?: (host: string, config: AppConfig, pathname: string) => PublicSiteCsp
  forms?: readonly PublicSiteFormPath[]
  /** Omitted = no caching. `generation` must not touch Postgres; null = do not cache this request. */
  cache?: {
    generation: (env: AppBindings, config: AppConfig) => Promise<string | null>
    /** A function receives the request's pathname, for a path that may live longer than a page. */
    ttlSeconds: number | ((pathname: string) => number)
    /**
     * Stored separately for each value: a format negotiated from `Accept`, for example. Return
     * `null` for no variant. Keep the set of values small and fixed, because each is its own entry.
     */
    variant?: (request: Request) => string | null
    /**
     * The request headers `variant` reads. A response whose `Vary` names anything else is not
     * stored, nor is any `Vary` on a request with no variant; `Accept-Encoding` is always allowed.
     */
    variantHeaders?: readonly string[]
    /**
     * How long one isolate may reuse the last `generation` it read, in seconds; omitted or 0 = read
     * it on every request. Past that age the memo is still served once more while a fresh read
     * runs in the background (up to `GENERATION_STALE_FACTOR` times the age; older is awaited), so
     * a publish shows within roughly this window. A function receives the config, for a window
     * that only production uses.
     */
    generationMaxAgeSeconds?: number | ((config: AppConfig) => number)
  }
}

/** What `pnpm plugin check` verifies before an install, mirrored from the plugin's manifest. */
export interface PluginRequires {
  /** A semver range over the kit version, e.g. `">=0.5.0 <1.0.0"`. */
  kit?: string
  /** Surface ids that must still be present in the host (`feature-agents`…). */
  surfaces?: readonly string[]
  /** `"knowledge >=1.0.0 <2.0.0"` — id and range in one string; `parseNote` has no maps. */
  plugins?: readonly string[]
}

/** Everything a plugin's `seed` (`pnpm seed`) and `seedDemo` (`pnpm seed --demo`) hooks are given. */
export interface PluginSeedContext {
  /** The seeded tenant (`acme`, or the single tenant). */
  tenantId: string
  ownerId: string
  /**
   * A fixed uuid for a demo row, already namespaced with the plugin's id — so two plugins that
   * both seed `note:1` cannot collide, and re-running the seed adds nothing.
   */
  demoId: (key: string) => string
  log: (line: string) => void
  /**
   * Turn a registered feature flag on (default) or off for one organisation — `tenantId`, or the
   * seeded tenant — as a per-tenant override, the same row `/admin/feature-flags` writes. An
   * unknown key throws. How a plugin behind its own flag shows up after plain `pnpm seed`.
   */
  setFeature: (key: string, enabled?: boolean, tenantId?: string) => Promise<void>
}

export interface ServerPlugin<S extends SharedPlugin = SharedPlugin> {
  shared: S
  requires?: PluginRequires
  /** Spread into the mount table of `api/index.ts`; the prefix is `/api/<id>` by convention. */
  mounts?: readonly PluginMount[]
  /**
   * Routes a third party calls with no session or key — an admin-consent callback, a webhook.
   * Mounted BEFORE the authed mounts and without `authMiddleware`, under
   * `/api/hooks/<id>` only (`tests/config/plugins.test.ts` enforces it), so the unauthenticated
   * surface stays enumerable. Already under `/api`, so no `apiPrefixes` or toml edit is needed.
   */
  publicMounts?: readonly PluginPublicMount[]
  /**
   * Whole websites on hostnames of their own: on a claimed host this router answers every path and
   * core is unreachable. Host claims are checked by `tests/config/plugins.test.ts`
   * (`publicSiteIssues`); at runtime a bad claim is ignored and logged. The host caches, throttles
   * and sets the public CSP (`api/middleware/public-sites.ts`).
   */
  publicSites?: PublicSitesDeclaration
  /**
   * Sign-in methods for the login page, read per request by `GET /auth/methods` (so `cfg` may
   * decide: a dev-only method, one per configured connection). Each button navigates to its
   * `startPath`, which MUST be under this plugin's `/api/hooks/<id>/` (`tests/config/plugins.test.ts`;
   * a stray one is dropped at runtime). The host renders and namespaces them; it does NOT run the
   * flow — the plugin's public route does, and finishes it with `identityFor(c, id).signIn(...)`.
   */
  loginMethods?: (cfg: AppConfig) => readonly PluginLoginMethodDeclaration[]
  /**
   * "SSO required" for the emails one of this plugin's connections claims (a DNS-verified domain):
   * answer `{ required: true, methodId }` — `methodId` one of THIS plugin's `loginMethods(cfg)` ids,
   * where the login page sends the person — or `null` for an address it does not claim. Asked once
   * per sign-in attempt (`api/auth/sso-policy.ts`), never per request, with every installed
   * plugin's policy in parallel: keep it to one indexed lookup on the email's domain.
   *
   * The HOST enforces it on every kit method — the magic-link request (a token-free "use single
   * sign-on" email instead of a link, still 202) and verify, the Google / Microsoft / OIDC callback,
   * dev login — and on every OTHER plugin's `identityFor().signIn`; a claiming plugin's own `signIn`
   * passes. A THROW fails closed for that email (logged), and `BOOTSTRAP_ADMIN_EMAILS` are exempt
   * (break-glass). The host does NOT verify the domain (that is the plugin's proof), revoke sessions
   * that already exist, or apply it to `provisionFor` (SCIM mints no session).
   */
  ssoPolicy?: SsoPolicy
  /**
   * Extra path prefixes the Worker owns, unioned into `API_PREFIXES` — so an unmatched path under
   * one is a JSON 404 rather than `index.html`. Adding one ALSO means adding it to
   * `run_worker_first` in both tomls (`pnpm provision cloudflare` does it from `plugin.json`); the
   * parity test is what catches a forgotten one.
   */
  apiPrefixes?: readonly string[]
  /**
   * `type` → handler, covering EXACTLY the job variants `shared.jobs` declares. Merged into the
   * consumer's dispatch table; each handler gets its own DB client and awaits everything, like the
   * core handlers (there is no `waitUntil` in a queue consumer).
   */
  jobHandlers?: { [T in JobTypeOf<S> & string]: JobHandler<Extract<T, JobType>> }
  /** Agent definitions, one per key in `shared.agentKeys`. */
  agents?: { [K in AgentKeyOf<S> & string]: AnyAgentDefinition }
  /** Prompt registry entries, one per key in `shared.promptKeys`. */
  prompts?: { [K in PromptKeyOf<S> & string]: PromptDefinition }
  /**
   * Tools added beside the built-in knowledge tools, on every surface each tool names
   * (`surfaces`: chat, agents, the MCP server; absent = all — `defineTool` in `@/plugins/api`).
   * Bound to the caller's access scope, so a plugin tool reads what its REQUESTER may read and
   * nothing more. May be async, and may return `[]` — that is how a tool is offered only to the
   * tenants that turned it on (read the plugin's own settings row for `ctx.scope.tenantId`). A
   * builder that throws is logged and skipped, never fatal to the run.
   */
  tools?: (ctx: AgentToolContext) => Tool[] | Promise<Tool[]>
  /**
   * DEPRECATED — renamed {@link ServerPlugin.tools}, same signature. Read only when `tools` is
   * absent, and `pnpm plugin check` warns on it. A later kit release removes it.
   *
   * @deprecated Use `tools`.
   */
  agentTools?: (ctx: AgentToolContext) => Tool[] | Promise<Tool[]>
  /**
   * PLATFORM knowledge sources (`<id>:<kind>`, written with `ingestPlatformDocument`) the kit's
   * `search_knowledge` tool also searches for this reader — chat and every agent run. Unioned
   * across plugins and passed as `platformSources`; a source not namespaced `<id>:` is dropped
   * with a warning, a throw is logged and contributes nothing. May be async and may depend on the
   * scope (`[]` for a tenant without the plugin's feature). The host does NOT make platform
   * documents readable through `get_document` or `list_documents` — those stay tenant-only.
   */
  knowledgeSources?: (scope: AccessScope) => readonly string[] | Promise<readonly string[]>
  /**
   * Knowledge entity types (D43) whose rows extraction may attach facts to — composed with the
   * app's own (`api/services/knowledge/entity-types.ts`) by `knowledgeEntityTypes()`. Each `type`
   * is `<plugin id>.<name>`; fact keys are snake_case and every value schema renders as JSON
   * schema; `table` (optional — without one the type lives only as staging entities) is one of
   * THIS plugin's tables, with `labelColumn` for the default trigram resolver or a `resolve` of its
   * own that filters by `scope.access.tenantId`. A bad registration throws at composition
   * (`tests/config/knowledge-entity-types.test.ts` runs it over the installed set). The host does
   * NOT write a fact into the plugin's columns: applying one is an approved action, never automatic.
   */
  knowledgeEntityTypes?: readonly EntityTypeRegistration[]
  /**
   * Cron expression → tasks, merged into `SCHEDULED_TASKS` (tasks on a cron core already runs
   * are appended after core's). A cron core does NOT run is declared in `plugin.json`
   * `crons`; `pnpm provision cloudflare <env>` writes it into both tomls' `[triggers]`, and the
   * parity check fails a deploy that lacks it.
   */
  scheduledTasks?: Readonly<Record<string, ScheduledTask[]>>
  /**
   * Inbound email (Cloudflare Email Routing → the Worker's `email` handler), merged into
   * `EMAIL_HANDLERS` in `api/email.ts` and matched on the recipient's local part (`receipts` takes
   * `receipts@…` and `receipts+tag@…`; `*` is the catch-all). The host opens the DB client, rejects
   * a message nobody claims and turns a throw into a temporary failure the sender retries; it does
   * NOT parse MIME, resolve a tenant, store the message or check who sent it — all of that is the
   * handler's, which should stay short and enqueue the real work. Routing an address to the Worker
   * is a Cloudflare dashboard (or API) step per zone; nothing here or in a toml declares it.
   */
  emailHandlers?: readonly EmailHandler[]
  /**
   * Subscriptions to plugin events (D42) — this plugin's own or any other installed plugin's,
   * named by `event` and declared in some `SharedPlugin.events`. Each entry gets its OWN queued
   * `event.deliver` job per event (`handler:<id>:<name>`), so one failing handler retries alone.
   * The handler receives the event, re-read from `plugin_events` and re-validated, and the job's
   * context; `eventCtx(ctx)` adapts it to a context BOUND to the event's tenant (`startAgentRun`,
   * `startBoundAgent`, `storage`, `features`, `emit`, `enqueue`). The host does NOT dedupe a
   * redelivery — be idempotent on `event.id` — and acknowledges a 4xx refusal rather than retrying
   * it. `tests/config/plugins.test.ts` refuses an undeclared event and a duplicated `name`.
   */
  eventHandlers?: readonly EventHandler[]
  /**
   * Feature keys this plugin's own CONFIG switches on for the deployment, unioned with
   * `FEATURES_ENABLED`, so an `environmentGated` flag can follow a plugin's vars rather than need a
   * second, drifting var of its own. Pure, and it must not read the database: it runs on every
   * request's auth path. The flag's rollout state still decides per tenant.
   */
  deploymentFeatures?: (config: AppConfig) => readonly string[]
  /** Per-role CASL rules, applied after the core matrix — additive, never a replacement. */
  grants?: Partial<Record<EffectiveRole, RoleGrant>>
  /**
   * Kinds of file people upload STRAIGHT to storage — never through the Worker. Each is a target
   * of `POST /api/uploads` (`id` `<plugin id>.<name>`; `tests/config/plugins.test.ts` refuses any
   * other, a duplicate, and a `maxBytes` that is not a positive integer): the host checks its
   * required `permission`, presigns the `PUT`, enforces `maxBytes` / `contentTypes` and the key
   * rule (under `tenants/<tenantId>/<id>/`, naming the upload id), and calls `prepare` before and
   * `confirm` after the bytes arrive (`@/plugins/api` `PluginUploadTarget`). Its own bucket needs
   * its binding in BOTH tomls and in the R2 API token's scope; omitted, it is `FILES`.
   */
  uploadTargets?: readonly PluginUploadTarget[]
  /**
   * @deprecated — declare an `uploadTargets` entry instead; kept so a plugin's multipart upload
   * route keeps working until it moves. Prefixes where a NON-JSON body (a multipart file) gets
   * `MAX_UPLOAD_PATH_BODY_BYTES` (10 MB + 64 KB) instead of the global 1 MB; a JSON body beneath
   * one keeps the 1 MB cap. Each must be under `/api/<id>/` (`tests/config/plugins.test.ts`), and
   * its route mounts its own `bodyLimit` at the file size it takes.
   */
  uploadPaths?: readonly string[]
  /**
   * @deprecated — declare an `uploadTargets` entry instead. EXACT paths whose non-JSON body may
   * exceed the `uploadPaths` cap: `{ '/api/<id>/upload': bytes }`, each at most
   * `MAX_PLUGIN_UPLOAD_LIMIT_BYTES` (50 MiB; the host clamps and `tests/config/plugins.test.ts`
   * refuses more), under `/api/<id>/`. Checked first, for that path alone; a JSON body there keeps
   * 1 MB. The route still mounts its own `bodyLimit` and checks each file; the Worker holds the
   * body in memory.
   */
  uploadLimits?: Readonly<Record<string, number>>
  /** Plugin tables with no `tenant_id`, unioned into `RLS_EXCLUDED_TABLES` with a reason each. */
  rlsExcludedTables?: readonly string[]
  /**
   * Source files the cross-tenant allow-list scan may skip, keyed the way that test keys its own:
   * a path relative to `apps/web/` (`src/plugins/<id>/…`) mapped to the REASON it is correct.
   */
  unscopedAllowlist?: Readonly<Record<string, string>>
  /** Rows of this plugin that a group may restrict. Read by `services/access.ts`. */
  visibilityResources?: readonly VisibilityResource[]
  hooks?: {
    /**
     * Post-commit, best-effort, per plugin try/caught — exactly like the core hooks.
     *
     * `features` is the set this DEPLOYMENT ships, passed because a plugin that seeds rows
     * for a gated surface must not seed them where the surface does not exist: a hook that CREATES
     * rows is the sharpest feature door there is, and it has no nav entry to hide behind.
     */
    onTenantCreated?: (
      db: Database,
      tenant: Tenant,
      userId: string,
      features: readonly string[]
    ) => Promise<void>
    /**
     * A tenant has been deleted: drop whatever of its state lives OUTSIDE Postgres. Run from the
     * `tenant.purge` job, per plugin, each in its own try/catch — post-commit, idempotent and
     * best-effort, exactly like `onTenantCreated`. There is no `Tenant` to hand over: the row and
     * everything `tenantRef()` cascades from it are already gone, which is why this takes the id.
     *
     * A plugin's TABLES need nothing here — the cascade took them. What needs this is R2 objects
     * (core purges its own `tenants/<id>/` prefix), KV keys and Durable Object state.
     *
     * **Durable Object state is purgeable only because instance names are derived.** There is no
     * API that enumerates the instances of a namespace, so state is reachable only where the KEYS
     * are known: derive every instance name from the tenant id, keep the set FINITE, and loop the
     * names this plugin DECLARES rather than trying to discover instances. `NotificationsHub` is
     * already that shape — `idFromName(tenantId)`, one instance per tenant — and a plugin that
     * wants one DO per row cannot be purged under this rule. The escape hatch for that case is a
     * purge-intent ledger: a table carrying `tenant_id` with NO foreign key, so it survives the
     * cascade and still names the rows to visit (`access_requests.requested_tenant_id` and
     * `user_sessions.selected_tenant_id` are the precedent for a tenant reference that outlives the
     * tenant). It is **deferred until somebody needs it** and deliberately not built.
     *
     * `env` is here for exactly those bindings; a plugin reaches its own KV or DO namespace
     * through it, never through a module-level global.
     */
    onTenantDeleted?: (db: Database, tenantId: string, env: AppBindings) => Promise<void>
    /** Awaited BEFORE the cascade, rows intact; a throw or timeout blocks, a refusal is a 409. */
    onTenantDeleting?: (
      db: Database,
      tenant: Tenant,
      env: AppBindings
      // biome-ignore lint/suspicious/noConfusingVoidType: a hook with nothing to refuse returns nothing
    ) => Promise<TenantDeletionRefusal | void>
    /**
     * A global admin suspended (`'suspended'`) or reactivated (`'active'`) a tenant. Run after the
     * status update has committed, per plugin, each in its own try/catch — best-effort like the
     * other two, with a failure logged as a warning and swallowed, so the admin's action stands.
     *
     * For a plugin that caches or serves the tenant's content where the auth middleware does not
     * look — a public page, an edge cache, a KV copy — and must stop serving it, or start again.
     * Idempotent: it may hear the same status twice.
     */
    onTenantStatusChanged?: (
      db: Database,
      tenantId: string,
      status: 'active' | 'suspended',
      env: AppBindings
    ) => Promise<void>
    /**
     * THIS unit was switched off (`enabled: false`) or back on (`true`) for one organisation in
     * Settings → Domains (`PATCH /api/domain-grants/:domain`). Run after the change has committed,
     * in `waitUntil`, only when the switch actually moved — best-effort like the others, a failure
     * logged as a warning and swallowed, so the admin's change stands. Idempotent: it may hear the
     * same state twice.
     *
     * For a unit that serves the organisation's content where the doors do not look — its own
     * edge or KV copy of a page, a CDN, a search index another service reads — and must drop it
     * (or warm it again). The kit's own public-site cache needs nothing here: the switch is part
     * of its key (`api/services/public-site-switch.ts`).
     */
    onUnitToggled?: (
      db: Database,
      tenantId: string,
      enabled: boolean,
      env: AppBindings
    ) => Promise<void>
    /**
     * Every `pnpm seed` (with or without `--demo`), after the core accounts and before any demo
     * data: reference data the plugin needs to be usable at all (rooms, rates, a default
     * catalogue) and the per-organisation flag that shows it (`ctx.setFeature`). Idempotent —
     * fixed ids (`ctx.demoId`) + `onConflictDoNothing` — because the seed is re-run freely.
     */
    seed?: (db: Database, ctx: PluginSeedContext) => Promise<void>
    /** `pnpm seed --demo`, after the core block. Fixed ids + `onConflictDoNothing`. */
    seedDemo?: (db: Database, ctx: PluginSeedContext) => Promise<void>
  }
  /**
   * Cross-plugin registries: the analytics plugin reads `extensions.cubes` and
   * friends from every installed plugin and narrows them with zod, failing loudly on anything it
   * cannot parse. `unknown[]` at the core boundary is the point — the host stays ignorant of what
   * any plugin means by a "cube".
   */
  extensions?: Readonly<Record<string, readonly unknown[]>>
}

/** A unit's deliberate "this organisation is never deleted", shown to the caller as the 409. */
export interface TenantDeletionRefusal {
  refuse: string
}

export type PluginRouteTier = 'shell' | 'noTenant' | 'public' | 'workspace'

export interface PluginRoute {
  /** A path under the tier's router — `/approvals`, `/approvals/:id`. */
  path: string
  /**
   * `lazy(() => import('./ui/pages/Something'))` and nothing else. A plugin's pages must not ride
   * in the main bundle, and `tests/config/plugins.test.ts` checks the source for it.
   */
  Component: LazyExoticComponent<ComponentType>
  /** The SAME guard its nav item uses, so a link never points at a page its reader cannot open. */
  guard?: NavGuard
  /**
   * Default `shell` — inside `Layout`, signed in with a tenant. `workspace` is the same, for a
   * page that wants the whole space: the nav collapses to its icon rail, `<main>` has no padding
   * and the page fills the viewport under the header (`h-full`), scrolling only its own panes.
   */
  tier?: PluginRouteTier
}

/** Where in the top bar a plugin header item sits. */
export type PluginHeaderPlacement = 'center' | 'end'

/**
 * One item in the app's top bar — a search box, a help button. Rendered by the shell inside
 * `Layout` for every signed-in page with a tenant, behind `guard`, inside its OWN `Suspense`
 * (fallback: nothing) and error boundary (fallback: nothing, logged), so a slow or crashing item
 * never takes the header down with it.
 *
 * The host does NOT reserve space, de-duplicate or collapse items on a narrow screen: the header is
 * one row at every width, so an item is a compact control (an icon button below `sm`, say) and
 * anything big it opens — a palette, a drawer — is its own lazy chunk loaded on first use.
 */
export interface PluginHeaderItem {
  /** Unique within the plugin; the React key is `<plugin id>:<id>`. */
  id: string
  /** `lazy(() => import('./ui/header/X'))` and nothing else, exactly like a route's `Component`. */
  Component: LazyExoticComponent<ComponentType>
  /** The same guard semantics as a nav item or route (`useNavGuard`); hidden when it fails. */
  guard?: NavGuard
  /** Ascending, default 0; ties break on plugin id, then item id — so the order never depends on install order. */
  order?: number
  /**
   * Default `end`: the right-hand cluster, before the kit's own widgets (status, bell, user
   * menu). `center`: the flexible middle of the bar, where a search box goes.
   */
  placement?: PluginHeaderPlacement
}

/**
 * One card in Home's "what needs doing" section (`UiPlugin.homeCards`): something the reader is
 * asked to act on — approvals waiting, an inbox to triage. The host sorts, guards and isolates
 * each card (`PluginHomeCards`: its own `Suspense` and error boundary); a card with nothing to ask
 * renders `null`. Lazy, like a header item, so Home's eager chunk carries none of its code.
 */
export interface PluginHomeCard {
  /** Unique within the plugin; the React key is `<plugin id>:<id>`. */
  id: string
  /** `lazy(() => import('./ui/home/X'))` and nothing else, exactly like a route's `Component`. */
  Component: LazyExoticComponent<ComponentType>
  /** The same guard semantics as a nav item or route (`useNavGuard`); hidden when it fails. */
  guard?: NavGuard
  /** Ascending, default 0; ties break on plugin id, then card id — never on install order. */
  order?: number
}

/** One plugin settings tab: a `TabConfig`, plus the guard the host checks before showing it. */
export interface PluginSettingsTab extends TabConfig {
  /** The same guard semantics as a nav item or route (`useNavGuard`); hidden when it fails. */
  guard?: NavGuard
}

/** A nav group, placed relative to a named core group ("Organisation" by default). */
export interface PluginNavGroup {
  label?: string
  /** Insert before the core group with this label; appended when the label is not found. */
  before?: string
  items: NavItem[]
}

export interface UiPlugin<S extends SharedPlugin = SharedPlugin> {
  shared: S
  routes: readonly PluginRoute[]
  nav?: readonly PluginNavGroup[]
  /**
   * Extra `/settings?tab=` tabs, appended after the core tabs. `can` is the caller's ability. A
   * tab's `guard` is the same `NavGuard` a nav item or route takes, checked by the host with
   * `useNavGuard` — `{ feature: 'x' }` hides the tab in an organisation without the feature, which
   * `can` alone cannot do (a plugin's grants hold in every organisation).
   */
  settingsTabs?: (ctx: { can: (action: string, subject: string) => boolean }) => PluginSettingsTab[]
  /**
   * Quick links for the Home page, merged AHEAD of the core links. A feature somebody reaches
   * from Home is one they were told about; a plugin that only adds a nav item is one they have to
   * find. Each link carries the SAME guard object as its route, so Home can never offer a door the
   * page refuses — `useNavGuard` filters these exactly as it filters the nav.
   *
   * The host does NOT de-duplicate or re-order: two plugins offering the same `to` show twice.
   */
  homeLinks?: readonly QuickLink[]
  /**
   * Cards for Home's "what needs doing" section, above the quick links (`PluginHomeCard`): merged
   * across plugins, ordered by `order` then plugin id, each behind its guard, `Suspense` and error
   * boundary (`PluginHomeCards`).
   */
  homeCards?: readonly PluginHomeCard[]
  /**
   * Top-bar items (`PluginHeaderItem`): merged across plugins, ordered by `order` then plugin id,
   * rendered by `PluginHeaderSlot` in `Layout`'s `headerCenter` / `headerEnd`.
   */
  header?: readonly PluginHeaderItem[]
  /** Families merged into `queryKeys`; every root must start with `<id>:`. */
  queryKeys?: Readonly<Record<string, unknown>>
  /**
   * `AGENT_FORMS` entries for the agents this plugin registers. Optional per agent: `formFor`
   * falls back to a form generated from the agent's own JSON Schema, then to a JSON textarea.
   */
  agentForms?: Readonly<Partial<Record<AgentKeyOf<S> & string, AgentForm>>>
  /**
   * Cross-plugin registries for the browser, the UI twin of `ServerPlugin.extensions`: another
   * plugin reads every installed plugin's entries under a key with `uiExtensions(key)` (from
   * `@/plugins/api/ui`) and narrows them with its own schema. Keys are the OWNING plugin's
   * (`global-search.commands`), so a contributor names it without importing that plugin. This
   * object ships in the main bundle: plain data only, never a component.
   */
  extensions?: Readonly<Record<string, readonly unknown[]>>
}

/** The element type of the barrels — a plugin whose shared half is not narrowed. */
export type AnyServerPlugin = ServerPlugin<SharedPlugin>
export type AnyUiPlugin = UiPlugin<SharedPlugin>

// ---- App domains: the other kind of unit ---------------------------------------------------------

export type { UnitKind } from '@rocketflare/shared/plugins'

/**
 * The `ServerPlugin` slots an app domain may fill. The same shapes, so every registry reads a domain
 * exactly as it reads a plugin.
 *
 * Left out on purpose: `requires` (a domain is not installed into anything); the identity slots
 * (`loginMethods`, `ssoPolicy`), which are capabilities another app would want, so a plugin's;
 * `apiPrefixes` and `publicSites`, which need a toml edit that `pnpm provision` makes from a plugin
 * manifest a domain does not have; and the deprecated `agentTools`, `uploadPaths` and
 * `uploadLimits`, which are not offered to new code.
 */
export type DomainServerSlots<S extends SharedPlugin = SharedPlugin> = Omit<
  ServerPlugin<S>,
  | 'shared'
  | 'requires'
  | 'loginMethods'
  | 'ssoPolicy'
  | 'publicSites'
  | 'apiPrefixes'
  | 'agentTools'
  | 'uploadPaths'
  | 'uploadLimits'
>

/** What `defineDomain` takes: the domain's id and contracts, its edges, and its slots. */
export interface DomainDefinition<S extends SharedPlugin = SharedPlugin>
  extends DomainServerSlots<S> {
  /**
   * The unit id: the same id as `shared.id`, and the directory name of all three trees (`apps/web/src/<id>/`,
   * `packages/shared/src/<id>/`, `apps/cli/src/<id>/`).
   */
  id: S['id']
  shared: S
  /**
   * The domains and installed plugins this one reads from or writes through — a declared data
   * flow, not a version. An import from another domain's `public.ts` needs its id here (the gate
   * fails without it); an import of a plugin's published entries should name the plugin (a
   * warning without it), so Settings → Domains shows the flow and turning the plugin off names
   * this domain. A cycle, itself or an unknown id fails the gate. Written as a literal array, like
   * `tablePrefix` and `tables`: the boundary check reads all three from source.
   */
  dependsOn?: readonly string[]
  /**
   * The table namespace, when it is not the default `<first hyphen-separated segment of the id>_`
   * (an existing copy's tables are often unprefixed). Every table the domain defines must start
   * with it.
   */
  tablePrefix?: string
  /** An exact allow-list of table names instead of a prefix. Wins over `tablePrefix`. */
  tables?: readonly string[]
  /**
   * Who may open the domain in an organisation that has not chosen: `tenant` (the default) —
   * everyone; `groups` — only members of groups granted a role in it, and the organisation's
   * admins. An admin changes it per organisation in Settings → Domains; a stored choice wins.
   */
  access?: DomainAccess
  /**
   * The domain's ceilings per tenant: what all its runs and its `streamChat` may spend per UTC day
   * (`dailyCostUsd`) and how many of its runs may be active at once (`maxActiveRuns`). Unset = no
   * domain-level cap. A tenant admin may lower either (`budget_overrides`), never raise it; the
   * tenant's own caps still apply above it.
   */
  budget?: UnitBudget
}

/** A domain as the registries see it: a `ServerPlugin`-shaped unit with its id and kind. */
export interface ServerDomain<S extends SharedPlugin = SharedPlugin> extends ServerPlugin<S> {
  readonly id: string
  readonly kind: 'domain'
  readonly dependsOn: readonly string[]
  readonly access?: DomainAccess
  readonly budget?: UnitBudget
}

/** The UI half of a domain: `UiPlugin`'s slots, with the id written beside them. */
export interface DomainUiDefinition<S extends SharedPlugin = SharedPlugin>
  extends Omit<UiPlugin<S>, 'shared'> {
  id: S['id']
  shared: S
}

export interface UiDomain<S extends SharedPlugin = SharedPlugin> extends UiPlugin<S> {
  readonly id: string
  readonly kind: 'domain'
}

/**
 * One entry of the unit list every server registry iterates (`apps/web/src/units/server.ts`): an
 * installed plugin or an app domain, with `id` and `kind` beside the slots.
 */
export type ServerUnit = AnyServerPlugin & {
  readonly id: string
  readonly kind: 'plugin' | 'domain'
  readonly dependsOn?: readonly string[]
  /** A domain's declared default access mode (`defineDomain({ access })`); a plugin has none. */
  readonly access?: DomainAccess
  /** A domain's declared ceilings (`defineDomain({ budget })`); a plugin declares none. */
  readonly budget?: UnitBudget
}

/** The UI twin of `ServerUnit` (`apps/web/src/units/ui.ts`). */
export type UiUnit = AnyUiPlugin & { readonly id: string; readonly kind: 'plugin' | 'domain' }

export type AnyServerDomain = ServerDomain<SharedPlugin>
export type AnyUiDomain = UiDomain<SharedPlugin>
