# `@rocketflare/kit-sdk/plugin-types`, part 2

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/plugin-types.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The Worker half of a plugin.

The contents are in [`@rocketflare/kit-sdk/plugin-types`](plugin-types.md).

## PublicSitesDeclaration

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

A public website answered from the Worker on its own hostnames (`http/middleware/public-sites.ts`).

```ts
interface PublicSitesDeclaration
```

- `hostsVar?: string` — The config key that lists the hosts and binds each to a tenant (`SITES_HOSTS`), read by the kit itself (`publicSiteHosts`, `@rocketflare/kit-sdk/public`, documents the entries).
- `hosts: (config: AppConfig) => readonly string[] | null` — Hosts this plugin answers (lowercase, no port).
- `router: MountedRouter` — Answers everything on a matching host, so `/api/*`, `/auth/*` and `/ws` never reach core there.
- `csp?: (host: string, config: AppConfig, pathname: string) => PublicSiteCsp` — CSP additions for a host.
- `forms?: readonly PublicSiteFormPath[]`
- `visitors?: true | PublicSiteVisitors` — Let external people (a role the app registered with `external: true`) sign in on these hosts.
- `previews?: (pathname: string) => boolean` — Which paths show the site to its own staff and to nobody else, such as an unpublished page.
- `` cache?: { generation: (env: RegisteredBindings, config: AppConfig) => Promise<string | null> /** A function receives the request's pathname, for a path that may live longer than a page. */ ttlSeconds: number | ((pathname: string) => number) /** * Stored separately for each value: a format negotiated from `Accept`, for example. Return * `null` for no variant. Keep the set of values small and fixed, … `` — Omitted = no caching.

## PublicSiteVisitors

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

What PublicSitesDeclaration.visitors may say beside `true`.

```ts
interface PublicSiteVisitors
```

- `verify?: ( request: { form: Readonly<Record<string, string>>; ip: string }, site: VisitorSiteContext ) => boolean | Promise<boolean>` — Is a person, not a program, asking for a link? Run on `POST /__auth/request` before the address is read.
- `mail?: ( content: VisitorMailContent, site: VisitorSiteContext ) => VisitorMail | Promise<VisitorMail>` — The layout and words of the mail that carries a link.
- `page?: ( content: VisitorPageContent, site: VisitorPageContext ) => VisitorPage | Promise<VisitorPage>` — The look of the kit's pages under `/__auth/`.

## RouterLoader

type. Declared in `packages/kit-core/src/http/lazy-router.ts`.

A router loaded on first use.

```ts
type RouterLoader = () => Promise<Hono<AppEnv>>
```

## ServerDomain

interface.

A domain as the registries see it.

```ts
interface ServerDomain<S extends SharedPlugin = SharedPlugin> extends ServerPlugin<S>
```

- `readonly id: string`
- `readonly kind: 'domain'`
- `readonly dependsOn: readonly string[]`
- `readonly access?: DomainAccess`
- `readonly budget?: UnitBudget`
  - `dailyCostUsd?: number` — What the unit's (or the agent's) runs may spend per UTC day, in USD, per tenant.
  - `maxActiveRuns?: number` — Runs queued, running or waiting at once, per tenant.

Inherited from [`ServerPlugin`](#serverplugin).

## ServerPlugin

interface.

```ts
interface ServerPlugin<S extends SharedPlugin = SharedPlugin>
```

- `shared: S` — The unit's contracts half (`SharedPlugin`).
- `requires?: PluginRequires` — The kit release, surfaces and other plugins this one needs.
- `mounts?: readonly PluginMount[]` — Spread into the mount table of `api/index.ts`; the prefix is `/api/<id>` by convention.
- `responseHeaders?: Readonly<Record<string, string>>` — Headers set on every app response the Worker answers (API, auth, the SPA shell it serves), when the response does not already carry one of that name — never on a public site host's, a WebSocket upgrade, or a static file the asset layer answers before the Worker runs.
- `cspSources?: CspSources` — https origins added to the kit's content security policy, by directive (`scriptSrc`, `styleSrc`, `imgSrc`, `fontSrc`, `connectSrc`, `frameSrc`).
- `publicMounts?: readonly PluginPublicMount[]` — Routes a third party calls with no session or key — an admin-consent callback, a webhook.
- `outsideMounts?: readonly UnitOutsideMount[]` — Routes at an exact path below `/api` OUTSIDE the unit's own `/api/<id>` and `/api/hooks/<id>`, each declared with a `reason`.
- `publicSites?: PublicSitesDeclaration` — Whole websites on hostnames of their own.
- `personAttributes?: Readonly<Record<string, PersonAttributes>>` — What this plugin knows of an external person that pages and queries scope by (the outside organisation they belong to, say), by external role.
- `loginMethods?: (cfg: AppConfig) => readonly PluginLoginMethodDeclaration[]` — Sign-in methods for the login page, read per request by `GET /auth/methods` (so `cfg` may decide: a dev-only method, one per configured connection).
- `nativeSignIn?: readonly NativeSignInApp[]` — Phone or desktop apps that sign a person in through the system browser and get an ordinary session (`/auth/native`).
- `ssoPolicy?: SsoPolicy` — "SSO required" for the emails one of this plugin's connections claims (a DNS-verified domain).
- `apiPrefixes?: readonly string[]` — Extra path prefixes the Worker owns, unioned into `API_PREFIXES` — so an unmatched path under one is a JSON 404 rather than `index.html`.
- `jobHandlers?: { [T in JobTypeOf<S> & string]: JobHandler<Extract<T, JobType>> }` — `type` → handler, covering EXACTLY the job variants `shared.jobs` declares.
- `agents?: { [K in AgentKeyOf<S> & string]: AnyAgentDefinition }` — Agent definitions, one per key in `shared.agentKeys`.
- `prompts?: { [K in PromptKeyOf<S> & string]: UnitPromptDefinition }` — Prompt registry entries, one per key in `shared.promptKeys`.
- `tools?: (ctx: AgentToolContext) => Tool[] | Promise<Tool[]>` — Tools added beside the built-in knowledge tools, on every surface each tool names (`surfaces`: chat, agents, the MCP server; absent = all — `defineTool` in `@rocketflare/kit-sdk/ai`).
- `agentTools?: (ctx: AgentToolContext) => Tool[] | Promise<Tool[]>` — **Deprecated.** Use `tools`.
- `knowledgeSources?: (scope: AccessScope) => readonly string[] | Promise<readonly string[]>` — PLATFORM knowledge sources (`<id>:<kind>`, written with `ingestPlatformDocument`) the kit's `search_knowledge` tool also searches for this reader — chat and every agent run.
- `knowledgeDescription?: string` — One sentence saying what this unit's records in the knowledge base are and which questions they answer.
- `mcpPrompts?: readonly McpPromptDef[]` — MCP prompts the kit's MCP server serves (`prompts/list`, `prompts/get`).
- `chatContexts?: readonly ChatContextDefinition[]` — What a chat on a page may be about (`defineChatContext`).
- `mcpInstructions?: string` — A sentence or two the kit's MCP server adds to its instructions (what a client's model reads on connecting) while the unit is open to the caller.
- `knowledgeEntityTypes?: readonly EntityTypeRegistration[]` — Knowledge entity types whose rows extraction may attach facts to — composed with every other unit's by `knowledgeEntityTypes()`.
- `searchLists?: readonly SearchList[]` — The things this unit can find by name, shown under their own heading in the search box and on `/search`.
- `integrations?: readonly IntegrationDefinition[]` — The outside services this unit connects the app to (`defineIntegration`, from `@rocketflare/kit-sdk/integrations`).
- `scheduledTasks?: Readonly<Record<string, ScheduledTask[]>>` — Cron expression → tasks, read from `kit.units` on each tick (tasks on a cron the kit already runs are appended after the kit units').
- `emailHandlers?: readonly EmailHandler[]` — Inbound email (Cloudflare Email Routing → the Worker's `email` handler), read from `kit.units` by `emailHandlersOf` in `@rocketflare/kit-core/email/internal/inbound` and matched on the recipient's local part (`receipts` takes `receipts@…` and `receipts+tag@…`; `*` is the catch-all).
- `eventHandlers?: readonly EventHandler[]` — Subscriptions to plugin events — this plugin's own or any other installed plugin's, named by `event` and declared in some `SharedPlugin.events`.
- `deploymentFeatures?: (config: AppConfig) => readonly string[]` — Feature keys this plugin's own CONFIG switches on for the deployment, unioned with `FEATURES_ENABLED`, so an `environmentGated` flag can follow a plugin's vars rather than need a second, drifting var of its own.
- `grants?: Partial<Record<EffectiveRole, RoleGrant>>` — Per-role CASL rules, applied after the core matrix — additive, never a replacement.
- `uploadTargets?: readonly PluginUploadTarget[]` — Kinds of file people upload STRAIGHT to storage — never through the Worker.
- `rlsExcludedTables?: readonly string[]` — Plugin tables with no `tenant_id`, unioned into `RLS_EXCLUDED_TABLES` with a reason each.
- `unscopedAllowlist?: Readonly<Record<string, string>>` — Source files the cross-tenant allow-list scan may skip, keyed the way that test keys its own.
- `visibilityResources?: readonly VisibilityResource[]` — Rows of this plugin that a group may restrict.
- `` hooks?: { /** * Post-commit, best-effort, per plugin try/caught — exactly like the core hooks. * * `features` is the set this DEPLOYMENT ships, passed because a plugin that seeds rows * for a gated surface must not seed them where the surface does not exist: a hook that CREATES * rows is the sharpest feature door there is, and it has no nav entry to hide behind. */ onTenantCreated?: ( db: Database … ``
- `extensions?: Readonly<Record<string, readonly unknown[]>>` — Cross-plugin registries.

## ServerUnit

type.

One entry of the unit list every server registry iterates (`apps/web/src/units/server.ts`).

```ts
type ServerUnit = AnyServerPlugin & { readonly id: string readonly kind: 'plugin' | 'domain' readonly dependsOn?: readonly string[] /** A domain's declared default access mode (`defineDomain({ access })`); a plugin has none. */ readonly access?: DomainAccess /** A domain's declared ceilings (`defineDomain({ budget })`); a plugin declares none. */ readonly budget?: UnitBudget }
```

Members of [`AnyServerPlugin`](plugin-types.md#anyserverplugin).

Also:

- `readonly id: string`
- `readonly kind: 'plugin' | 'domain'`
- `readonly dependsOn?: readonly string[]`
- `readonly access?: DomainAccess` — A domain's declared default access mode (`defineDomain({ access })`); a plugin has none.
- `readonly budget?: UnitBudget` — A domain's declared ceilings (`defineDomain({ budget })`); a plugin declares none.
  - `dailyCostUsd?: number` — What the unit's (or the agent's) runs may spend per UTC day, in USD, per tenant.
  - `maxActiveRuns?: number` — Runs queued, running or waiting at once, per tenant.

## TenantDeletionRefusal

interface. Declared in `packages/kit-core/src/units/units.ts`.

A unit's deliberate "this organisation is not deleted", returned from `onTenantDeleting`.

```ts
interface TenantDeletionRefusal
```

- `readonly refuse: string`

## TenantSuspendedContext

interface. Declared in `packages/kit-core/src/units/units.ts`.

What a unit's `onTenantSuspended` is handed besides the database and the tenant.

```ts
interface TenantSuspendedContext
```

- `readonly platform: Platform` — The request's platform (the kit's agents end idle runs on its `runs`).
  - `readonly jobs: Jobs | null` — The background-job producer.
  - `readonly storage: StorageService | null` — The default object store (uploads, avatars, documents).
  - `bucket(binding: string, s3Name?: string): StorageService | null` — Kit-only.
  - `readonly realtime: RealtimeHub | null` — Socket fan-out and the `/ws` upgrade.
  - `readonly runs: RunEngine | null` — Durable agent runs.
  - `readonly rateLimiter: RateLimiter | null` — Per-IP throttling; absent = no limit.
  - `readonly locks: Locks | null` — Per-operation mutex; absent = the operation simply runs.
  - `readonly publicSiteSwitches: PublicSiteSwitches | null` — Kit-only.
  - `readonly ai: ModelRuntime | null` — Kit-only.
  - `readonly converter: DocumentConverter | null` — Document → markdown; absent = only text-like uploads are indexable.
  - `readonly mailer: Mailer | null` — The runtime's own email sender; absent = Resend (or logging) only.
  - `readonly versionId: string | null` — Kit-only.
  - `readonly dispatch?: Dispatcher | null` — Kit-only.
  - `readonly telemetry?: Telemetry | null` — The APP's telemetry, not the runtime's.
- `readonly realtime: Realtime | undefined` — Where a cancelled run's nudge goes; `undefined` nudges nobody.
- `readonly logger: Pick<Logger, 'warn'>`
- `readonly units: readonly CoreUnit[]` — The app's units, the list the hooks run over (its role matrix, `roleMatrixOf(units)`).

## UiDomain

interface.

```ts
interface UiDomain<S extends SharedPlugin = SharedPlugin> extends UiPlugin<S>
```

- `readonly id: string`
- `readonly kind: 'domain'`
- `readonly dependsOn?: readonly string[]` — Always set by `defineDomainUi` (`[]` when none); optional so a hand-built one still types.

Inherited from [`UiPlugin`](#uiplugin).

## UiPlugin

interface.

```ts
interface UiPlugin<S extends SharedPlugin = SharedPlugin>
```

- `shared: S`
- `routes: readonly PluginRoute[]`
- `nav?: readonly PluginNavGroup[]`
- `settingsTabs?: (ctx: { can: (action: string, subject: string) => boolean }) => PluginSettingsTab[]` — Extra `/settings?tab=` tabs, appended after the core tabs.
- `homeLinks?: readonly QuickLink[]` — Quick links for the Home page, merged AHEAD of the core links.
- `homeCards?: readonly PluginHomeCard[]` — Cards for Home's "what needs doing" section, above the quick links (`PluginHomeCard`).
- `header?: readonly PluginHeaderItem[]` — Top-bar items (`PluginHeaderItem`).
- `sections?: readonly UnitSection[]` — Sections for a page's named slot (`UnitSection`).
- `chatCards?: ChatCards` — The cards this unit's tools put in a chat turn (`Tool.cards`), by name.
- `queryKeys?: Readonly<Record<string, unknown>>` — Families merged into the app's `kitUi.queryKeys` (`createKitUi`); every root must start with `<id>:`, and a root another source declares stops the app at start.
- `navBadges?: Readonly<Record<string, NavBadgeSource>>` — Live counts for its own nav items (`NavBadgeSource`), keyed `<id>:<name>` — the `badgeKey` its item names.
- `userMenu?: readonly UserMenuLink[]` — Links in the header's account menu (`UserMenuLink`), after the kit's Profile and Notifications, behind each link's guard and the unit's domain.
- `notificationLinks?: NotificationLinks` — Where a notification of one of its OWN types goes when clicked, in the bell and on `/notifications`.
- `agentForms?: Readonly<Partial<Record<AgentKeyOf<S> & string, AgentForm>>>` — `AGENT_FORMS` entries for the agents this plugin registers.
- `agentOutputs?: Readonly<Partial<Record<AgentKeyOf<S> & string, AgentOutput>>>` — The run page's typed output views for the agents this unit registers (`AgentOutput`).
- `extensions?: Readonly<Record<string, readonly unknown[]>>` — Cross-plugin registries for the browser, the UI twin of `ServerPlugin.extensions`.

## UiUnit

type.

The UI twin of `ServerUnit` (`apps/web/src/units/ui.ts`; gated by `createKitUi`).

```ts
type UiUnit = AnyUiPlugin & { readonly id: string readonly kind: 'plugin' | 'domain' /** A domain's UI edges (`defineDomainUi({ dependsOn })`); a plugin has none. */ readonly dependsOn?: readonly string[] }
```

Members of [`AnyUiPlugin`](plugin-types.md#anyuiplugin).

Also:

- `readonly id: string`
- `readonly kind: 'plugin' | 'domain'`
- `readonly dependsOn?: readonly string[]` — A domain's UI edges (`defineDomainUi({ dependsOn })`); a plugin has none.

## UnitKind

type. Declared in `packages/kit-contracts/src/plugins/types.ts`.

What a unit is.

```ts
type UnitKind = 'plugin' | 'domain'
```

## UnitOutsideMount

type. Declared in `packages/kit-core/src/http/outside-mounts.ts`.

```ts
type UnitOutsideMount = AuthedOutsideMount | PublicOutsideMount
```

## UnitSection

interface. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

A section one unit puts on another's page (`UiPlugin.sections`), or on its own.

```ts
interface UnitSection
```

- `id: string` — Unique within the unit; the React key is `<unit id>:<id>`.
- `slot: string` — The slot it fills.
- `Component: LazyExoticComponent<ComponentType<UnitSectionProps>>` — `lazy(() => import('./ui/sections/X'))`, exactly like a route's `Component`.
- `guard?: NavGuard` — The same guard semantics as a nav item or route (`useNavGuard`); hidden when it fails.
- `order?: number` — Ascending, default 0; ties break on unit id, then section id.

## UnitSectionProps

interface. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

What a host page hands a section it renders in one of its slots (`UnitSections`).

```ts
interface UnitSectionProps
```

- `readonly slot: string` — `<host unit id>.<name>`, as the host page wrote it.
- `readonly recordType: string` — The host's record type, `<host unit id>:<name>` (the unit entity form).
- `readonly recordId: string`

## UserMenuLink

interface. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

A link in the header's account menu (`UiPlugin.userMenu`, `createKitUi({ userMenu })`).

```ts
interface UserMenuLink
```

- `to: string`
- `label: string`
- `icon: ComponentType<{ className?: string }>`
- `guard?: NavGuard`
- `badge?: ComponentType` — A count or mark shown at the end of the link, read when the menu is opened; renders nothing to hide.

## VisitorMail

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

One rendered mail.

```ts
interface VisitorMail
```

- `subject: string` — One line; a line break becomes a space.
- `html: string`
- `text: string`
- `fromName?: string` — The sender's display name; default the site's (`VisitorMailContent.siteName`).

## VisitorMailContent

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

What a public site's mail to an external person says, for the site to lay out and word.

```ts
interface VisitorMailContent
```

- `kind: 'sign_in' | 'register' | 'invite'`
- `url: string` — The link the person must reach.
- `expiresIn: string` — "15 minutes", "7 days".
- `inviter?: string` — Who sent an invitation.
- `description?: string` — What an invitation says it is for, when the plugin that sent it said.
- `org: string` — The organisation whose site it is.
- `siteName: string` — What the site calls itself (`VisitorPage.siteName`), else the organisation's name.

## VisitorPage

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

How a site's sign-in pages look.

```ts
interface VisitorPage
```

- `siteName?: string` — What the site calls itself, at most 80 characters; default the organisation's name.
- `logo?: string` — A `data:image/…;base64,` URL (PNG, JPEG, WebP, GIF or SVG), at most 64 KiB; shown 40px high.
- `colors?: { light: VisitorPageColors; dark?: VisitorPageColors }` — Without `dark` the page is light for everybody.
- `layout?: 'card' | 'plain'` — `card`, the default.
- `align?: 'start' | 'center'`
- `corners?: 'square' | 'soft' | 'round'`
- `font?: 'sans' | 'serif' | 'mono'`
- `fontFiles?: readonly VisitorPageFont[]` — The site's own typeface, at most four files, shown in place of `font` once loaded.

## VisitorPageColors

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

Each `#rrggbb`.

```ts
interface VisitorPageColors
```

- `background: string`
- `surface: string` — Behind the text, in the `card` layout.
- `text: string`
- `accent: string` — The button.

## VisitorPageContent

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

Which of the kit's pages under `/__auth/` a site is asked to give its look to.

```ts
interface VisitorPageContent
```

- `kind: 'sign_in' | 'invite' | 'sent' | 'refused'` — `sign_in` and `invite`.
- `org: string` — The organisation whose site it is.

## VisitorPageContext

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

Where a page's look is asked for.

```ts
interface VisitorPageContext extends VisitorSiteContext
```

- `tenantId: string`
- `db: Database` — Limited to the organisation where row-level security is on; name the tenant anyway.

Inherited from [`VisitorSiteContext`](#visitorsitecontext).

## VisitorPageFont

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

One font file of a site's typeface.

```ts
interface VisitorPageFont
```

- `src: string` — `/site-assets/fonts/brand.woff2`.
- `weight?: number | readonly [number, number]` — A weight, or a variable font's range (`[100, 900]`); default 400.

## VisitorSiteContext

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

Where a mail renderer or a check is running.

```ts
interface VisitorSiteContext
```

- `host: string`
- `siteKey?: string` — The site the hosts var names for the host (`PublicSiteBinding.siteKey`).
- `config: AppConfig`
