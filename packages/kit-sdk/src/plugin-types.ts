/**
 * The Worker half of a plugin: what a plugin contributes to the server and to the UI.
 *
 * Both interfaces are generic over the plugin's `SharedPlugin` so that `jobHandlers`, `agents` and
 * `prompts` are checked for exhaustiveness against the keys that same plugin declared — one
 * plugin's missing handler is a type error in the plugin, not a runtime dispatch failure in the
 * host. The host's side of the same bargain is the merged table's cast: each half is checked where
 * it is declared, and only the join is asserted.
 *
 * **This file names the agent runtime.** `AnyAgentDefinition`, `AgentToolContext` and `AgentForm`
 * are the runtime's real types, and the runtime is the kit's whether or not an app runs agents (the
 * `feature-agents` surface is its pages, routes and the agents unit's line in `src/kit.ts`). The
 * alternative — restating a structural agent type here so the seam survives on its own — was
 * rejected because it buys nothing: the real types are what makes
 * `agents: Record<AgentKeyOf<S>, …>` an exhaustiveness check rather than a shape a plugin can get
 * subtly wrong, and a restated one would be a second definition to keep in step.
 */

import type { AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import type { EntityTypeRegistration } from '@rocketflare/kit-ai/knowledge/facts/types'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { ChatContextDefinition } from '@rocketflare/kit-ai/tool-loop/internal/context'
import type { UnitPromptDefinition } from '@rocketflare/kit-contracts/ai/prompts'
import type { UnitBudget } from '@rocketflare/kit-contracts/budgets'
import type { McpPromptDef } from '@rocketflare/kit-contracts/mcp'
import type { DomainAccess } from '@rocketflare/kit-contracts/org/domain-grants'
import type {
  AgentKeyOf,
  JobTypeOf,
  PromptKeyOf,
  SharedPlugin,
} from '@rocketflare/kit-contracts/plugins/types'
import type { JobType } from '@rocketflare/kit-contracts/registry/jobs'
import type { EffectiveRole } from '@rocketflare/kit-contracts/registry/permissions'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { AppConfig } from '@rocketflare/kit-core/config/registry'
import type { Database } from '@rocketflare/kit-core/db/client'
import type { EventHandler } from '@rocketflare/kit-core/events/internal/types'
import type { MountedRouter } from '@rocketflare/kit-core/http/lazy-router'
import type {
  PluginPublicMount,
  PublicSitesDeclaration,
} from '@rocketflare/kit-core/http/middleware/internal/public-types'
import type { CspSources } from '@rocketflare/kit-core/http/middleware/security-headers'
import type { UnitOutsideMount } from '@rocketflare/kit-core/http/outside-mounts'
import type { PluginLoginMethodDeclaration } from '@rocketflare/kit-core/identity/sign-in/internal/plugin-login-methods'
import type { NativeSignInApp } from '@rocketflare/kit-core/identity/sign-in/native-apps'
import type { SsoPolicy } from '@rocketflare/kit-core/identity/sign-in/sso-policy'
import type { JobHandler } from '@rocketflare/kit-core/jobs/internal/consumer'
import type { ScheduledTask } from '@rocketflare/kit-core/jobs/internal/scheduled'
import type { RoleGrant } from '@rocketflare/kit-core/permissions/internal/abilities'
import type { VisibilityResource } from '@rocketflare/kit-core/permissions/internal/access'
import type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access-sql'
import type { Tenant } from '@rocketflare/kit-core/schema'
import type { SearchList } from '@rocketflare/kit-core/search/search'
import type {
  AfterCommitContext,
  ExternalMemberAdmitted,
  MembershipEnded,
  PersonAttributes,
  TenantDeletionRefusal,
  TenantSuspendedContext,
} from '@rocketflare/kit-core/units/units'
import type { IntegrationDefinition } from '@rocketflare/kit-integrations/define'
import type { AgentForm } from '@rocketflare/kit-ui/components/agents/forms/types'
import type { AgentOutput } from '@rocketflare/kit-ui/components/agents/outputs/types'
import type {
  ChatCards,
  PluginHeaderItem,
  PluginHomeCard,
  PluginSettingsTab,
  QuickLink,
  SlotCode,
  UnitSection,
  UserMenuLink,
} from '@rocketflare/kit-ui/components/plugins/plugin-slots'
import type { NavGuard } from '@rocketflare/kit-ui/hooks/useNavGuard'
import type { NavBadgeSource, PluginNavGroup } from '@rocketflare/kit-ui/navigation/nav-config'
import type { NotificationLinks } from '@rocketflare/kit-ui/navigation/notificationLink'
import type { MiddlewareHandler } from 'hono'
import type { AgentToolContext } from './ai'
import type { EmailHandler } from './email'
import type { PluginContext } from './types'
import type { PluginUploadTarget } from './uploads'

// The public-surface slot types are kit-core's
// (`@rocketflare/kit-core/http/middleware/internal/public-types`), so the middleware that serves
// them names no plugin type; a plugin imports them from here, as ever.
// A mount's router may be a loader (`RouterLoader`), loaded on first use.
export type { MountedRouter, RouterLoader } from '@rocketflare/kit-core/http/lazy-router'
export type {
  PluginPublicMount,
  PluginPublicMountOptions,
  PublicSiteCsp,
  PublicSiteFormPath,
  PublicSitesDeclaration,
  PublicSiteVisitors,
  VisitorMail,
  VisitorMailContent,
  VisitorPage,
  VisitorPageColors,
  VisitorPageContent,
  VisitorPageContext,
  VisitorPageFont,
  VisitorSiteContext,
} from '@rocketflare/kit-core/http/middleware/internal/public-types'
// An outside mount (`ServerPlugin.outsideMounts`) is kit-core's too: the host splits it into its
// two mount tables (`@rocketflare/kit-core/http/outside-mounts`).
export type {
  AuthedOutsideMount,
  PublicOutsideMount,
  UnitOutsideMount,
} from '@rocketflare/kit-core/http/outside-mounts'
export type { NativeSignInApp } from '@rocketflare/kit-core/identity/sign-in/native-apps'
export type {
  AfterCommitContext,
  ExternalMemberAdmitted,
  ExternalPerson,
  MembershipEnded,
  PersonAttributes,
  TenantDeletionRefusal,
  TenantSuspendedContext,
} from '@rocketflare/kit-core/units/units'
// The UI slot types are kit-ui's, declared where the code that renders them reads them (the header
// item, Home card and link and settings tab in `plugin-slots.ts`, the nav group in the nav model),
// so rendering them names no plugin type.
export type {
  ChatCardContext,
  ChatCardProps,
  ChatCards,
  PluginHeaderItem,
  PluginHeaderPlacement,
  PluginHomeCard,
  PluginSettingsTab,
  UnitSection,
  UnitSectionProps,
  UserMenuLink,
} from '@rocketflare/kit-ui/components/plugins/plugin-slots'
export type { NavBadgeSource, PluginNavGroup } from '@rocketflare/kit-ui/navigation/nav-config'
export type {
  NotificationLinkFn,
  NotificationLinks,
} from '@rocketflare/kit-ui/navigation/notificationLink'

/**
 * One entry of the mount table in `api/index.ts`: prefix, router, optional gate. The router may be
 * a loader (`() => import('./api/routes').then(m => m.router)`): it is loaded on the first request
 * under the prefix and dispatched within the same context (`@rocketflare/kit-core/http/lazy-router`).
 */
export type PluginMount = readonly [string, MountedRouter, MiddlewareHandler?]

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
   * The app's units (`kit.units`): what a seed that reads a registry other units fill passes to
   * `extensions(ctx, key)`.
   */
  units: PluginContext['units']
  /**
   * Turn a registered feature flag on (default) or off for one organisation — `tenantId`, or the
   * seeded tenant — as a per-tenant override, the same row `/admin/feature-flags` writes. An
   * unknown key throws. How a plugin behind its own flag shows up after plain `pnpm seed`.
   */
  setFeature: (key: string, enabled?: boolean, tenantId?: string) => Promise<void>
}

export interface ServerPlugin<S extends SharedPlugin = SharedPlugin> {
  /** The unit's contracts half (`SharedPlugin`): its id, label, jobs, events, flags and subjects. */
  shared: S
  /** The kit release, surfaces and other plugins this one needs. */
  requires?: PluginRequires
  /** Spread into the mount table of `api/index.ts`; the prefix is `/api/<id>` by convention. */
  mounts?: readonly PluginMount[]
  /**
   * Headers set on every app response the Worker answers (API, auth, the SPA shell it serves),
   * when the response does not already carry one of that name — never on a public site host's,
   * a WebSocket upgrade, or a static file the asset layer answers before the Worker runs. A name
   * the kit owns (its security headers, cookies, CORS, caching, framing) is refused when the app
   * is built, naming the header and the unit; so is a name two sources set.
   */
  responseHeaders?: Readonly<Record<string, string>>
  /**
   * https origins added to the kit's content security policy, by directive (`scriptSrc`,
   * `styleSrc`, `imgSrc`, `fontSrc`, `connectSrc`, `frameSrc`): a payment provider's script and
   * frames, say. On every app response the Worker answers (the policy is page-wide, not the unit's
   * pages alone), never a public site's. Each is `https://host[:port]`: a keyword
   * (`'unsafe-inline'`, a nonce, a hash), a wildcard, `data:`, `blob:`, `http:`, a path, or a
   * source the app or another unit also names is refused when the app is built, naming the unit.
   */
  cspSources?: CspSources
  /**
   * Routes a third party calls with no session or key — an admin-consent callback, a webhook.
   * Mounted BEFORE the authed mounts and without `authMiddleware`, under
   * `/api/hooks/<id>` only (`packages/kit-testkit/checks/config/plugins.test.ts` enforces it), so the unauthenticated
   * surface stays enumerable. Already under `/api`, so no `apiPrefixes` or toml edit is needed.
   */
  publicMounts?: readonly PluginPublicMount[]
  /**
   * Routes at an exact path below `/api` OUTSIDE the unit's own `/api/<id>` and `/api/hooks/<id>`,
   * each declared with a `reason`: a third-party webhook whose URL the vendor's console fixes, a
   * path an older client still calls. `access: 'public'` is mounted with the public mounts (the
   * host's rate limit and body cap, `publicCtx`); `access: 'authed'` with the authed ones (auth,
   * the unit's door and kill switch, its optional `gate`). The app refuses one overlapping a kit
   * route, another unit's prefix or another outside path when it is built, and `pnpm plugin check`
   * lists each as a warning (`@rocketflare/kit-core/http/outside-mounts`).
   */
  outsideMounts?: readonly UnitOutsideMount[]
  /**
   * Whole websites on hostnames of their own: on a claimed host this router answers every path and
   * core is unreachable. Host claims are checked by `packages/kit-testkit/checks/config/plugins.test.ts`
   * (`publicSiteIssues`); at runtime a bad claim is ignored and logged. The host caches, throttles
   * and sets the public CSP (`@rocketflare/kit-core/http/middleware/public-sites`).
   */
  publicSites?: PublicSitesDeclaration
  /**
   * What this plugin knows of an external person that pages and queries scope by (the outside
   * organisation they belong to, say), by external role: each key is one of this plugin's own
   * `shared.roles`. Asked once for each request a public site answers as that person, and never for
   * staff, whoever's site it is; the answer is `publicCtx(c).visitor.attrs`. It reaches no ability.
   *
   * It costs every signed-in page view: keep it to one indexed query, on `ctx.db`, which is limited to
   * `person.tenantId`; name that tenant all the same. Answer `{}` for somebody the plugin no longer
   * lets in, and have pages treat a missing attribute as no access. A throw refuses the request
   * (503): a page is never rendered with attributes nobody could read.
   */
  personAttributes?: Readonly<Record<string, PersonAttributes>>
  /**
   * Sign-in methods for the login page, read per request by `GET /auth/methods` (so `cfg` may
   * decide: a dev-only method, one per configured connection). Each button navigates to its
   * `startPath`, which MUST be under this plugin's `/api/hooks/<id>/` (`packages/kit-testkit/checks/config/plugins.test.ts`;
   * a stray one is dropped at runtime). The host renders and namespaces them; it does NOT run the
   * flow — the plugin's public route does, and finishes it with `identityFor(c, id).signIn(...)`.
   */
  loginMethods?: (cfg: AppConfig) => readonly PluginLoginMethodDeclaration[]
  /**
   * Phone or desktop apps that sign a person in through the system browser and get an ordinary
   * session (`/auth/native`). `redirectUri` is where the browser hands back a one-time code: an https
   * app link, a scheme of the app's own (`acme://auth`), or `http://127.0.0.1/<path>`, any port, for a
   * desktop app. It is matched exactly. Prefer an app link on a phone: another app can claim the
   * others (`NativeSignInApp`). `name` is what the page that asks the person calls the app.
   * `developmentOnly` counts only where `APP_ENV` is set to `development`. A redirect that could run
   * code, leave the device in the clear or belong to two apps stops the app when it is built. With
   * none declared the routes answer 404. Turned off for an organisation, the unit's apps sign nobody
   * in there.
   */
  nativeSignIn?: readonly NativeSignInApp[]
  /**
   * "SSO required" for the emails one of this plugin's connections claims (a DNS-verified domain):
   * answer `{ required: true, methodId }` — `methodId` one of THIS plugin's `loginMethods(cfg)` ids,
   * where the login page sends the person — or `null` for an address it does not claim. Asked once
   * per sign-in attempt (`@rocketflare/kit-core/identity/sign-in/sso-policy`), never per request,
   * with every installed plugin's policy in parallel: keep it to one indexed lookup on the email's
   * domain.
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
  prompts?: { [K in PromptKeyOf<S> & string]: UnitPromptDefinition }
  /**
   * Tools added beside the built-in knowledge tools, on every surface each tool names
   * (`surfaces`: chat, agents, the MCP server; absent = all — `defineTool` in `@rocketflare/kit-sdk/ai`).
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
   * One sentence saying what this unit's records in the knowledge base are and which questions
   * they answer: "Leases for each property this organisation manages: rent, dates, break clauses,
   * tenants." Whenever chat or an agent run is offered `search_knowledge`, the kit appends the
   * sentences of the units the reader may open to the system prompt (as the search tool's
   * `promptHint`), so the model knows when the organisation's documents can answer. A unit turned
   * off, or closed to the reader, adds nothing. Paid for on every turn that offers search: keep it
   * to one sentence.
   */
  knowledgeDescription?: string
  /**
   * MCP prompts the kit's MCP server serves (`prompts/list`, `prompts/get`): reusable instructions
   * a client shows as slash commands, each rendering ONE user message from the arguments the
   * person typed. Listed only while the unit is open to the caller and, with a `guard`, only to a
   * caller whose abilities allow it. A name another unit's prompt already has, or one that is not
   * an `MCP_TOOL_NAME_PATTERN` name, stops the app when it is built. Not offered to chat or agents.
   */
  mcpPrompts?: readonly McpPromptDef[]
  /**
   * What a chat on a page may be about (`defineChatContext`): a record, a document, a page being
   * edited, with the tools its assistant has there. Any page then renders
   * `<ChatPanel context={{ kind: '<id>.<name>', ref }} />` (`@rocketflare/kit-sdk/ui-chat`).
   */
  chatContexts?: readonly ChatContextDefinition[]
  /**
   * A sentence or two the kit's MCP server adds to its instructions (what a client's model reads
   * on connecting) while the unit is open to the caller: where to start, which tool to read first.
   * Never data, a secret or a brand. Not offered to chat or agents.
   */
  mcpInstructions?: string
  /**
   * Knowledge entity types whose rows extraction may attach facts to — composed with every
   * other unit's by `knowledgeEntityTypes()`. Each `type` is `<unit id>.<name>` (a bare name is
   * refused); fact keys are snake_case and every value schema renders as JSON
   * schema; `table` (optional — without one the type lives only as staging entities) is one of
   * THIS plugin's tables, with `labelColumn` for the default trigram resolver or a `resolve` of its
   * own that filters by `scope.access.tenantId`. A bad registration throws at composition
   * (`packages/kit-ai/tests/config/knowledge-entity-types.test.ts` runs it over the installed set). The host does
   * NOT write a fact into the plugin's columns: applying one is an approved action, never automatic.
   */
  knowledgeEntityTypes?: readonly EntityTypeRegistration[]
  /**
   * The things this unit can find by name, shown under their own heading in the search box and on
   * `/search`. Each `kind` is `<unit id>.<name>`. `find` runs as the reader: filter by
   * `ctx.tenantId` and by what they may see, escape patterns (`containsPattern`), and answer at most
   * `limit`, best first. A list that fails or is slow is left out, and the rest still answers. Not
   * asked for someone the unit is closed to, or without its `guard`.
   */
  searchLists?: readonly SearchList[]
  /**
   * The outside services this unit connects the app to (`defineIntegration`, from
   * `@rocketflare/kit-sdk/integrations`): the hosts calls may reach, how a connection proves
   * itself, who may own one, and the health probe, tools and events it gives agents. Composed with
   * every other unit's by `registeredIntegrations(units)`, which refuses two with one id when the
   * app is built. Read only where the app ships `kit:integrations` (its line in `src/kit.ts`) and
   * the deployment ships the `integrations` feature; an organisation's admins turn each on.
   */
  integrations?: readonly IntegrationDefinition[]
  /**
   * Cron expression → tasks, read from `kit.units` on each tick (tasks on a cron the kit already
   * runs are appended after the kit units'). Each task chooses `perTenant` (`perTenantTask`) or
   * `allTenants`; the type refuses one with neither. A cron the kit does NOT run is declared in `plugin.json`
   * `crons`; `pnpm provision cloudflare <env>` writes it into both tomls' `[triggers]`, and the
   * parity check fails a deploy that lacks it.
   */
  scheduledTasks?: Readonly<Record<string, ScheduledTask[]>>
  /**
   * Inbound email (Cloudflare Email Routing → the Worker's `email` handler), read from
   * `kit.units` by `emailHandlersOf` in `@rocketflare/kit-core/email/internal/inbound` and matched
   * on the recipient's local part (`receipts` takes `receipts@…` and `receipts+tag@…`; `*` is the
   * catch-all). The host opens the DB client, rejects a message nobody claims and turns a throw
   * into a temporary failure the sender retries; it does NOT parse MIME, resolve a tenant, store
   * the message or check who sent it — all of that is the handler's, which should stay short and
   * enqueue the real work. Routing an address to the Worker is a Cloudflare dashboard (or API) step
   * per zone; nothing here or in a toml declares it.
   */
  emailHandlers?: readonly EmailHandler[]
  /**
   * Subscriptions to plugin events — this plugin's own or any other installed plugin's,
   * named by `event` and declared in some `SharedPlugin.events`. Each entry gets its OWN queued
   * `event.deliver` job per event (`handler:<id>:<name>`), so one failing handler retries alone.
   * The handler receives the event, re-read from `plugin_events` and re-validated, and the job's
   * context; `eventCtx(ctx)` adapts it to a context BOUND to the event's tenant (`startAgentRun`,
   * `startBoundAgent`, `storage`, `features`, `emit`, `enqueue`). The host does NOT dedupe a
   * redelivery — be idempotent on `event.id` — and acknowledges a 4xx refusal rather than retrying
   * it. `packages/kit-testkit/checks/config/plugins.test.ts` refuses an undeclared event and a duplicated `name`.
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
   * of `POST /api/uploads` (`id` `<plugin id>.<name>`; `packages/kit-testkit/checks/config/plugins.test.ts` refuses any
   * other, a duplicate, and a `maxBytes` that is not a positive integer): the host checks its
   * required `permission`, presigns the `PUT`, enforces `maxBytes` / `contentTypes` and the key
   * rule (under `tenants/<tenantId>/<id>/`, naming the upload id), and calls `prepare` before and
   * `confirm` after the bytes arrive (`@rocketflare/kit-sdk/uploads` `PluginUploadTarget`). Its own bucket needs
   * its binding in BOTH tomls and in the R2 API token's scope; omitted, it is `FILES`.
   */
  uploadTargets?: readonly PluginUploadTarget[]
  /** Plugin tables with no `tenant_id`, unioned into `RLS_EXCLUDED_TABLES` with a reason each. */
  rlsExcludedTables?: readonly string[]
  /**
   * Source files the cross-tenant allow-list scan may skip, keyed the way that test keys its own:
   * a path relative to `apps/web/` (`src/plugins/<id>/…`) mapped to the REASON it is correct.
   */
  unscopedAllowlist?: Readonly<Record<string, string>>
  /** Rows of this plugin that a group may restrict. Read by `@rocketflare/kit-core/permissions/internal/access`. */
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
      features: readonly string[],
      /**
       * The app's units (`kit.units`): what a hook that seeds from a registry other units fill
       * reads with `extensions(host, key)`.
       */
      host: Pick<PluginContext, 'units'>
    ) => Promise<void>
    /**
     * The organisation is ABOUT to be deleted, and its rows are all still there. Awaited by both
     * delete routes (`DELETE /api/tenant`, `DELETE /api/admin/tenants/:id`) before the cascade,
     * unit by unit in list order, each under 10 s (`TENANT_DELETING_HOOK_TIMEOUT_MS`): export or
     * archive the unit's records, or clean up what the cascade will not reach and
     * `onTenantDeleted` could no longer find (state keyed by something other than the tenant id).
     *
     * Return `{ refuse: reason }` to refuse on purpose (a rule such as "this organisation is
     * closed, never deleted"): 409 `tenant_deletion_refused` with the reason, from both routes,
     * and no override reaches it. A throw or a timeout is a fault: 409
     * `tenant_deletion_hook_failed` naming the unit (never its error text), which a global admin
     * may force past; the owner's route cannot. In either case nothing is deleted or queued.
     *
     * The run stops at the first unit that objects, so a later unit may still stop a delete this
     * hook prepared for: keep it idempotent, and leave anything that cannot be taken back
     * (telling an outside system the organisation is gone) to `onTenantDeleted`. A hook that
     * timed out is abandoned, not cancelled, and nothing locks the rows between the hooks and
     * the delete.
     */
    onTenantDeleting?: (
      db: Database,
      tenant: Tenant,
      env: RegisteredBindings
      // biome-ignore lint/suspicious/noConfusingVoidType: a hook with nothing to refuse returns nothing
    ) => Promise<TenantDeletionRefusal | void>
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
    onTenantDeleted?: (db: Database, tenantId: string, env: RegisteredBindings) => Promise<void>
    /**
     * A global admin suspended (`'suspended'`) or reactivated (`'active'`) a tenant. Run after the
     * status update has committed, per plugin, each in its own try/catch — best-effort like the
     * other two, with a failure logged as a warning and swallowed, so the admin's action stands.
     *
     * For a plugin that caches or serves the tenant's content where the auth middleware does not
     * look — a public page, an edge cache, a KV copy — and must stop serving it, or start again,
     * and for work the change should cause (an email to the organisation's admins). Idempotent: it
     * may hear the same status twice. `after` is a platform acting as THIS unit (a job it queues
     * carries the unit's system actor, never the admin's), the deployment's config and a logger;
     * every kit caller hands it, and it is absent only when an app's own `setTenantSuspendedAs`
     * call passes no `cfg`.
     */
    onTenantStatusChanged?: (
      db: Database,
      tenantId: string,
      status: 'active' | 'suspended',
      env: RegisteredBindings,
      after?: AfterCommitContext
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
     * of its key (`packages/kit-core/src/org/internal/public-site-switch.ts`).
     */
    onUnitToggled?: (
      db: Database,
      tenantId: string,
      enabled: boolean,
      env: RegisteredBindings
    ) => Promise<void>
    /**
     * The organisation was suspended (`setTenantSuspended`); not called on reactivation. PART OF
     * THE SUSPENSION, not best-effort: run after the status write and before the activity row and
     * every `onTenantStatusChanged`, unit by unit in list order (the kit's units first), with no
     * try/catch. A throw fails the suspension (the status stays written) and no later unit runs.
     *
     * For work the suspension is not complete without: ending what the organisation still has
     * running or holding open, which a status change heard after the fact could miss.
     */
    onTenantSuspended?: (
      db: Database,
      tenantId: string,
      ctx: TenantSuspendedContext
    ) => Promise<void>
    /**
     * A person's membership ended (`tenantId`: removed from that organisation) or they were
     * blocked (`tenantId` absent: every membership's access ends). PART OF THE OPERATION: run
     * INSIDE the transaction that removed the membership or set the block, unit by unit in list
     * order (the kit's units first), and `tx` sees the change. A throw rolls the removal or the
     * block back and fails it, so keep the work to writes on `tx`: no network call, no queue.
     * `actorUserId` is absent for a provider's sync, where no person acted. A global admin's
     * `support` row ending (leaving support, losing global admin) is `member_removed` too.
     *
     * For a grant the unit keeps per person (who may sign, approve or deploy) that must end with
     * the membership, never at a later sweep: a grant that outlives its holder is live access.
     */
    onMembershipEnded?: (tx: Database, event: MembershipEnded) => Promise<void>
    /**
     * An external person this plugin registered or invited (`identityFor(c, id)`) used their link.
     * Run INSIDE the transaction that uses the link and writes the membership, for this plugin
     * alone: write what belongs with the membership (their profile, the organisation they joined)
     * here, and there is never a member without it. A throw rolls everything back and the link still
     * works. Writes on `tx` only: no network call, no queue; `kit.member.joined` follows the commit.
     *
     * `event.profile` is what `register` was given: UNTRUSTED, typed by whoever filled in the form.
     * Parse it with a schema. `tx` is not limited to the organisation: put `event.tenantId` in every
     * query. Not called for a plain sign-in. An invited person who was already a member arrives
     * with `joined: false`.
     */
    onExternalMemberAdmitted?: (tx: Database, event: ExternalMemberAdmitted) => Promise<void>
    /**
     * The same endings AFTER their transaction has committed: best-effort, called once per act
     * with every ending it made (a provider's sync may end several, never none), unit by unit in
     * list order, each in its own try/catch, a failure logged as a warning and swallowed, so the
     * removal or the block stands. Run for a member's removal or leaving, an admin's block, a
     * provider's block and a provider's sync that removes memberships; never for a `support` row
     * ending. `after` is a platform acting as THIS unit (a job it queues into any organisation
     * carries the unit's system actor, so the consumer does not refuse it for the person who
     * acted), the deployment's config and a logger.
     *
     * For work the ending should cause that may fail without undoing it: an email to the
     * organisation's admins, a job that tidies the person's data. It may hear an ending twice.
     */
    afterMembershipEnded?: (
      db: Database,
      endings: readonly MembershipEnded[],
      after: AfterCommitContext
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

export type PluginRouteTier = 'shell' | 'noTenant' | 'public' | 'workspace'

/** What a route says beside its code (`PluginRoute`). */
export interface PluginRouteFields {
  /** A path under the tier's router — `/approvals`, `/approvals/:id`. */
  path: string
  /** The SAME guard its nav item uses, so a link never points at a page its reader cannot open. */
  guard?: NavGuard
  /**
   * Default `shell` — inside `Layout`, signed in with a tenant. `workspace` is the same, for a
   * page that wants the whole space: the nav collapses to its icon rail, `<main>` has no padding
   * and the page fills the viewport under the header (`h-full`), scrolling only its own panes.
   */
  tier?: PluginRouteTier
}

/**
 * One page of a unit. Its code is `load: () => import('./ui/pages/Something')` (preferred: the
 * host renders it as a `lazyPage`, so it loads with the session request on a deep link and on a
 * nav link's hover, and renders without suspending once its module is in) or
 * `Component: lazy(() => import(...))` (loads when it renders). Exactly one of the two (`SlotCode`).
 * A unit's pages never ride in the main bundle: `pnpm plugin check` and
 * `packages/kit-testkit/checks/config/plugins.test.ts` check the source for it.
 */
export type PluginRoute = PluginRouteFields & SlotCode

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
  /**
   * Sections for a page's named slot (`UnitSection`): the host page renders
   * `<UnitSections slot="<its id>.<name>" recordType recordId />`, and every unit's sections for
   * that slot appear there, ordered, each behind its guard, `Suspense` and error boundary, handed
   * the slot and the record's type and id only. Its own slots, or a slot of a unit in its
   * `dependsOn` (the boundary check fails any other; a plugin never fills a domain's slot).
   */
  sections?: readonly UnitSection[]
  /**
   * The cards this unit's tools put in a chat turn (`Tool.cards`), by name: `'<id>.<name>'` →
   * `lazy(() => import(...))`, each handed `ChatCardProps` (its name and the tool's value, which
   * it narrows with its own schema, and where it sits: `conversationId` and `current`,
   * `ChatCardContext`). The kit chat renders a card only with its own unit's entry, inside its own
   * `Suspense` and error boundary; a name outside `<id>.` (or `kit.`) stops the app at start. A
   * card that acts calls the unit's own route, and renders read-only when `current` is not `true`.
   */
  chatCards?: ChatCards
  /**
   * Families merged into the app's `kitUi.queryKeys` (`createKitUi`); every root must start with
   * `<id>:`, and a root another source declares stops the app at start. Its own hooks read these.
   */
  queryKeys?: Readonly<Record<string, unknown>>
  /**
   * Live counts for its own nav items (`NavBadgeSource`), keyed `<id>:<name>` — the `badgeKey`
   * its item names. Data, not a hook: the kit fetches each with its API client, behind its
   * guard and the unit's domain, refreshed by the nudge for its key's root (`<id>:…`), never
   * on a timer. A key or root outside the namespace stops the app at start.
   */
  navBadges?: Readonly<Record<string, NavBadgeSource>>
  /**
   * Links in the header's account menu (`UserMenuLink`), after the kit's Profile and
   * Notifications, behind each link's guard and the unit's domain.
   */
  userMenu?: readonly UserMenuLink[]
  /**
   * Where a notification of one of its OWN types goes when clicked, in the bell and on
   * `/notifications`: `{ '<id>.invoice_due': data => \`/<id>/invoices/${data.invoiceId}\` }`.
   * Every key starts with `<id>.` (anything else stops the app at start); an answer that is not a
   * path in the app (`/…`) reads as no link. The kit's own types keep the kit's links.
   */
  notificationLinks?: NotificationLinks
  /**
   * `AGENT_FORMS` entries for the agents this plugin registers. Optional per agent: `formFor`
   * falls back to a form generated from the agent's own JSON Schema, then to a JSON textarea.
   */
  agentForms?: Readonly<Partial<Record<AgentKeyOf<S> & string, AgentForm>>>
  /**
   * The run page's typed output views for the agents this unit registers (`AgentOutput`): the
   * schema the settled output parses with and the component that renders it, from a lazy module
   * (`lazy(() => import(...))`; the page renders it inside a `Suspense`). Optional per agent: an
   * agent with none shows its output as JSON.
   */
  agentOutputs?: Readonly<Partial<Record<AgentKeyOf<S> & string, AgentOutput>>>
  /**
   * Cross-plugin registries for the browser, the UI twin of `ServerPlugin.extensions`: another
   * plugin reads every installed plugin's entries under a key with `uiExtensions(key)` (from
   * `@rocketflare/kit-sdk/ui-kit`) and narrows them with its own schema. Keys are the OWNING plugin's
   * (`global-search.commands`), so a contributor names it without importing that plugin. This
   * object ships in the main bundle: plain data only, never a component.
   */
  extensions?: Readonly<Record<string, readonly unknown[]>>
}

/** The element type of the barrels — a plugin whose shared half is not narrowed. */
export type AnyServerPlugin = ServerPlugin<SharedPlugin>
export type AnyUiPlugin = UiPlugin<SharedPlugin>

// ---- App domains: the other kind of unit ---------------------------------------------------------

export type { McpPromptDef } from '@rocketflare/kit-contracts/mcp'
export type { UnitKind } from '@rocketflare/kit-contracts/plugins/types'

/**
 * The `ServerPlugin` slots an app domain may fill. The same shapes, so every registry reads a domain
 * exactly as it reads a plugin.
 *
 * Left out on purpose: `requires` (a domain is not installed into anything); the identity slots
 * (`loginMethods`, `ssoPolicy`), which are capabilities another app would want, so a plugin's;
 * `apiPrefixes`, which needs a toml edit that `pnpm provision` makes from a plugin manifest a domain
 * does not have; and the deprecated `agentTools`, which is not offered to new code.
 *
 * `publicSites`, its `visitors` included, and `personAttributes` are a domain's as well. With no
 * manifest to read, `pnpm provision` takes `hostsVar` from `defineDomain`, so write it there as a
 * literal; the app adds the var to both tomls itself. A domain answers `personAttributes` for the
 * roles in its own `shared.roles`, as a plugin does.
 */
export type DomainServerSlots<S extends SharedPlugin = SharedPlugin> = Omit<
  ServerPlugin<S>,
  'shared' | 'requires' | 'loginMethods' | 'ssoPolicy' | 'apiPrefixes' | 'agentTools'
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
  /**
   * The units whose page slots this domain's `sections` fill: a subset of its server half's
   * `dependsOn` (`defineDomain`), which the app's config test holds. `createKitUi` stops the app
   * on a section in a slot of a unit not listed here.
   */
  dependsOn?: readonly string[]
}

export interface UiDomain<S extends SharedPlugin = SharedPlugin> extends UiPlugin<S> {
  readonly id: string
  readonly kind: 'domain'
  /** Always set by `defineDomainUi` (`[]` when none); optional so a hand-built one still types. */
  readonly dependsOn?: readonly string[]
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

/** The UI twin of `ServerUnit` (`apps/web/src/units/ui.ts`; gated by `createKitUi`). */
export type UiUnit = AnyUiPlugin & {
  readonly id: string
  readonly kind: 'plugin' | 'domain'
  /** A domain's UI edges (`defineDomainUi({ dependsOn })`); a plugin has none. */
  readonly dependsOn?: readonly string[]
}

export type AnyServerDomain = ServerDomain<SharedPlugin>
export type AnyUiDomain = UiDomain<SharedPlugin>
