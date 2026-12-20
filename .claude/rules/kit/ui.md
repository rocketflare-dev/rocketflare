---
paths:
  - apps/web/src/ui/**
  - apps/web/vite.config.ts
  - apps/web/postcss.config.js
  - packages/kit-ui/src/**
---

# UI Patterns

React 19 + Vite, DaisyUI 5 on Tailwind v4, React Router 7, TanStack Query 5; served as Workers
Static Assets (SPA fallback). Dev: one Vite on :3000 runs the Worker inside it
(`@cloudflare/vite-plugin`), so `/api`, `/auth`, `/ws` and each plugin's `apiPrefixes` answer on the
same port; each installed plugin's aliases come from its manifest's `dev` block
(`packages/kit-tools/src/plugins/plugin-dev.mjs`); `DEV_PORT` / `DEV_ALLOWED_HOSTS` / `DEV_HOST`
(loopback unless set; `packages/kit-tools/src/setup/dev-ports.mjs`). A headless smoke check of the running app works with
Playwright on the installed Chrome (`chromium.launch({ channel: 'chrome' })`, a fresh profile; not
a dependency of the app: install it in a scratch directory outside the repository).

## Design tokens, not raw colours

- Themes are the app's list, `ui/themes.ts` (`createKitUi({ themes })`; the kit ships
  `rocketflare-light`, the default, and `rocketflare-dark`): each is a `@plugin "daisyui/theme"`
  block in `apps/web/src/shared/theme-tokens.css`, imported by `ui/index.css` and by any
  public-site stylesheet, and a `[data-theme]` block of semantic tokens in `ui/theme.css`. Those two files are the look and the only place a colour literal appears
  (rebrand steps: the header comment in `ui/theme.css`). Use DaisyUI semantic classes
  (`bg-base-200`, `badge-warning`) or the kit's tokens (`--surface-*`, `--border-*`, `--text-*`,
  `--tone-*`; `.surface-panel`, `.data-table`, `.status-badge`, `.text-muted`); **never
  `bg-blue-50`-style palette utilities**
- `packages/kit-testkit/checks/config/contrast.test.ts` (a kit check, `pnpm test config`) checks the
  emitted tokens against the WCAG floors; if you change a colour, run it. In an app a pair below
  its floor is a `⚠ [kit-check] contrast` line (pair, ratio, floor) and the test passes; a missing
  or unresolvable token fails. The kit's own tokens are held
  strictly in `tests/kit-only/kit-look-pins.test.ts`
- The brand is the app's: `src/brand.ts` (name, tagline, dev-account domain; plain data the seed
  reads too) and `ui/brand/` (the mark, the sign-in drawing), handed in as `createKitUi({ brand })`.
  Kit components read it through `useBrand()` and never name a brand value. The brand's
  components replace kit chrome without editing it: `AuthFrame` (the sign-in frame), `AuthBrand`
  (the mark and name in the kit sign-in frame's header, `{ name, size }`) and `NavBrand` (the side
  nav's brand row, `{ collapsed, name }`)
- The stylesheet: `ui/index.css` is the app's entry — it imports `theme-tokens.css`, `theme.css`,
  then the kit's `packages/kit-ui/src/styles/kit.css`, in that order (the tokens before the kit's rules; an
  `@import` after a rule is refused) — and an app's own rule goes at its end. `kit.css` holds the
  structure and primitives and no colour: never edit it to rebrand. A token the kit reads is in
  `KIT_TOKENS` (`packages/kit-ui/src/styles/internal/tokens.ts`), the `:where(:root)` fallbacks at the top of `kit.css` and both
  blocks of `theme.css`; the `kit-tokens` kit check (`packages/kit-testkit/checks/config/kit-tokens.test.ts`)
  fails a token the kit reads that nothing declares, and warns in an app when `theme.css` leaves one
  to its fallback. An app may add
  its own `@import` (a font) and pick its own `--color-secondary`: the app's tests hold only that
  its pieces agree, and the kit's exact look is pinned in `tests/kit-only/kit-look-pins.test.ts`
- Theme state is `data-theme` on `<html>` (`ThemeToggle`, stepping through `useThemes()`),
  mirrored to `localStorage['theme']`. To rename a theme, add one (high contrast) or ship one,
  change `ui/themes.ts`, `theme-tokens.css` and `theme.css` together;
  `packages/kit-testkit/checks/config/theme-agreement.test.ts` fails a listed theme either file lacks. The no-flash
  `public/assets/theme-init.js` names no theme: the build writes the list onto `<html>`
  (`uiBuildReport`, the kit plugin `vite.config.ts` calls, reads `ui/themes.ts`; the bundle check
  reads the built page back). Kit components never name a theme: read `useThemes()`
- Tailwind scanning is scoped (`source(none)` + explicit `@source` lines in `index.css`, including
  `../plugins/**/ui/**`, `../../../../packages/plugin-*/src/ui/**` for every plugin package's UI half
  and `../*/ui/**` for every app domain, without which a plugin or domain page
  renders unstyled; the kit's stylesheet scans the kit's own folders itself, relative to
  `kit.css`, and `packages/kit-testkit/checks/config/ui-sources.test.ts` holds both); unscoped, v4 scans the whole
  repo and DaisyUI emits a component per stray class-like word. Never `@source` node_modules without
  measuring. Safelist (`@source inline(...)`, in `kit.css`) only prop-built classes, never data or a dependency
- Heroicons only (kit-ui's `components/identity/ProviderIcons.tsx` marks use `currentColor`); `<details>/<summary>` dropdowns;
  `<dialog>` `Modal` capped at `max-h-[85vh]` — the BODY scrolls, title and actions stay; a child's
  `autoFocus` gets focus when it opens (React sets no attribute, so `showModal()` alone would not),
  or `initialFocus` (an id) names the field. Every way out (Escape, the backdrop, ×) is a request:
  it calls `onClose` and the dialog stays up until the caller sets `open` false, so a form with a
  draft can confirm first. The title names the dialog (`aria-labelledby`), `description` describes
  it, and `placement: 'end'` makes it a side panel. No new UI library without a stated reason in
  the PR

## Visual quality

**Before UI work, read `docs/design/DESIGN.md` if it exists** — the app's own visual system wins
over the defaults below. `pnpm design:lint` checks what a heuristic can see (`packages/kit-tools/src/design/ui-lint.mjs`),
and the guard reports it after every edit under `ui/**` or `plugins/*/ui/**`. An earned exception
is `// ui-allow <rule>: <reason>` on the line above; an allow with no reason is itself a finding.
In the kit repository a ban fails `design:lint` (exit 1). In an app every ban is a **warning**
(a `⚠` line naming the rule, file:line, reason and fix; exit 0): the look is the app's, so new UI
follows the rules, but a style the app chose is never forced to change.

**The craft floor** — every screen, before it ships:

- Contrast at the floors `contrast.test.ts` holds (text 4.5:1, control edges and focus 3:1)
- One type scale with a readable measure: prose at 65–75ch, never full-width paragraphs
- Every state: hover, focus, disabled, loading (a skeleton shaped like the content), error, empty
  (an `EmptyState` that says what to do next)
- The browser's own surfaces themed: selection, caret, scrollbars, the focus ring, link underline
  offset, tabular numerals wherever numbers line up
- Copy in the product's own words — the thing the person is doing, never the kit's internals or a
  raw event code
- One authored motion moment per screen at most; everything else is a short state transition

**Bans** — never right, so the lint fails on them:

- `gradient-text` — gradient-filled type reads as decoration and fails contrast at its pale end.
  Solid `--text-primary`; size and weight carry emphasis
- `eyebrow-label` — a small uppercase kicker above a heading repeats the heading and pushes it
  down. Context goes under the title (`PageHeader` / `SectionPanel` description)
- `glow-shadow` — a zero-offset or coloured halo is light from nowhere; it reads as a toy.
  Elevation is `--shadow-panel` / `--shadow-popover`
- `side-stripe` — a thick border on one side of a rounded box fights its own corner. Use a tone
  (`.tone-*`, `.status-badge`) or the icon and the words
- `emoji-icon` — emoji and symbol glyphs render differently per platform and carry no accessible
  name. Heroicons (`currentColor`), or the word
- `border-and-shadow` — elevation is declared once: a surface has a border OR a shadow
  (`.surface-panel` already chose)
- `raw-colour` / `palette-utility` — a literal colour or `bg-blue-50` ignores the theme, dark mode
  and the brand step. Tokens (`--surface-*`, `--text-*`, `--border-*`, `--tone-*`) or DaisyUI
  semantic classes; raw values live only in custom-property definitions and `theme-tokens.css`
- `tiny-type` — under 12px is unreadable for many people. `text-xs` (12px) is the floor; quieten
  with `.text-muted`, not size. DaisyUI's `-xs` controls are lifted to it in `packages/kit-ui/src/styles/kit.css`
- `hard-shadow` — an offset shadow with no blur is a print costume, not depth
- `nested-card` — a card inside a card doubles every edge and wastes the padding. Inside a
  `SectionPanel`, group with space, a `--border-subtle` divider or `.surface-inset`
- `decorative-background` — stripes, dots and grid paper behind content are noise. Flat
  `--surface-app` / `--surface-panel`

**Reflexes** — usually wrong, sometimes earned. The lint notes them and the guard asks once,
"does the brief earn it?":

- `identical-card-grid` — a grid of same-shaped icon cards is a menu pretending to be content; a
  list, a table or the nav usually says it better
- `hero-metric` — a giant number with a tiny label tells nobody what to do. Put the number in the
  work area it describes
- `decorative-chart` — a ring or sparkline with no question behind it. `RunsChart` / `TrendLine`
  only beside the number they explain
- `decorative-mono` — monospace is for code, ids and aligned figures, not a label costume
- `reflex-modal` — a form of three or more fields, or anything somebody acts on, is usually a page
  (see Conventions)
- `section-numbers` — "01 / 02" headings number what the layout already orders

## Data layer

- Imports: `@/ui/...`, `@rocketflare/kit-ui/...` and `@rocketflare/shared/...` (never a relative
  path into `packages/`); never
  import from `src/api`, `src/db` or `src/permissions` — the ability MATRIX is server code, the UI
  only unpacks rules
- From the kit's UI (`@rocketflare/kit-ui`: `components/`, `hooks/`, `api/`, `streams/`,
  `navigation/`, `display/`; `packages/kit-ui/README.md`) a page, the app's shell files, a domain or
  a plugin imports the module a block or area OFFERS — the `components/shared` barrel, a hook, a
  component, a module written for callers — never a block's own parts (`components/shared/Modal`,
  a timeline row, a private helper). Those are the package's public subpaths, one each; a part is
  not one, so an import of it does not resolve
- All HTTP via kit-ui's `api/api-client.ts` (`api.get/post/put/patch/delete/upload`): cookie credentials,
  typed `ApiError` from the shared envelope, a `schema` option that zod-parses the response with
  the same `@rocketflare/shared/<module>` schema the server uses. No `hono/client` RPC
- **A schema embedding an agent or flag key** (the agent list, a run, the flag admin contracts) is
  the app's: kit hooks and components read it from `useContracts()` (`KitContractsSlice<'agents'>`
  for a `…QueryOptions(contracts, …)` factory), never from the `@rocketflare/shared/ai/agents` or
  `features` composer, and name a type from `@rocketflare/shared/kit/<module>`. A page (the app's)
  may import the composer
- Server data lives ONLY in the query cache. One hook file per resource, `hooks/use<Resource>.ts`,
  exporting `xQueryOptions()` factories + `useX()` + mutation hooks; keys from the `queryKeys`
  factory in kit-ui's `api/query-keys.ts` (the kit's families) or a unit's own `query-keys.ts` — never
  inline key arrays. An app's own families outside a domain go to `createKitUi({ queryKeys })` in
  `ui/kit.ts`; `kitUi.queryKeys` merges them all and refuses a root declared twice. kit-ui's `api/queryClient.ts` is the
  module-level client
- Mutations live in the resource hook and invalidate via `queryKeys`. Write methods toast errors by
  default (`showErrorToast`). **Toasts are for errors only**: success shows in the UI itself (the
  row updates or goes, the form is clean again, the button reads "Copied" or "Sent", a
  `role="status"` line beside it); `showSuccessToast` / `successMessage` are deprecated, never pass them.
  The one exception is a toast that carries something to do, where the result is not on screen:
  `showToast(message, type, { action: { label: 'Open', to } })` (a router `Link`) or
  `{ action: { label: 'Undo', onClick } }`. The action dismisses the toast, and the third argument
  may still be a bare duration. `to` is an in-app path only (`/…`, `isSameOriginPath`): a `//…`,
  a URL or a scheme renders no link, and the toast shows without its action
- **Polling rules**: poll only while the server still owes an answer, the decision a pure function
  on the cached row — `refetchInterval: q => runPollInterval(q.state.data?.status)` (`RUN_POLL_MS`
  while **`runOwesAnswer`** = `queued || running`, deliberately NOT `isRunActive`, which includes
  `awaiting_input`; lists while any row owes one); documents `DOCUMENT_POLL_MS` while a row is
  `pending`. A nudged resource still polls (the socket may be down). Never poll a settled row or
  unconditionally; never fight `refetchInterval` with timers in tests
- Pagination meta is `{ page, pageSize, total, totalPages }`; every list renders
  `PaginationControls` (hides itself at one page). Forms: controlled inputs validated with the
  server's `@rocketflare/shared` schema, `FieldError` per field
- Files: `api.upload(target, file, { fields, schema })` is the direct upload — presign
  (`POST /api/uploads`), `PUT` the file straight to storage with exactly the answered headers and
  no cookie, then confirm, whose answer `schema` parses. Never post a file to the Worker. Check
  type/size with `@rocketflare/kit-contracts/files` first (`validateAvatarFile`) so 413/415 are a
  backstop. `<img src={user.avatarUrl}>` needs an `onError` fallback to initials —
  the object is tenant-scoped, the URL is not
- **A third-party provider with its own TanStack Query** escapes the global `onError`: give it a
  `QueryClient` mapping 401 → `notifyUnauthorized`, and pass `credentials` + `X-Requested-With`

## State

TanStack Query owns server state — never add a store for it. zustand owns only
kit-ui's `streams/internal/websocketStore.ts` (written by `streams/internal/websocketClient.ts`); theme/density are DOM attributes.

## Realtime — DB is the truth, the WebSocket is a nudge

- Realtime events never become state: `WebSocketProvider` invalidates query roots and the hooks
  re-fetch. The event → root map is **`REALTIME_INVALIDATIONS` / `invalidationsFor()` in
  `@rocketflare/shared/realtime`** (the provider reads the app's from `useContracts().realtime`,
  with every unit's `access.changed` roots); a new event type adds its roots there
  (`packages/kit-ui/tests/ui/websocket-provider.test.tsx` asserts each is a real family of `kitUi.queryKeys`)
- **Convention: the `entity` string of an `entity.changed { entity, id }` nudge IS the query-key
  family root** (`entity: 'agent-run'` → `queryKeys.agentRuns.all` = `['agent-run']`). Adding a
  resource: pick the root first, use the same string in the service's nudge and `query-keys.ts`,
  and never subscribe to the socket from a hook. Components read query state, never the socket

## Streaming (AG-UI over SSE)

- SSE is consumed with **`fetch`, never `EventSource`** (GET-only, cannot carry the CSRF header),
  through kit-ui's `streams/sse.ts`, never `api-client`'s `request()`. Transports, socket client,
  frame order: `packages/kit-ui/README.md`
- **Spec AG-UI frames carry no `event:` line**; the type is inside the JSON, so nothing may key on
  the SSE event field. A new event is an AG-UI type added to `kitAguiEventSchema`, or a CUSTOM
  member, in `@rocketflare/kit-contracts/ai/agui` first — an APP's CUSTOM events use its own prefix,
  never `kit.`
- **A read-stream carrying DURABLE rows writes them into the cache; only chat's in-flight text is
  local state** (`useChat.ts`). `useRunStream` is the ONLY writer of
  `['agent-run-agui', id]`, which must stay out of `REALTIME_INVALIDATIONS` (a nudge would wipe
  the live timeline). Merge purely, never append blindly
- **A read-stream closing with no terminal event means RECONNECT, not error** — the inverse of the
  chat write-stream, where the stream IS the run and a failure is a `RUN_ERROR`

## Guards

- One guard primitive, `RequireGuard`, decided in ONE place, `useNavGuard` (`AdminRoute` /
  `GlobalAdminRoute` are sugar). Coarse guards are `'admin'` (`manage
  TenantMember`: owner/admin/support/globalAdmin by default) and `'globalAdmin'`; fine gates are abilities
  (`{ action, subject }`, `<IfCan>` / `<IfCannot>`). Owner-ONLY actions (delete org, assign/strip
  owner) check `tenant.role === 'owner'` — `manage Tenant` is also held by support and global
  admins. A `SideNav` item uses the SAME guard as its page. All cosmetic; the server enforces.
  `RequireGuard`'s `fallback` renders in place of the redirect (an explanation where sending the
  reader home loses their place); absent, it redirects to `redirectTo` (home)
- **Feature flags**: gate with `{ feature: 'x' }` as a `NavGuard` or `useFeature('x')`, both
  reading `session.features`. **Never `{ action: 'access', subject: 'Feature:x' }`**: a global
  admin's `manage all` satisfies it, so they would see a nav item whose routes the server 404s. A
  `NavGuard` LIST means AND — `featureGuard(MY_FEATURE, { action: 'read', subject: 'Thing' })`;
  `{ any: [...] }` means OR (`{ any: ['admin', { feature: 'x' }] }`; an empty `any` passes nothing).
  One const per feature: in the app's own UI for an app's own flag (core ships none; the helper is
  `featureGuard`, `@rocketflare/kit-ui/navigation/feature-guards`), beside
  the route for a plugin's. Tests drive the REAL `useNavGuard`, for a global admin and an owner

## Identity

- An identity change (tenant switch, invitation accepted, logout, a global 401) goes through
  `replaceSession()` (kit-ui's `hooks/useAuth.tsx`). Never `queryClient.clear()` while observers
  are mounted: every observer loses the session query at once.
- A role renders through `useRoleLabel()` or `RoleBadge`, never the raw value with `capitalize`
  (an app's added role is labelled where it is declared). A role picker offers
  `useMemberAccess().offeredRoles` / `assignableRolesFor`.
- A control that creates, switches or deletes an organisation checks `useTenancyMode()` (hidden in
  single mode) and, to create, the session's `canCreateTenant`.

## Conventions

- **A page is layout and choices.** Route params, layout, copy, and which blocks and hooks it
  uses. A server call or its loading/error state goes in a resource hook (`hooks/use<Resource>.ts`),
  never `api` or `useQuery` in the page; a role or permission rule beyond one `can()` goes in a
  hook over a pure function (`useMemberAccess` over kit-ui's `components/permissions/member-access.ts`), so it can be
  tested without a screen; a form's rules and state go in a hook beside it; a pure model or
  formatter longer than a few lines goes in its own module beside it; a part another page reuses goes in
  `components/<area>/`. A component never imports a page: it takes what is the app's to choose
  (a registry, a callback) as a prop
- Check `components/shared/` before writing a modal, empty state, toast, pagination control or
  section panel
- **A header never cuts anything off.** `PageHeader`'s title wraps at every width. Its badges and
  actions are rows of their own that drop under the title when there is no room, so pass several as
  a fragment, letting each wrap. `SectionPanel` keeps its actions at the right end the same way
  and takes an `id` for a `#fragment`. `SearchInput` reports a trimmed search, reports at once on
  blur, and takes `inputRef`
- **A surface somebody is asked to ACT on is a page, not a modal** (own route and lazy chunk, no
  `role="dialog"`): the decision panel pinned ABOVE the content, **focus lands on its heading and
  never on the destructive button**, a non-approver sees one sentence rather than a disabled
  control, and a 409 is `alert-info` plus a refetch — no toast, no red
- **A countdown chooses its own tick rate from a pure function** (`expiryState` → 1 s under an
  hour, 1 min under a day, `null` beyond). **A growing list windows; it does not virtualise**, and
  auto-scroll fires only when the reader is at the bottom AND the last row's **id** changed
- **A live count in the nav is `NavItem.badgeKey` resolved in `SideNav`**, never a hook inside
  the nav (plain data for the pure, tested `filterNavConfig`), with **a dot on the icon when the
  nav is collapsed**. Configuring the nav (groups, children, counts, rows):
  `.claude/rules/kit/nav.md`
- **The shell's drawer is the `#drawer-toggle` checkbox** (kit-ui's private
  `components/shell/useDrawer.ts` reads and writes it). `Layout` closes it on every change of
  route, so never close it from a link's `onClick`; code that sets `checked` itself dispatches
  `change`, or the menu button's label and `aria-expanded` go stale. Below `lg` the drawer opens
  under the top bar and the bar draws the brand (`brandBesideHeaderStart` says when it gives way
  to `headerStart`, and the drawer shows it where the bar does not); never patch the drawer's markup with CSS in the app
- **A control on a phone takes a 44 px target**: `pointer-coarse:min-h-11` (with
  `pointer-coarse:min-w-11` for an icon button), or `kit.css`'s `.touch-target` where the control
  must keep its drawn size (a badge, a link in small text). The top bar fits a 360 px row: a
  `headerStart` item shrinks (`min-w-0`, a truncating label), the controls after it do not
- **A notification's `data` is its deep link** (kit-ui's `navigation/notificationLink.ts`, unknown → `null`),
  shared by the bell AND the list
- **Dates are written by kit-ui's `display/format.ts`** (`formatDate`, `formatDateTime`,
  `timeAgo`, `timeAgoShort`). The vocabulary is the app's: `setDateWording({ year, timeAgo })`
  once in `ui/kit.ts`, never an edit to the kit file
- kit-ui's `components/chat/` (`Markdown`, `ChatBubble`, `StatRows`) is NOT in the eager `components/shared`
  barrel. Import it by path ONLY from `pages/chat/**`, `pages/agents/**`, `components/agents/**` (reached
  only from those lazy pages) and `pages/documents/DocumentViewPage.tsx`; nothing under `components/shared` may import a markdown
  renderer (`packages/kit-testkit/checks/config/ui-bundle.test.ts` checks the source, and `packages/kit-tools/bin/check-ui-bundle.mjs`
  checks the built chunks after every `pnpm build`). `Markdown` shows images as links
  (`MarkdownImageLink`, also for a plugin's own renderer): text from a model or document must not make the
  browser fetch anything by itself. Model output renders through `Markdown`
  (`skipHtml`; a link to an app page navigates in the app, `appPathOf`; every other link opens a
  new tab, `noopener`), never `dangerouslySetInnerHTML`; user text verbatim
  (`whitespace-pre-wrap`)
- **A lazy page in the route table keeps its loader**: `lazyPage(() => import(...))`
  (`@rocketflare/kit-ui/navigation/route-preload`), never a bare `lazy()`. The routes are written
  once, as values (`APP_ROUTES`, `SHELL_ROUTES`) that `App.tsx`'s `<Routes>` and
  `RoutePreloadProvider` both read; the provider finds each route's page in its element (inside its
  guard), starts the address's page with the session request, and a `SideNav` link's on hover or
  focus; a page whose module is in renders without suspending. A new route goes in one of those
  values, never in a `<Routes>` of its own the provider cannot see. A unit's route renders through
  `routePageOf`: a `load` route preloads, a `Component: lazy()` one loads when it renders
- Heavy dependencies stay in a lazy chunk, never reached from the shared barrel, `App.tsx`,
  `SideNav` or an eager hook; when you touch an import, compare `pnpm web build` before/after
- **The start-up set is three files and a stylesheet**, plus one for the installed plugins:
  `vite.config.ts` groups what the entry imports statically (`$initial`) into the entry, a
  `vendor` chunk and a `plugins` chunk (each plugin's eager `ui/index.ts` and the contracts it
  reads), so no lazy page joins them, the entry stays the app's, and the count does not move with
  the import graph. `packages/kit-tools/bin/check-ui-bundle.mjs` checks the app's ceilings
  (`uiBuildReport({ startUp, views })` in `vite.config.ts`: files and gzip bytes of JavaScript for
  a first visit, and for Home's lazy sections beyond it; a plugin's share and its chunk are not
  counted, nor the stylesheet). The ceilings are a tripwire for an accident (a whole library
  landing in start-up), set well above today's numbers; the structural checks below hold the
  shape. A ceiling crossed is only ever a **warning**, in the kit repository
  as in an app: the build exits 0 and prints a `⚠` line with the measure, the ceiling and each file
  that loads (look at what reached start-up, then trim it or raise the ceiling with the reason in
  the commit), and so is a view naming a module the build no longer contains (point it at the page
  or drop it). Chunk discipline warns in an app: a heavy library (`recharts`, `drizzle-cube`,
  `react-markdown`, and the app's own, `uiBuildReport({ eagerForbidden })`) in any file of the
  start-up set (the entry or the `vendor` chunk), the run workspace not its own chunk, a start-up module only
  a lazy import reaches, a plugin's module in the entry chunk, and (at the source,
  `packages/kit-testkit/checks/config/ui-bundle.test.ts`) a markdown renderer imported by `components/shared`. In the kit
  repository each of these fails (`tests/kit-only/ui-bundle-discipline.test.ts` for the
  source half). It fails everywhere on protobuf in any chunk, on not exactly one entry, on a
  second copy of a shared library among the bundle's modules, and on a missing or stale build
  report. One copy is held at resolution too: a
  library the app and a UI package share (`UI_SHARED_LIBRARIES`, `packages/kit-tools/src/repository/source-roots.mjs`)
  is the package's `peerDependency`, and `packages/kit-testkit/checks/config/ui-single-copy.test.ts` fails a package
  that resolves its own copy
- **Visibility**: `AccessPicker` / `AccessBadge` / `VisibilityModal` are the ONE wording of
  "who can see this". Render them only where the save would succeed; offer an admin every group, a
  member only `useMyGroups()` (what `resolveRequestedVisibility` accepts). An EMPTY selection is
  WARNED about, never blocked

## Tests

`tests/ui/` (jsdom + Testing Library; `fetch` via `stubFetch()` route tables, no MSW) — run with
`pnpm web test:ui`. Wrap with `renderWithProviders(ui, { session })` — it mounts the app's UI assembly
(`ui/kit.ts`; `{ kitUi: testKitUi(...) }` for a block on its own); `makeSession()` builds a
post-parse session whose `permissions` come from the real matrix via `packRules(buildAbility(...))`.

## Plugins

A plugin's UI (`UiPlugin`, `src/plugins/<id>/ui/`): `.claude/rules/kit/plugin-ui.md`.

A plugin's top-bar control is a `UiPlugin.header` item rendered by `PluginHeaderSlot`, never an
edit to `Layout` or `App.tsx`: each item sits behind its own guard and error boundary (and its own
`Suspense` when it is a `lazy()` rather than a `load` loader), so a header item that throws must
render nothing rather than break the shell. A card on Home is a
`UiPlugin.homeCards` entry rendered by `PluginHomeCards` the same way, never an edit to `Home.tsx`.
Home's work areas are `pages/home-sections.ts` entries, each owned by its feature and fed by one
`GET /api/home/summary`; an app adds its own area there. The core quick links are data in
`pages/home-links.ts` (destinations, no longer rendered on Home), handed to the UI assembly
(`ui/kit.ts`) and read from it (`useKitUi().quickLinks`), never from the page.
