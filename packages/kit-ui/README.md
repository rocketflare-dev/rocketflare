# @rocketflare/kit-ui

React building blocks for the app's pages: the shell (layout, side nav, menus, banners), guards,
feature components (agent runs, chat, documents, knowledge facts, permissions), one hook per
concept over the kit's routes, the clients that talk to the server (fetch, route contracts, the
WebSocket, the AG-UI streams), the navigation model and the kit stylesheet. The app's pages lay
these blocks out; the blocks hold the logic.

**Not here:** the pages and the route table (the app's, under `apps/web/src/ui/`: `App.tsx`,
`kit.ts`, `nav.ts`, `pages/`, `brand/`, `theme.css`, `index.css`); the wire shapes every hook and
client parses (`kit-contracts`); the plugin UI kit a plugin imports (`kit-sdk`'s `ui-wiring` and
`ui-kit`, over this package). The rules every UI edit follows (design tokens, the data layer,
realtime, streaming, guards, the start-up bundle) are `.claude/rules/kit/ui.md`.

## Where it sits

Imports: `@rocketflare/kit-contracts`.

Imported by: `@rocketflare/kit-sdk` (the plugin UI kit re-exports its blocks) and
`@rocketflare/kit-testkit` (the UI assembly with no app). The app imports
it: every page, `apps/web/src/ui/kit.ts` (the assembly, `createKitUi`), `App.tsx`, and
`apps/web/src/ui/index.css` (`@rocketflare/kit-ui/styles.css`).

The kit packages are ordered kit-contracts, kit-core, kit-ai, kit-agents, kit-mcp,
kit-platform-cloudflare, kit-ui, kit-sdk, kit-cli. A package imports only packages earlier in that
order, and never the app. kit-ui imports no server package: it reaches the server over HTTP only.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the UI assembly, `createKitUi`: what the kit reads of the app (the UI counterpart of a server package's unit.ts) |
| `api/` | talking to the server: the fetch wrapper, the query client, query keys, route contracts, uploads |
| `components/` | components by feature, each folder named for what it shows |
| `components/shell/` | the app chrome: layout, side nav, user menu, org switcher, bell, banners, theme, the environment marker |
| `components/guards/` | route guards: signed in, admin, global admin, a feature guard |
| `components/plugins/` | the slots a plugin's UI renders into, and the UI extension registries |
| `components/identity/` | sign-in cards, provider icons, the dev accounts the sign-in page offers locally |
| `components/shared/` | the building blocks pages share, behind one barrel (`components/shared`) |
| `components/agents/` | agent runs: tables, badges, forms, asks, the run timeline, Home's agents figures |
| `components/agents/fields/` | one form field per JSON-schema type |
| `components/agents/forms/` | an agent's input form: from its schema, or a registered one |
| `components/agents/interrupts/` | answering an ask: the panel, its fields, the tool-call preview |
| `components/agents/timeline/` | a run's timeline: groups, rows, tool calls, results |
| `components/chat/` | chat bubbles, markdown, chat stats, thumbs feedback |
| `components/documents/` | document upload and ingest forms, search-hit highlighting, the search page's pure parts |
| `components/knowledge/` | knowledge facts and review items |
| `components/mcp/` | MCP connections |
| `components/permissions/` | the ability context, IfCan, the role badge, who may change which member |
| `display/` | pure functions that turn kit data into what a page shows, tested without a browser: dates and sizes, activity sentences, a delete's in-use counts, the domain-flow diagram. They serve pages the app owns, so no component folder of the kit is theirs to sit beside |
| `hooks/` | one hook per concept, `use<Concept>` (React Query over the kit routes, and UI state) |
| `navigation/` | the nav as data, the kit's nav items and guards, links out of notifications and settings |
| `streams/` | live data: AG-UI streams for chat and runs, SSE, the WebSocket client and its store |
| `styles/` | the look: the kit stylesheet (exported as `./styles.css`), the theme tokens, the stacked-table classes |

## Public, kit-internal and private

Every module has one of three tiers, and its path shows which:

- **Public:** listed in `package.json` `exports` and not under an `internal/` folder. An app, a
  domain or a plugin imports it by name, `@rocketflare/kit-ui/<subpath>`
  (`@rocketflare/kit-ui/hooks/useMembers`). The kit records every public name and its signature,
  and changes one only through a deprecation.
- **Kit-internal:** listed in `exports` under an `internal/` folder. Another kit package (or the
  kit's own tests) may import it; an app or a plugin never does. kit-ui has four:
  `components/agents/fields/internal/schemaFields`, `streams/internal/websocketClient`,
  `streams/internal/websocketStore` and `styles/internal/tokens`.
- **Private:** not listed in `exports`, so it does not resolve by name at all. Only this package's
  own files import it, by a relative path. Examples: the parts behind the `components/shared`
  barrel (`Modal.tsx`, `Toast.tsx`), `SchemaForm`'s field components and the timeline's rows.

An app or a plugin imports public subpaths only. An import containing `/internal/` is wrong
outside the kit, and an import of a private module does not resolve. What a page imports is the
module a block or area offers (the `components/shared` barrel, a hook, a component, a client),
never a block's parts. The stylesheet is the one non-module export: `@rocketflare/kit-ui/styles.css`.

## How it works

**The assembly.** The app calls `createKitUi({ units, nav, quickLinks, settings, brand, contracts,
queryKeys, dev })` once, in `apps/web/src/ui/kit.ts`, and wraps the tree in `KitUiProvider`
(`kit-ui.tsx`). `createKitUi` gates each unit's doors by its `{ domain }`, composes the nav and
merges every query-key family into `kitUi.queryKeys`. Blocks read it back: `useKitUi()` (throws
`KitUiMissingError` with no provider), `useBrand()` (the app's `brand`, else `NEUTRAL_BRAND`: no
mark, no drawing, so a leaf rendered alone never throws), `useContracts()` (the app's agent, flag,
realtime and role contracts, `UiContracts`; throws `KitUiMissingError` with no provider) and
`useDevBuild()` (the `dev` prop, false with no provider). `kitUi.devAccounts` is
`brandDevAccounts(brand)`, `devAccounts(brand.devAccountDomain, brand.devAccountsExtra)`
(`components/identity/dev-accounts.ts`, type imports only:
the assembly puts it in the main bundle; the buttons' labels are `dev-account-label.ts`, the
sign-in page's). kit-ui reads no `import.meta.env`: the app passes `dev={import.meta.env.DEV}`.

**Talking to the server (`api/`).**

- `api-client.ts`: `ApiError`, `parseErrorBody` (reuse it for any non-JSON transport),
  `setUnauthorizedHandler` / `notifyUnauthorized` (the global 401 path, coalesced), `api.upload`
  for a direct upload (presign → `PUT` to storage with `credentials: 'omit'` → confirm).
  `queryClient.ts` routes `QueryCache` and `MutationCache` 401s into it.
- `app-version.ts`: deploy skew. The tab's build (`<meta name="rf-build">`) against the server's
  (`X-App-Build`, read by `api-client.ts` on every answer; `/api/health` after a deploy closes the
  socket or the tab is shown again); a difference marks the tab stale (`useAppStale`), which
  `UpdateBanner` and `NavigationBridge` act on. `isChunkLoadError` and `reloadForUpdate` (once,
  a session-storage guard against a loop) are what `ErrorBoundary` and the `vite:preloadError`
  listener `KitUiProvider` installs use (`docs/CONCEPTS.md` §7, "Deploy skew").
- `route-call.ts`: `callRoute(route, { params, query, body, contracts }, options)` and
  `routeUrl(route, call)`: a request built from a route contract (`@rocketflare/kit-contracts`'s
  `routes/`), through `api`; a hook never writes a path. A full-page navigation (`/auth/:provider`)
  uses `pathOf`. `api.upload` builds its two calls from the uploads contracts with `pathOf`,
  loading them (`upload-routes.ts`) on the first upload so the start-up bundle carries neither.
- `query-keys.ts`: `queryKeys`, the kit's families only (a plain frozen object), plus
  `cleanFilters` and `toSearchParams`. `query-key-merge.ts`: `mergeQueryKeys`, which `createKitUi`
  calls once over the kit's families, the app's own (`createKitUi({ queryKeys })`, unprefixed roots
  allowed, a kit root a compile error) and every unit's. A root declared twice is refused
  (`QueryKeyRootCollisionError`, naming both). It is typed with `DeclaredBy`, so
  `kitUi.queryKeys` carries each family's own type and an undeclared root does not compile. The
  family roots are what `REALTIME_INVALIDATIONS` names; `agentRuns.all` is `['agent-run']`
  because that is the nudge's `entity`.

**Live data (`streams/`).**

- `internal/websocketClient.ts`: a singleton outside React. It opens `/ws?tenantId=` on the same origin
  (in development the Worker runs inside Vite, on the same port), backs off `min(1 s · 2^attempt, 30 s)` jittered in
  `[base/2, base]`; a close 1001/1012, or a reason "upgraded" / "new version" (the Worker was
  redeployed), reconnects in 100 ms without counting as a failure. It sends `{"type":"ping"}`
  every 30 s and parses events with `realtimeEventSchema`. It is the only writer of
  `internal/websocketStore.ts` (the one zustand store), whose `disconnectedAt` is kept at the first drop
  so `ConnectionBanner` measures the whole outage. `setFactory()` is the test seam: reset it in
  `afterEach`.
- `sse.ts`: `readSse(response, parse, onEvent, { signal })`, `SseFrameBuffer` (survives frames
  split across chunks), `parseSseFrame`. Each `data` goes through the parser the caller passes
  (`kitAguiEventSchema.safeParse`); unknown frames are dropped, never thrown. It imports no
  schema, which keeps `@ag-ui/core` out of the eager shell.
- `aguiStream.ts`: `runChatTurn({ conversationId, content, onEvent, signal })` posts and streams
  AG-UI with `credentials: 'include'` and `X-Requested-With`. A non-2xx before the stream is the
  shared error envelope, read with `parseErrorBody`; 503 `ai_not_configured` throws
  `AiNotConfiguredError` (`isAiNotConfigured()`), so the page renders a "configure AI" call to
  action instead of a toast. The frame order the chat UI relies on: `RUN_STARTED` →
  `CUSTOM kit.chat.ids` → `STATE_SNAPSHOT` → per model turn `TEXT_MESSAGE_START → CONTENT* → END`
  and `TOOL_CALL_START → ARGS → END → RESULT` → `CUSTOM kit.usage` → `RUN_FINISHED`.
- `runAguiStream.ts`: the run read-stream, the one GET (so a third-party client can point a bare
  `EventSource` at it), resuming with `?afterSeq=`, which beats an inbound `Last-Event-ID` when
  both arrive. A close with no terminal event means reconnect; reconnection lives in
  `hooks/useRunStream.ts`, not here.

**Navigation (`navigation/`).** `navigation.ts`: `NavigationBridge`, `navigateTo`, `hardNavigate`
(a full-page load: OAuth, dev login, logout), `loginUrl`, `safeReturnUrl`. `kit-nav.ts`: `KIT_NAV`
and the guard constants the kit's routes share with their nav items (a kit page's `RequireGuard`
is the constant its `KIT_NAV` item carries). `nav-config.ts`: the nav model (`composeNav`,
`filterNavConfig`, `activeNavTarget`); its private half, `nav-tree.ts`, holds the
drilled level a location opens and the walks over children and drill templates that the assembly
and `SideNav` make. `feature-guards.ts` exports only `featureGuard` and the
kit's own guard constants built with it (`KNOWLEDGE_FACTS_GUARD`). `notificationLink.ts` maps a
notification's `type` and `data` to a path (unknown → `null`), for both `NotificationsBell` and
the notifications page. `settings-path.ts`: `settingsTabPath(id)`. `route-preload.tsx`: loading a page's code early.
`lazyPage(() => import(...))` is a lazy page that keeps its loader (`preload()`, one import however
often it is called, reused by the page) and renders without suspending once its module is in;
`RoutePreloadProvider` takes the app's `<Route>` elements, the same ones its `<Routes>` render,
and derives its table from them (`preloadRoutesOf`: each route's path, its children, and the
`preload` of the first `lazyPage` in its element, so a page inside its guard counts); it starts
the address's page as it first renders (mounted above `AuthProvider`, so alongside the session
request) and gives `SideNav` `usePreloadRoute()`, which starts a link's page on pointer enter or
focus, once per path; `preloadRoute(routes, to)` is the match, React Router's ranking. `routePageOf(route)` is the page
a unit's route renders: its `load` as a `lazyPage` (one per loader, preloadable), else its
`Component`. A failed preload is forgotten, so the page's own load reports the error.

**Components.**

- The shell (`components/shell/`): `Layout` (slots `headerStart` = `OrgSwitcher`, `headerCenter`
  = the `center` plugin header items, `headerEnd` = the `end` plugin header items, then
  `NotificationsBell` and `UserMenu`, and `sidebarFooter`; with `createKitUi({ shell: { sideNav:
  false } })` (`KitShell`, read by `useShell()`) it renders no side nav at any width, no drawer
  and no menu button, the brand in the top bar at every width and `sidebarFooter` in it before
  `headerEnd` from `md` up, for an app whose nav is its own in `headerCenter`; its `workspace` prop gives a
  workspace-tier route the icon rail, no padding and the full height; below `lg` it draws the
  brand in the top bar, yielding to `headerStart` as `brandBesideHeaderStart` says (the drawer
  shows it where the bar does not), and its
  drawer opens under the bar, closes on a change of route and is the `#drawer-toggle` checkbox,
  read and written by the private `useDrawer.ts`), `SideNav` (the assembly's
  `nav`, filtered by `filterNavConfig`; one item active, the closest match, `activeNavTarget`; a
  live count is `NavItem.badgeKey` resolved by `useNavBadges()` inside it, from the kit's two keys
  or the assembly's `navBadges` sources; a group's `section`, `action` and data `rows` render
  there too, and an item's nested or drill children, the drilled level held by `useNavDrill`
  beside it; its brand row is the brand's `NavBrand` when it has one, else `LogoMark` and the
  name), `UserMenu` (the assembly's `userMenu` links after Notifications), the realtime trio
  (`WebSocketProvider`, `WebSocketStatus`, `ConnectionBanner`), `UpdateBanner` (a newer build is
  serving: `Layout` shows it as a thin bar above the top bar; a domain or plugin with its own
  shell takes it, and `useAppStale`, from `@rocketflare/kit-sdk/ui-kit`, and its test marks the
  tab stale with the test kit's `markAppStale` / `resetAppVersion`), `ErrorBoundary` (a chunk a deploy removed reloads
  once, then says a new version is available), `BrandFavicon`,
  `EnvironmentBadge` and `ThemeToggle`, which steps through the app's themes (`useThemes()`:
  `createKitUi({ themes })`, else `KIT_THEMES` in `kit-ui.tsx`).
- Plugins (`components/plugins/`): `PluginHeaderSlot` renders a placement's `UiPlugin.header`
  items, each guarded and isolated; `PluginHomeCards` renders `UiPlugin.homeCards` on Home the
  same way; an entry given `load` (`SlotCode`) renders without suspending once its module is in,
  every visible one's load started together (the private `slot-code.tsx`);
  `plugin-extensions.ts` has `uiExtensionsOf(units, key)` and `useUiExtensions(key)`.
- Guards (`components/guards/`): `ProtectedRoute`, `RequireGuard`, `AdminRoute`,
  `GlobalAdminRoute`. Permissions (`components/permissions/`): `AbilityProvider` unpacks
  `session.permissions`; `IfCan` / `IfCannot`; `RoleBadge` (labels and tones from
  `useContracts().roles`); `member-access.ts` (who may change which member).
- `components/shared/`: generic primitives, the visibility trio (`AccessPicker`, `AccessBadge`,
  `VisibilityModal`: the one wording of who can see a thing), `Provenance`, `DocumentCard` and
  `DocumentLink`, all free of markdown: this barrel is in the eager bundle.
- `components/chat/` (`Markdown`, `ChatBubble`, `StatRows`, `FeedbackThumbs`, `ChatStatsPanel`,
  `UnitChatCards`: the cards units' tools put under an answer) is for lazy chunks only: it carries
  the markdown renderer.
- An app that rebuilds its top bar from public modules has the kit's pieces: `EnvironmentBadge`,
  `useEnvironmentTitle` (the `[dev] ` / `[staging] ` title prefix `Layout` keeps) and
  `useNavBadges` (the counts `SideNav` shows). `PageHeader`'s `.page-header` and
  `.page-header-title` are class hooks an app's `index.css` may style.
- `components/agents/`: the blocks the agent pages compose: `RunTimeline` and its model, the
  action panel and its interrupts, `SchemaForm` / `JsonForm` / `FieldSet`, `RunsTable`,
  `RunStatusBadge`, `RunInputSummary`, `RunAgentModal` and `createFormFor` (the caller passes the
  app's `formFor`, from `apps/web/src/ui/pages/agents/forms/`), `agentMetrics.tsx` (compact tokens;
  costs under $1 keep four decimals), `home-runs.ts` (Home's figures). Lazy pages only: the
  timeline renders `Markdown`.
- `components/documents/`: Knowledge's add forms (`IngestTextForm`, `UploadDocumentForm`),
  `highlight.ts` (`<mark>` nodes, never HTML) and `knowledge-search.ts` (the search page's pure
  parts).
- `components/knowledge/`: knowledge facts: `FactParts` (`FactStateBadge`, `FactItem`,
  `FactDoubt`, the inline "Is this still right?", and `useCanSettle`), `PossibleMatch`,
  `ReviewItem`, `EntityFactsCard` (the chat card). Free of markdown and not in the eager barrel:
  only lazy pages (documents, knowledge, and chat through `ChatBubble`) import them.
- `components/mcp/McpConnectionsTable.tsx`: Settings → MCP's connected clients and Profile →
  Connected apps (`show: 'person' | 'organisation'`).

**Hooks (`hooks/`).** `useAuth` (the session, `status`, `selectTenant`, `logout`, `applySession`,
`useTenancyMode`), `usePermissions` (`can`, `cannot`, `isOwnerLevel`, `isAdminLevel`,
`isGlobalAdmin`; here `isAdminLevel` is `manage TenantMember`), `useNavGuard` (the one place nav
and route guards are decided), `useFeature` (in `usePermissions.ts`), then one file per resource.
The ones that are not obvious: `useProfile` also holds the avatar upload (`useUploadAvatar`,
`validateAvatarFile`, `AVATAR_ACCEPT`); `useGroups` is one `['groups']` family and `useMyGroups`
is the only one a plain member may call; `useAiUsage` keys on the preset and derives the window in
`queryFn`; `useSearch` (in `useDocuments.ts`) is mutation-style; `useKnowledge` keeps everything under `['knowledge']`,
which the server nudges, except the nav badge's count (`useKnowledgeReviewCount`,
`['knowledge-review-count']`), nudged to the affected reviewers only; `useLiveRun` (a run's stream
as a re-read cadence), `useMayAnswer` (the approver policy), `useCitationSources`.

**Display (`display/`).** `format.ts` (dates and sizes; the app picks the date vocabulary once
with `setDateWording({ year: 'always', timeAgo: 'long' })` in `ui/kit.ts`, never by editing the
file), `activity-words.ts` (an activity row as a
sentence), `group-in-use.ts` (the counts a 409 `group_in_use` carries), `domain-flows.ts` (the
layers of the domain-flow diagram: readers first, each layer ordered by its readers).

**Styles (`styles/`).** `kit.css` holds the kit's structure and primitives (`.surface-panel`,
`.data-table`, `.status-badge`, the shell), the token fallbacks, its own `@source` lines and the
safelist; `internal/tokens.ts` is `KIT_TOKENS`, the fallback value of every token; `stacked-table.ts` the
classes a table uses to stack below `sm` with one set of DOM nodes. The app's `index.css` imports
`@rocketflare/kit-ui/styles.css` and the app's `theme.css` sets the tokens; a rebrand never edits
`kit.css`.

## Where a new thing goes

- **A hook over a kit route:** `hooks/use<Concept>.ts`, calling `callRoute` with the route's
  contract, its keys under a `queryKeys` family (a new family in `query-keys.ts`, under `api/`). Server data
  lives only in the cache; a nudge invalidates a root, never carries data.
- **A block a page composes:** the feature folder of what it shows under `components/`
  (`components/agents/`, `components/knowledge/`). A primitive several features share goes in
  `components/shared/` and is exported through its barrel only if it is free of markdown and
  heavy dependencies (the barrel is eager).
- **View logic of a page the app owns, with no kit component beside it:** a pure function in
  `display/`, tested without a browser.
- **A nav item or guard the kit's routes share:** `navigation/kit-nav.ts`. A guard behind a feature
  flag: `featureGuard` in `navigation/feature-guards.ts`.
- **A new transport or stream:** `streams/` (live data) or `api/` (request and response).
- **A page or a route:** not here. Pages are the app's (`apps/web/src/ui/pages/`); the route table
  is the app's `App.tsx`.
- **A colour, font or radius:** not here. Tokens are the app's `theme.css`; `styles/internal/tokens.ts`
  holds only the fallbacks.

## Rules you must not break

- **No server package, no platform API.** kit-ui imports `@rocketflare/kit-contracts` and the
  shared UI libraries only; it runs in the browser. One copy of each shared library (React, React
  Router, TanStack Query, zustand, zod, CASL, the icons) across the app and every UI package:
  they are peers here. Test: `packages/kit-testkit/checks/config/ui-single-copy.test.ts`.
- **Server data lives only in the query cache.** Chat's in-flight text is the one exception, kept
  in local state until `RUN_FINISHED`; a read-stream carrying durable rows writes them into the
  cache. The WebSocket is a nudge: it invalidates roots and never carries a payload.
- **The start-up bundle stays small.** Nothing in the eager set (the `components/shared` barrel,
  the shell, the assembly, the wiring hooks) imports markdown, chat or `@ag-ui/core` at runtime;
  `sse.ts` takes its parser from the caller for that reason. Tests:
  `packages/kit-testkit/checks/config/ui-bundle.test.ts`, `packages/kit-tools/tests/config/ui-bundle-check.test.ts`.
- **Every UI folder is scanned by Tailwind.** `kit.css` carries this package's `@source` lines, or
  a class used only here is never generated. Test: `packages/kit-testkit/checks/config/ui-sources.test.ts`.
- **The themes are the app's list** (`createKitUi({ themes })`; `ThemeToggle`'s `initialTheme`
  decides the first theme as `theme-init.js` does). Tests: `tests/ui/theme-toggle.test.tsx`,
  `tests/ui/theme-fallback.test.tsx`, `packages/kit-testkit/checks/config/theme-agreement.test.ts`.
- **Token fallbacks are the token list.** Every token `kit.css` reads has a fallback in
  `styles/internal/tokens.ts`. Tests: `packages/kit-testkit/checks/config/kit-tokens.test.ts`,
  `packages/kit-testkit/checks/config/contrast.test.ts`.
- **A hook never writes a path.** Requests are built from route contracts (`callRoute`). Tests:
  `packages/kit-ui/tests/ui/route-pins-*.test.tsx`.
- **A query-key root is declared once.** Test: `packages/kit-ui/tests/ui/query-keys-collisions.test.ts`.
- **No product name in what a user sees.** Names come from the app's brand and `APP_NAME`.

## Testing it

The package's tests live in it, under `tests/<project>/`, and run in the package projects
(`pkg-*`, the counterparts of `api`, `ui`, `config`) over the test kit's fixture app
(`packages/kit-testkit/kit-app/`), never over the checkout's app. A test reaches its own package by a
relative path (its private modules included), another kit package by name (a public or
`internal/` entry, never a relative path out), the test kit by `@rocketflare/kit-testkit/…`, and
the fixture app by `@kit-app/<module>` (never `@/…`). `devDependencies` names the kit packages the tests import beyond the
package's own dependencies. In the kit repository, kit-only
tests hold that list and the import rule. The API tests need the test database (`pnpm test` starts it).

`tests/ui/` (components, hooks and clients in a browser-like environment, the route
and hook pins with their helpers in `tests/ui/helpers/`) and `tests/config/`. The app's
pages, theme and bundle guards stay in the app.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app the
gate never runs them, an edited package's included: they ran when the kit released it
(`docs/CONCEPTS.md` §13.6). To run them in an app (after editing the package, or after an upgrade merged a release into the edit): `pnpm test --kit kit-ui ui config packages/kit-ui/tests`
(`all` names every package).
`@rocketflare/kit-tools/gate/test-tiers` answers which packages run.

- All of them: `pnpm test ui config packages/kit-ui/tests`.
- One file: `pnpm test ui packages/kit-ui/tests/ui/sse.test.ts` (no database needed).
- A guard: `pnpm test config packages/kit-testkit/checks/config/ui-single-copy.test.ts`.
- The package alone: `pnpm --filter @rocketflare/kit-ui typecheck`.
