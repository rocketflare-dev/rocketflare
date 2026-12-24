# `@rocketflare/kit-sdk/plugin-types`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/plugin-types.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The Worker half of a plugin.

**Interfaces:** [`AfterCommitContext`](#aftercommitcontext) · [`AuthedOutsideMount`](#authedoutsidemount) · [`ChatCardContext`](#chatcardcontext) · [`ChatCardProps`](#chatcardprops) · [`DomainDefinition`](#domaindefinition) · [`DomainUiDefinition`](#domainuidefinition) · [`ExternalMemberAdmitted`](#externalmemberadmitted) · [`ExternalPerson`](#externalperson) · [`McpPromptDef`](#mcppromptdef) · [`MembershipEnded`](#membershipended) · [`NavBadgeSource`](#navbadgesource) · [`PluginNavGroup`](#pluginnavgroup) · [`PluginPublicMountOptions`](#pluginpublicmountoptions) · [`PluginRequires`](#pluginrequires) · [`PluginRouteFields`](#pluginroutefields) · [`PluginSeedContext`](#pluginseedcontext) · [`PluginSettingsTab`](#pluginsettingstab) · [`PublicOutsideMount`](#publicoutsidemount) · [`PublicSiteCsp`](#publicsitecsp) · [`PublicSiteFormPath`](#publicsiteformpath) · [`PublicSitesDeclaration`](#publicsitesdeclaration) · [`PublicSiteVisitors`](#publicsitevisitors) · [`ServerDomain`](plugin-types-2.md#serverdomain) · [`ServerPlugin`](plugin-types-2.md#serverplugin) · [`TenantDeletionRefusal`](plugin-types-2.md#tenantdeletionrefusal) · [`TenantSuspendedContext`](plugin-types-2.md#tenantsuspendedcontext) · [`UiDomain`](plugin-types-2.md#uidomain) · [`UiPlugin`](plugin-types-2.md#uiplugin) · [`UnitSection`](plugin-types-2.md#unitsection) · [`UnitSectionProps`](plugin-types-2.md#unitsectionprops) · [`UserMenuLink`](plugin-types-2.md#usermenulink) · [`VisitorMail`](plugin-types-2.md#visitormail) · [`VisitorMailContent`](plugin-types-2.md#visitormailcontent) · [`VisitorSiteContext`](plugin-types-2.md#visitorsitecontext)

**Types:** [`AnyServerDomain`](#anyserverdomain) · [`AnyServerPlugin`](#anyserverplugin) · [`AnyUiDomain`](#anyuidomain) · [`AnyUiPlugin`](#anyuiplugin) · [`ChatCards`](#chatcards) · [`DomainServerSlots`](#domainserverslots) · [`MountedRouter`](#mountedrouter) · [`NotificationLinkFn`](#notificationlinkfn) · [`NotificationLinks`](#notificationlinks) · [`PersonAttributes`](#personattributes) · [`PluginHeaderItem`](#pluginheaderitem) · [`PluginHeaderPlacement`](#pluginheaderplacement) · [`PluginHomeCard`](#pluginhomecard) · [`PluginMount`](#pluginmount) · [`PluginPublicMount`](#pluginpublicmount) · [`PluginRoute`](#pluginroute) · [`PluginRouteTier`](#pluginroutetier) · [`RouterLoader`](#routerloader) · [`ServerUnit`](plugin-types-2.md#serverunit) · [`UiUnit`](plugin-types-2.md#uiunit) · [`UnitKind`](plugin-types-2.md#unitkind) · [`UnitOutsideMount`](plugin-types-2.md#unitoutsidemount)

## AfterCommitContext

interface. Declared in `packages/kit-core/src/units/units.ts`.

What a best-effort hook run after a commit is handed, so it may queue work (an email, a job) and log.

```ts
interface AfterCommitContext
```

- `readonly platform: Platform` — The request's platform, re-stamped for the hook's own unit (`afterCommitFor`).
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
- `readonly config: CoreConfig`
- `readonly logger: Pick<Logger, 'warn' | 'error'>`

## AnyServerDomain

type.

```ts
type AnyServerDomain = ServerDomain<SharedPlugin>
```

Members of [`ServerDomain`](plugin-types-2.md#serverdomain).

## AnyServerPlugin

type.

The element type of the barrels — a plugin whose shared half is not narrowed.

```ts
type AnyServerPlugin = ServerPlugin<SharedPlugin>
```

Members of [`ServerPlugin`](plugin-types-2.md#serverplugin).

## AnyUiDomain

type.

```ts
type AnyUiDomain = UiDomain<SharedPlugin>
```

Members of [`UiDomain`](plugin-types-2.md#uidomain).

## AnyUiPlugin

type.

```ts
type AnyUiPlugin = UiPlugin<SharedPlugin>
```

Members of [`UiPlugin`](plugin-types-2.md#uiplugin).

## AuthedOutsideMount

interface. Declared in `packages/kit-core/src/http/outside-mounts.ts`.

Behind the kit's auth, the unit's door and kill switch, and its optional `gate`.

```ts
interface AuthedOutsideMount extends OutsideMountBase
```

- `readonly access: 'authed'`
- `readonly gate?: MiddlewareHandler` — A feature gate (`requireFeature('<flag>')`), run after auth, like a mount's third element.

Inherited from `OutsideMountBase` (`packages/kit-core/src/http/outside-mounts.ts`):

- `` readonly path: `/api/${string}` `` — The exact path, below `/api` and outside `/api/hooks` (and outside `/api/<id>`, unless the mount is `public`: a vendor-held public path under the unit's own prefix).
- `readonly router: MountedRouter` — The router, or a loader (`() => import('./vendor-hook').then(m => m.router)`).
- `readonly reason: string` — Why the path cannot live under the unit's own prefix; printed by `pnpm plugin check`.

## ChatCardContext

interface. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

Where a chat card sits, for a card that acts (confirm a proposal).

```ts
interface ChatCardContext
```

- `readonly conversationId?: string`
- `readonly current?: boolean`
- `readonly continueAfterApproval?: (approvalId: string) => void` — The person answered a chat approval card (`<unit id>.approve-tool-call`).

## ChatCardProps

interface. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

What a unit's chat card is handed.

```ts
interface ChatCardProps extends ChatCardContext
```

- `readonly name: string` — `<unit id>.<name>`.
- `readonly value: unknown` — The unit's own shape, unparsed.

Inherited from [`ChatCardContext`](#chatcardcontext).

## ChatCards

type. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

A unit's chat cards (`UiPlugin.chatCards`), by card name.

```ts
type ChatCards = Readonly<Record<string, LazyExoticComponent<ComponentType<ChatCardProps>>>>
```

## DomainDefinition

interface.

What `defineDomain` takes.

```ts
interface DomainDefinition<S extends SharedPlugin = SharedPlugin> extends DomainServerSlots<S>
```

- `id: S['id']` — The unit id.
- `shared: S`
- `dependsOn?: readonly string[]` — The domains and installed plugins this one reads from or writes through — a declared data flow, not a version.
- `tablePrefix?: string` — The table namespace, when it is not the default `<first hyphen-separated segment of the id>_` (an existing copy's tables are often unprefixed).
- `tables?: readonly string[]` — An exact allow-list of table names instead of a prefix.
- `access?: DomainAccess` — Who may open the domain in an organisation that has not chosen.
- `budget?: UnitBudget` — The domain's ceilings per tenant.
  - `dailyCostUsd?: number` — What the unit's (or the agent's) runs may spend per UTC day, in USD, per tenant.
  - `maxActiveRuns?: number` — Runs queued, running or waiting at once, per tenant.

Inherited from [`DomainServerSlots`](#domainserverslots).

## DomainServerSlots

type.

The `ServerPlugin` slots an app domain may fill.

```ts
type DomainServerSlots<S extends SharedPlugin = SharedPlugin> = Omit< ServerPlugin<S>, | 'shared' | 'requires' | 'loginMethods' | 'ssoPolicy' | 'publicSites' | 'personAttributes' | 'apiPrefixes' | 'agentTools' >
```

Members of [`ServerPlugin`](plugin-types-2.md#serverplugin), without `shared`, `requires`, `loginMethods`, `ssoPolicy`, `publicSites`, `personAttributes`, `apiPrefixes`, `agentTools`.

## DomainUiDefinition

interface.

The UI half of a domain.

```ts
interface DomainUiDefinition<S extends SharedPlugin = SharedPlugin> extends Omit<UiPlugin<S>, 'shared'>
```

- `id: S['id']`
- `shared: S`
- `dependsOn?: readonly string[]` — The units whose page slots this domain's `sections` fill.

## ExternalMemberAdmitted

interface. Declared in `packages/kit-core/src/units/units.ts`.

An external person used the link this unit had the kit send them (`identityFor`).

```ts
interface ExternalMemberAdmitted
```

- `readonly tenantId: string`
- `readonly userId: string`
- `readonly email: string` — Lower case, and proved.
- `readonly role: string` — The role they hold now.
- `readonly via: 'registration' | 'invitation'`
- `readonly joined: boolean` — False when an invited person was already a member.
- `readonly invitationId?: string` — What `invite` answered, and who called it.
- `readonly invitedByUserId?: string`
- `readonly profile?: Readonly<Record<string, unknown>>` — What was passed to `register`, when the browser that registered is the one that used the link; absent otherwise.

## ExternalPerson

interface. Declared in `packages/kit-core/src/units/units.ts`.

Whose attributes a unit is asked for.

```ts
interface ExternalPerson
```

- `readonly tenantId: string`
- `readonly userId: string`
- `readonly email: string`
- `readonly role: string` — The external role the unit offers and they hold.

## McpPromptDef

interface. Declared in `packages/kit-contracts/src/mcp.ts`.

One MCP prompt a unit serves (`ServerPlugin.mcpPrompts`).

```ts
interface McpPromptDef
```

- `readonly name: string` — Unique across the app's units, and an `MCP_TOOL_NAME_PATTERN` name.
- `readonly title?: string`
- `readonly description: string`
- `readonly arguments?: readonly { readonly name: string readonly description: string readonly required?: boolean }[]` — Each one a string the person types, its name unique in the prompt; absent `required` = optional.
- `readonly guard?: { readonly action: Actions; readonly subject: Subjects }` — The ability the caller must hold for the prompt to be listed or rendered.
- `render(args: Readonly<Record<string, string>>, ctx: { readonly organisation: string }): string` — Only the declared arguments the person gave arrive in `args`.

## MembershipEnded

interface. Declared in `packages/kit-core/src/units/units.ts`.

A person's membership ended (`tenantId`), or they were blocked everywhere (no `tenantId`).

```ts
interface MembershipEnded
```

- `readonly userId: string`
- `readonly tenantId?: string` — The organisation they left; absent for a block, which ends every membership's access.
- `readonly reason: 'member_removed' | 'blocked'` — `member_removed`.
- `readonly actorUserId?: string` — Who did it, when a person did (a member removed by an admin); absent for a provider's sync.

## MountedRouter

type. Declared in `packages/kit-core/src/http/lazy-router.ts`.

What a mount slot takes.

```ts
type MountedRouter = Hono<AppEnv> | RouterLoader
```

## NavBadgeSource

interface. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

A live count a unit or the app puts on a nav item of its own (`UiPlugin.navBadges`, `createKitUi({ navBadges })`), keyed by the `badgeKey` the item names.

```ts
interface NavBadgeSource
```

- `queryKey: readonly [string, ...unknown[]]` — The cache key; a unit's root is its own (`<unit id>:…`), the entity its server nudges.
- `path: string` — The GET the kit's API client makes — ask for one row (`?status=open&pageSize=1`).
- `count?: (body: unknown) => number | undefined` — The count in the answer.
- `guard?: NavGuard` — Not fetched unless it passes; the item's own guard should be the same const.

## NotificationLinkFn

type. Declared in `packages/kit-ui/src/navigation/notificationLink.ts`.

One unit notification type's deep link.

```ts
type NotificationLinkFn = (data: Notification['data']) => string | null
```

## NotificationLinks

type. Declared in `packages/kit-ui/src/navigation/notificationLink.ts`.

A unit's `notificationLinks`.

```ts
type NotificationLinks = Readonly<Record<string, NotificationLinkFn>>
```

## PersonAttributes

type. Declared in `packages/kit-core/src/units/units.ts`.

What a plugin knows of an external person that its pages and queries scope by.

```ts
type PersonAttributes = ( /** `db` is limited to the organisation where row-level security is on; name the tenant anyway. */ ctx: { readonly db: Database; readonly config: AppConfig; readonly logger: Pick<Logger, 'warn'> }, person: ExternalPerson ) => Promise<Readonly<Record<string, unknown>>>
```

## PluginHeaderItem

type. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

One item in the app's top bar — a search box, a help button.

```ts
type PluginHeaderItem = PluginHeaderItemFields & SlotCode
```

Members of `PluginHeaderItemFields` (`packages/kit-ui/src/components/plugins/plugin-slots.ts`):

- `id: string` — Unique within the plugin; the React key is `<plugin id>:<id>`.
- `guard?: NavGuard` — The same guard semantics as a nav item or route (`useNavGuard`); hidden when it fails.
- `order?: number` — Ascending, default 0; ties break on plugin id, then item id — so the order never depends on install order.
- `placement?: PluginHeaderPlacement` — Default `end`.

## PluginHeaderPlacement

type. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

Where in the top bar a plugin header item sits.

```ts
type PluginHeaderPlacement = 'center' | 'end'
```

## PluginHomeCard

type. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

One card in Home's "what needs doing" section (`UiPlugin.homeCards`).

```ts
type PluginHomeCard = PluginHomeCardFields & SlotCode
```

Members of `PluginHomeCardFields` (`packages/kit-ui/src/components/plugins/plugin-slots.ts`):

- `id: string` — Unique within the plugin; the React key is `<plugin id>:<id>`.
- `guard?: NavGuard` — The same guard semantics as a nav item or route (`useNavGuard`); hidden when it fails.
- `order?: number` — Ascending, default 0; ties break on plugin id, then card id — never on install order.

## PluginMount

type.

One entry of the mount table in `api/index.ts`.

```ts
type PluginMount = readonly [string, MountedRouter, MiddlewareHandler?]
```

## PluginNavGroup

interface. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

A nav group, placed after a core item (`after`) or before a named core group (`before`, "Organisation" by default).

```ts
interface PluginNavGroup extends NavGroup
```

- `before?: string` — Insert before the core group with this label; appended when the label is not found.
- `after?: KitNavId` — Insert right after this kit item (`'home'` puts a domain between Home and Chat, inside the unlabelled top group that has no label for `before` to name).

Inherited from [`NavGroup`](ui-wiring.md#navgroup).

## PluginPublicMount

type. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

One UNAUTHENTICATED mount.

```ts
type PluginPublicMount = readonly [string, MountedRouter, PluginPublicMountOptions?]
```

## PluginPublicMountOptions

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

How the host guards one public mount before its router runs.

```ts
interface PluginPublicMountOptions
```

- `rateLimit?: { max: number; windowSeconds: number } | false` — Per-IP KV sliding window, its bucket named after the prefix (no two mounts share one).
- `bodyLimitBytes?: number` — Replaces the global 1 MB body cap for everything beneath this prefix, whatever the content type (JSON, `application/x-www-form-urlencoded`, `application/scim+json`…).

## PluginRequires

interface.

What `pnpm plugin check` verifies before an install, mirrored from the plugin's manifest.

```ts
interface PluginRequires
```

- `kit?: string` — A semver range over the kit version, e.g. `">=0.5.0 <1.0.0"`.
- `surfaces?: readonly string[]` — Surface ids that must still be present in the host (`feature-agents`…).
- `plugins?: readonly string[]` — `"knowledge >=1.0.0 <2.0.0"` — id and range in one string; `parseNote` has no maps.

## PluginRoute

type.

One page of a unit.

```ts
type PluginRoute = PluginRouteFields & SlotCode
```

Members of [`PluginRouteFields`](#pluginroutefields).

## PluginRouteFields

interface.

What a route says beside its code (`PluginRoute`).

```ts
interface PluginRouteFields
```

- `path: string` — A path under the tier's router — `/approvals`, `/approvals/:id`.
- `guard?: NavGuard` — The SAME guard its nav item uses, so a link never points at a page its reader cannot open.
- `tier?: PluginRouteTier` — Default `shell` — inside `Layout`, signed in with a tenant.

## PluginRouteTier

type.

```ts
type PluginRouteTier = 'shell' | 'noTenant' | 'public' | 'workspace'
```

## PluginSeedContext

interface.

Everything a plugin's `seed` (`pnpm seed`) and `seedDemo` (`pnpm seed --demo`) hooks are given.

```ts
interface PluginSeedContext
```

- `tenantId: string` — The seeded tenant (`acme`, or the single tenant).
- `ownerId: string`
- `demoId: (key: string) => string` — A fixed uuid for a demo row, already namespaced with the plugin's id — so two plugins that both seed `note:1` cannot collide, and re-running the seed adds nothing.
- `log: (line: string) => void`
- `units: PluginContext['units']` — The app's units (`kit.units`).
- `setFeature: (key: string, enabled?: boolean, tenantId?: string) => Promise<void>` — Turn a registered feature flag on (default) or off for one organisation — `tenantId`, or the seeded tenant — as a per-tenant override, the same row `/admin/feature-flags` writes.

## PluginSettingsTab

interface. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

One unit settings tab.

```ts
interface PluginSettingsTab extends TabConfig
```

- `guard?: NavGuard` — The same guard semantics as a nav item or route (`useNavGuard`); hidden when it fails.
- `group?: string` — The heading it sits under in the settings nav.

Inherited from [`TabConfig`](ui-kit-2.md#tabconfig).

## PublicOutsideMount

interface. Declared in `packages/kit-core/src/http/outside-mounts.ts`.

No session, no key.

```ts
interface PublicOutsideMount extends OutsideMountBase, PluginPublicMountOptions
```

- `readonly access: 'public'`

Inherited from `OutsideMountBase` (`packages/kit-core/src/http/outside-mounts.ts`):

- `` readonly path: `/api/${string}` `` — The exact path, below `/api` and outside `/api/hooks` (and outside `/api/<id>`, unless the mount is `public`: a vendor-held public path under the unit's own prefix).
- `readonly router: MountedRouter` — The router, or a loader (`() => import('./vendor-hook').then(m => m.router)`).
- `readonly reason: string` — Why the path cannot live under the unit's own prefix; printed by `pnpm plugin check`.

Inherited from [`PluginPublicMountOptions`](http.md#pluginpublicmountoptions).

## PublicSiteCsp

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

Developer-declared additions to the strict public CSP.

```ts
interface PublicSiteCsp
```

- `scriptSrc?: readonly string[]`
- `frameSrc?: readonly string[]`
- `imgSrc?: readonly string[]`
- `connectSrc?: readonly string[]`
- `formAction?: readonly string[]` — An origin, or a path of this site (`/submit`), which is pinned to the request's origin.

## PublicSiteFormPath

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

```ts
interface PublicSiteFormPath
```

- `path: string` — Exact path, e.g. `/forms/contact`.
- `bodyLimitBytes?: number` — Own body cap.
- `rateLimit?: { max: number; windowSeconds: number }` — Per-IP window; own bucket.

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
- `` cache?: { generation: (env: RegisteredBindings, config: AppConfig) => Promise<string | null> /** A function receives the request's pathname, for a path that may live longer than a page. */ ttlSeconds: number | ((pathname: string) => number) /** * Stored separately for each value: a format negotiated from `Accept`, for example. Return * `null` for no variant. Keep the set of values small and fixed, … `` — Omitted = no caching.

## PublicSiteVisitors

interface. Declared in `packages/kit-core/src/http/middleware/internal/public-types.ts`.

What PublicSitesDeclaration.visitors may say beside `true`.

```ts
interface PublicSiteVisitors
```

- `verify?: ( request: { form: Readonly<Record<string, string>>; ip: string }, site: VisitorSiteContext ) => boolean | Promise<boolean>` — Is a person, not a program, asking for a link? Run on `POST /__auth/request` before the address is read.
- `mail?: ( content: VisitorMailContent, site: VisitorSiteContext ) => VisitorMail | Promise<VisitorMail>` — The layout and words of the mail that carries a link.

## RouterLoader

type. Declared in `packages/kit-core/src/http/lazy-router.ts`.

A router loaded on first use.

```ts
type RouterLoader = () => Promise<Hono<AppEnv>>
```
