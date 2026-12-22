# `@rocketflare/kit-sdk/ui-wiring`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/ui-wiring.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The WIRING half of the UI kit — the only host module a plugin's `ui/index.ts` may import.

**Functions:** [`defineDomainUi`](#definedomainui) · [`useNavGuard`](#usenavguard) · [`withPages`](#withpages)

**Constants:** [`featureGuard`](#featureguard) · [`isGuardList`](#isguardlist)

**Interfaces:** [`AgentForm`](#agentform) · [`AgentFormProps`](#agentformprops) · [`AgentOutput`](#agentoutput) · [`AgentOutputProps`](#agentoutputprops) · [`ChatCardContext`](#chatcardcontext) · [`ChatCardProps`](#chatcardprops) · [`DomainUiDefinition`](#domainuidefinition) · [`NavBadgeSource`](#navbadgesource) · [`NavDrillItem`](#navdrillitem) · [`NavGroup`](#navgroup) · [`NavLinkItem`](#navlinkitem) · [`NavNestedItem`](#navnesteditem) · [`NavRow`](#navrow) · [`NavRowsDrill`](#navrowsdrill) · [`PluginNavGroup`](#pluginnavgroup) · [`PluginPages`](#pluginpages) · [`PluginSettingsTab`](#pluginsettingstab) · [`QuickLink`](#quicklink) · [`TabConfig`](#tabconfig) · [`UiDomain`](#uidomain) · [`UiPlugin`](#uiplugin) · [`UnitSection`](#unitsection) · [`UnitSectionProps`](#unitsectionprops) · [`UserMenuLink`](#usermenulink)

**Types:** [`AnyUiDomain`](#anyuidomain) · [`AnyUiPlugin`](#anyuiplugin) · [`ChatCards`](#chatcards) · [`NavBadgeTone`](#navbadgetone) · [`NavConfig`](#navconfig) · [`NavGroupAction`](#navgroupaction) · [`NavGuard`](#navguard) · [`NavItem`](#navitem) · [`NavRowsSource`](#navrowssource) · [`PluginHeaderItem`](#pluginheaderitem) · [`PluginHeaderPlacement`](#pluginheaderplacement) · [`PluginHomeCard`](#pluginhomecard) · [`PluginRoute`](#pluginroute) · [`PluginRouteTier`](#pluginroutetier) · [`UiUnit`](#uiunit)

## AgentForm

interface. Declared in `packages/kit-ui/src/components/agents/forms/types.ts`.

```ts
interface AgentForm<Draft = unknown>
```

- `initial: Draft`
- `schema: z.ZodType<unknown, unknown>` — The shared input schema; its OUTPUT is what gets posted as `input`.
- `Component: ComponentType<AgentFormProps<Draft>>`

## AgentFormProps

interface. Declared in `packages/kit-ui/src/components/agents/forms/types.ts`.

```ts
interface AgentFormProps<Draft = unknown>
```

- `value: Draft`
- `onChange: (value: Draft) => void`
- `issues?: readonly { path: readonly PropertyKey[]; message: string }[]` — zod issues from the last failed submit, for `fieldErrorFor`.
- `disabled?: boolean`

## AgentOutput

interface. Declared in `packages/kit-ui/src/components/agents/outputs/types.ts`.

```ts
interface AgentOutput<Output = unknown>
```

- `schema: z.ZodType<Output, unknown>`
- `Component: ComponentType<AgentOutputProps<Output>>`
- `artifacts?: (output: Output, runId: string) => AgentArtifact[]` — Artifacts derived from the output for an agent that declares none of its own.

## AgentOutputProps

interface. Declared in `packages/kit-ui/src/components/agents/outputs/types.ts`.

```ts
interface AgentOutputProps<Output = unknown>
```

- `output: Output`
- `runId: string`

## AnyUiDomain

type. Declared in `packages/kit-sdk/src/plugin-types.ts`.

```ts
type AnyUiDomain = UiDomain<SharedPlugin>
```

Members of [`UiDomain`](plugin-types-2.md#uidomain).

## AnyUiPlugin

type. Declared in `packages/kit-sdk/src/plugin-types.ts`.

```ts
type AnyUiPlugin = UiPlugin<SharedPlugin>
```

Members of [`UiPlugin`](plugin-types-2.md#uiplugin).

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

Inherited from [`ChatCardContext`](plugin-types.md#chatcardcontext).

## ChatCards

type. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

A unit's chat cards (`UiPlugin.chatCards`), by card name.

```ts
type ChatCards = Readonly<Record<string, LazyExoticComponent<ComponentType<ChatCardProps>>>>
```

## defineDomainUi

function. Declared in `packages/kit-sdk/src/domain.ts`.

The UI half.

```ts
function defineDomainUi< const S extends SharedPlugin, const Q extends Readonly<Record<string, unknown>> | undefined = undefined, >(definition: DomainUiDefinition<S> & { readonly queryKeys?: Q }): DefinedUiDomain<S, Q>
```

## DomainUiDefinition

interface. Declared in `packages/kit-sdk/src/plugin-types.ts`.

The UI half of a domain.

```ts
interface DomainUiDefinition<S extends SharedPlugin = SharedPlugin> extends Omit<UiPlugin<S>, 'shared'>
```

- `id: S['id']`
- `shared: S`
- `dependsOn?: readonly string[]` — The units whose page slots this domain's `sections` fill.

## featureGuard

const. Declared in `packages/kit-ui/src/navigation/feature-guards.ts`.

`featureGuard(MY_FEATURE, { action: 'read', subject: 'Thing' })` → the flag AND the permission.

```ts
const featureGuard = (feature: NavGuard, guard: NavGuard): NavGuard => …
```

## isGuardList

const. Declared in `packages/kit-ui/src/hooks/useNavGuard.ts`.

`Array.isArray` widens a `readonly T[]` to `any[]` rather than narrowing the union, so this.

```ts
const isGuardList = (guard: NavGuard): guard is readonly NavGuard[] => …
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

## NavBadgeTone

type. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

How a count stands out.

```ts
type NavBadgeTone = 'warning' | 'accent'
```

## NavConfig

type. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

```ts
type NavConfig = (NavItem | NavGroup)[]
```

## NavDrillItem

interface. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

An area with a nav of its own.

```ts
interface NavDrillItem extends NavItemFields
```

- `to?: string`
- `display: 'drill'`
- `children: NavConfig`

Inherited from `NavItemFields` (`packages/kit-ui/src/navigation/nav-config.ts`):

- `label: string`
- `icon: ComponentType<{ className?: string }>`
- `guard?: NavGuard` — Hidden unless `useNavGuard()` allows it.
- `badge?: number` — Optional count after the label
- `badgeKey?: string` — A live count resolved by `useNavBadges()`.
- `badgeTone?: NavBadgeTone`
- `badgeLabel?: string` — A word after a quiet count (`2 running`, `3 open`), shown with it and spoken by a screen reader in place of `items`.
- `activeOn?: readonly string[]` — More paths this item stands for (`['/shipments', '/returns']` on an "Orders" item).
- `notActiveOn?: readonly string[]` — Paths under `to` (or under an `activeOn` path) where this item is NOT active, because a sibling item owns them.

## NavGroup

interface. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

```ts
interface NavGroup
```

- `label?: string`
- `section?: string` — A section heading over this group and the unlabelled groups after it, until the next group that names a section or carries a `label` (which is its own heading).
- `action?: NavGroupAction` — An action drawn first in the group, as a row like its items (`New project`).
- `rows?: NavRowsSource` — Items from data, above `items`.
- `items: NavItem[]`

## NavGroupAction

type. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

A group's action (`New project`).

```ts
type NavGroupAction = { label: string icon: ComponentType<{ className?: string }> /** Hidden unless it passes, like an item. The group's own items still decide if it shows. */ guard?: NavGuard } & ( | { to: string; event?: never } | { /** * Dispatched as `new CustomEvent(event)` on `window` when pressed, after the mobile drawer * closes: the app or the unit listens for it (opens a launcher, a dial …
```

Also:

- `label: string`
- `icon: ComponentType<{ className?: string }>`
- `guard?: NavGuard` — Hidden unless it passes, like an item.

## NavGuard

type. Declared in `packages/kit-ui/src/hooks/useNavGuard.ts`.

Coarse role flags for routing (`AdminRoute` / `GlobalAdminRoute` semantics), a CASL `{ action, subject }` pair for per-page checks, a feature flag, a list meaning AND, or `{ any }` meaning OR.

```ts
type NavGuard = | 'admin' | 'globalAdmin' | { action: string; subject: string } /** * A feature flag: satisfied by `session.features`, NEVER by the ability. A global admin * holds `manage all`, which in CASL covers `access` on every `Feature:` subject, so an ability * check would show them a surface the deployment does not ship — and the server, which reads the * same array, would 404 the routes u …
```

## NavItem

type. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

```ts
type NavItem = NavLinkItem | NavNestedItem | NavDrillItem
```

## NavLinkItem

interface. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

An item without children.

```ts
interface NavLinkItem extends NavItemFields
```

- `to: string`
- `display?: never`
- `children?: never`

Inherited from `NavItemFields` (`packages/kit-ui/src/navigation/nav-config.ts`):

- `label: string`
- `icon: ComponentType<{ className?: string }>`
- `guard?: NavGuard` — Hidden unless `useNavGuard()` allows it.
- `badge?: number` — Optional count after the label
- `badgeKey?: string` — A live count resolved by `useNavBadges()`.
- `badgeTone?: NavBadgeTone`
- `badgeLabel?: string` — A word after a quiet count (`2 running`, `3 open`), shown with it and spoken by a screen reader in place of `items`.
- `activeOn?: readonly string[]` — More paths this item stands for (`['/shipments', '/returns']` on an "Orders" item).
- `notActiveOn?: readonly string[]` — Paths under `to` (or under an `activeOn` path) where this item is NOT active, because a sibling item owns them.

## NavNestedItem

interface. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

An item with a few sibling pages under it, rendered indented below it and expanded or collapsed in place by its chevron.

```ts
interface NavNestedItem extends NavItemFields
```

- `to?: string`
- `display?: 'nested'`
- `children: NavLinkItem[]`

Inherited from `NavItemFields` (`packages/kit-ui/src/navigation/nav-config.ts`):

- `label: string`
- `icon: ComponentType<{ className?: string }>`
- `guard?: NavGuard` — Hidden unless `useNavGuard()` allows it.
- `badge?: number` — Optional count after the label
- `badgeKey?: string` — A live count resolved by `useNavBadges()`.
- `badgeTone?: NavBadgeTone`
- `badgeLabel?: string` — A word after a quiet count (`2 running`, `3 open`), shown with it and spoken by a screen reader in place of `items`.
- `activeOn?: readonly string[]` — More paths this item stands for (`['/shipments', '/returns']` on an "Orders" item).
- `notActiveOn?: readonly string[]` — Paths under `to` (or under an `activeOn` path) where this item is NOT active, because a sibling item owns them.

## NavRow

interface. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

One row a group's `rows` source produced.

```ts
interface NavRow
```

- `to: string`
- `label: string`
- `id?: string` — The record's id.

## NavRowsDrill

interface. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

The panel each row of a source drills into (`NavRowsSource.drill`), as a template.

```ts
interface NavRowsDrill
```

- `children: NavConfig`

## NavRowsSource

type. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

Rows that come from data.

```ts
type NavRowsSource = NavRowsFields & ( | { /** The records in the answer, as rows, in the order to show them. */ select: (body: unknown) => readonly NavRow[] drill?: never } | { /** The records in the answer, as rows carrying their ids, in the order to show them. */ select: (body: unknown) => readonly (NavRow & { id: string })[] drill: NavRowsDrill } )
```

Members of `NavRowsFields` (`packages/kit-ui/src/navigation/nav-config.ts`):

- `queryKey: readonly [string, ...unknown[]]` — The cache key; a unit's root is its own (`<unit id>:…`), so its nudge refreshes the rows.
- `path: string` — The GET the kit's API client makes (`/api/<id>/projects?pageSize=6`).
- `icon: ComponentType<{ className?: string }>`
- `guard?: NavGuard` — Hidden (and not fetched) unless it passes; the group shows while it passes, even with no items.
- `max?: number` — At most this many rows (default 5); past it the `more` link shows.
- `empty?: string` — A muted line when there are no rows ("No projects yet").
- `more?: { to: string; label: string }` — Where "all of them" lives, shown when the rows were cut at `max`.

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

## PluginNavGroup

interface. Declared in `packages/kit-ui/src/navigation/nav-config.ts`.

A nav group, placed after a core item (`after`) or before a named core group (`before`, "Organisation" by default).

```ts
interface PluginNavGroup extends NavGroup
```

- `before?: string` — Insert before the core group with this label; appended when the label is not found.
- `after?: KitNavId` — Insert right after this kit item (`'home'` puts a domain between Home and Chat, inside the unlabelled top group that has no label for `before` to name).

Inherited from [`NavGroup`](#navgroup).

## PluginPages

interface. Declared in `packages/kit-sdk/src/assembly.ts`.

What a plugin's UI assembly attaches to its engine's UI half.

```ts
interface PluginPages
```

- `readonly routes?: readonly PluginRoute[]`
- `readonly nav?: readonly PluginNavGroup[]`
- `readonly settingsTabs?: AnyUiPlugin['settingsTabs']`
- `readonly homeLinks?: readonly QuickLink[]`
- `readonly homeCards?: readonly PluginHomeCard[]`
- `readonly header?: readonly PluginHeaderItem[]`

## PluginRoute

type. Declared in `packages/kit-sdk/src/plugin-types.ts`.

One page of a unit.

```ts
type PluginRoute = PluginRouteFields & SlotCode
```

Members of [`PluginRouteFields`](plugin-types.md#pluginroutefields).

## PluginRouteTier

type. Declared in `packages/kit-sdk/src/plugin-types.ts`.

```ts
type PluginRouteTier = 'shell' | 'noTenant' | 'public' | 'workspace'
```

## PluginSettingsTab

interface. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

One unit settings tab.

```ts
interface PluginSettingsTab extends TabConfig
```

- `guard?: NavGuard` — The same guard semantics as a nav item or route (`useNavGuard`); hidden when it fails.
- `group?: string` — The heading it sits under in the settings nav.

Inherited from [`TabConfig`](ui-kit-2.md#tabconfig).

## QuickLink

interface. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

A Home quick link (`UiPlugin.homeLinks`, and the app's own core links in `pages/home-links.ts`).

```ts
interface QuickLink
```

- `to: string`
- `label: string`
- `description: string`
- `icon: ComponentType<{ className?: string }>`
- `guard?: NavGuard`

## TabConfig

interface. Declared in `packages/kit-ui/src/components/shared/URLTabs.tsx`.

```ts
interface TabConfig
```

- `id: string`
- `label: string`
- `content: ReactNode`
- `icon?: ReactNode`
- `badge?: ReactNode` — A count beside the label — drawn as a small badge — or a node that draws its own (a tab that shows two counts, each in its own colour and words).

## UiDomain

interface. Declared in `packages/kit-sdk/src/plugin-types.ts`.

```ts
interface UiDomain<S extends SharedPlugin = SharedPlugin> extends UiPlugin<S>
```

- `readonly id: string`
- `readonly kind: 'domain'`
- `readonly dependsOn?: readonly string[]` — Always set by `defineDomainUi` (`[]` when none); optional so a hand-built one still types.

Inherited from [`UiPlugin`](plugin-types-2.md#uiplugin).

## UiPlugin

interface. Declared in `packages/kit-sdk/src/plugin-types.ts`.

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

type. Declared in `packages/kit-sdk/src/plugin-types.ts`.

The UI twin of `ServerUnit` (`apps/web/src/units/ui.ts`; gated by `createKitUi`).

```ts
type UiUnit = AnyUiPlugin & { readonly id: string readonly kind: 'plugin' | 'domain' /** A domain's UI edges (`defineDomainUi({ dependsOn })`); a plugin has none. */ readonly dependsOn?: readonly string[] }
```

Members of [`AnyUiPlugin`](plugin-types.md#anyuiplugin).

Also:

- `readonly id: string`
- `readonly kind: 'plugin' | 'domain'`
- `readonly dependsOn?: readonly string[]` — A domain's UI edges (`defineDomainUi({ dependsOn })`); a plugin has none.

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

## useNavGuard

function. Declared in `packages/kit-ui/src/hooks/useNavGuard.ts`.

```ts
function useNavGuard(): (guard: NavGuard | undefined) => boolean
```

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

## withPages

function. Declared in `packages/kit-sdk/src/assembly.ts`.

The UI half of a plugin as installed.

```ts
function withPages<E extends UiEngine>( engine: E, pages: PagesArg ): Assembled<E, UiPlugin<E['shared']>, PageSlot>
```
