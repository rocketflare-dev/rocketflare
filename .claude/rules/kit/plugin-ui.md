---
paths:
  - apps/web/src/plugins/*/ui/**
  - apps/web/src/plugins/*/ui.ts
  - packages/plugin-*/src/ui/**
---

# A plugin's UI (`UiPlugin`: the assembly `apps/web/src/plugins/<id>/ui.ts`, else `ui/index.ts`)

The browser half of the plugin seam (`apps/web/src/plugins/KIT.md` holds the rest: the barrels,
the boundaries, namespacing, the server slots). Paths below are under `apps/web/src/`. The
kit's own UI conventions (`.claude/rules/kit/ui.md`) apply to a plugin's pages as well.

- **Nothing in the shell names a plugin** — `App.tsx` (routes and `PluginHeaderSlot`), `SideNav`,
  `SettingsLayout`, `Home.tsx` and `agents/forms` (`CORE_AGENT_FORMS` + each plugin's
  `agentForms`) read the app's UI assembly (`ui/kit.ts`, `useKitUi()`), which also merges the query families.
- **The UI assembly attaches the pages.** The scaffold's `ui.ts` calls `withPages(engineUi, {
  routes, nav, settingsTabs, homeLinks, homeCards, header })` (`@rocketflare/kit-sdk/ui-wiring`) on
  the engine's UI half (the package's `./ui`: query keys, agent forms,
  extensions, no page); the UI barrel
  imports `ui.ts`. Both ship in the main bundle under the rule below.
- **The UI entry ships in the MAIN bundle**, so it wires and nothing else. `routes` are per tier
  (`shell`, `noTenant`, `public`, and `workspace`: inside `Layout`, tenant and `guard` still
  enforced, icon-rail nav, no padding, the page fills the viewport under the header with `h-full`)
  and each gives its page as `load: () => import('./pages/X')` (write this: the host preloads it on
  a deep link and on its nav link's hover, and renders it without suspending once in) or
  `Component: lazy(() => import('./pages/X'))` — every dynamic `import()` a `load` or inside
  `lazy`. Runtime imports are limited to `react`,
  `@heroicons/react/24/outline`, `@rocketflare/shared/*` (an app-owned package only: a published
  plugin never imports the app's contracts), the plugin package's own `./ui` and
  `./contracts`, and `@rocketflare/kit-sdk/ui-wiring` (type-only are free; `useNavGuard` and
  `featureGuard` come through it); `packages/kit-testkit/checks/config/plugins.test.ts` enforces both.
- **The UI kit is two modules.** `@rocketflare/kit-sdk/ui-wiring` (`NavItem`, `NavGroup`, `NavGuard`,
  `TabConfig`, `QuickLink`, `useNavGuard`, `featureGuard`) is the entry's kit module;
  `@rocketflare/kit-sdk/ui-kit` (`components/shared`, `showToast`, `SideNav` for a REAL-nav test…) is for a
  lazy PAGE, and so is `@rocketflare/kit-sdk/ui-runs` (`useAgentRun`, `useLiveRun`, `RunTimeline`,
  `RunStatusBadge`: one agent run shown live, kept apart because the timeline carries markdown).
- **`nav`**: groups, children, guards and badges are `.claude/rules/kit/nav.md`. `userMenu` adds account
  menu links (after Notifications, before Settings). `notificationLinks` maps the unit's own
  notification types (`<id>.…`, refused otherwise) to an in-app path for the bell and
  `/notifications`. All data: no request code in the entry. `settingsTabs(ctx)` append after the kit's; a tab
  (`PluginSettingsTab`) may carry a `guard` — the same `NavGuard`, checked by the host — so
  `{ feature: '<id>' }` hides it in an organisation without the feature, which `can` cannot
  (a plugin's grants hold in every organisation). Settings is a grouped left nav: a tab sits under
  its `group` (a core group's name, "AI", joins it), else under Integrations (a plugin) or App (a
  domain).
- **`header` items** (`{ id, load: () => import('./ui/header/X'), guard?, order?, placement?:
  'center' | 'end' }`) go in the top bar via `PluginHeaderSlot` — `center` for a search box, `end`
  (default) before the kit's widgets; sorted by `order`, plugin id, item id; each in its own error
  boundary, so a throw renders nothing. `load` renders the item once its module is in, never
  suspending; `Component: lazy(...)` in place of `load` still works, in its own `Suspense`. Keep one compact at every width (an icon button below
  `sm`); a palette or drawer it opens is its own lazy chunk. Guard it with the same const as the
  route it serves.
- **`homeCards`** (`{ id, load: () => import('./ui/home/X'), guard?, order? }`) are Home's "what
  needs doing" section, above the quick links, via `PluginHomeCards` — same ordering and isolation
  as `header`. Write `load`, not `Component: lazy(...)`: the section starts every visible card's
  module together and renders each as soon as it is in, so one slow card never holds the others
  behind React's Suspense reveal throttle (a `lazy` card suspends, and does). A card with nothing
  to ask renders `null`; its reads use `useQuery`, never a suspending query. The core quick links are data in
  `pages/home-links.ts`: the plugin UI kit must never import the Home PAGE (the kit holds it to
  that in its own tests), or `apps/evals` compiles Home's whole graph.
- **`sections`** (`{ id, slot: '<host id>.<name>', Component: lazy(...), guard?, order? }`) put a
  section in a page's named slot; the host renders `<UnitSections slot recordType recordId />`
  (`@rocketflare/kit-sdk/ui-kit`), and each section gets the slot and the record's type and id only. Same
  isolation as `homeCards`. Fill your own slots or a slot of a unit in `dependsOn`, as literals:
  the boundary check fails anything else, and a plugin never fills a domain's (CONCEPTS §16).
- **`chatCards`** (`{ '<id>.<name>': lazy(...) }`) render the cards your tools make in chat
  (`Tool.cards`, `.claude/rules/kit/tools.md`). Each gets `{ name, value, conversationId?, current? }`;
  parse `value` with your own schema and render nothing when it does not parse. A card that acts
  calls your own route, and only while `current` is `true` (else it renders read-only).
- **`useNavigationEntries()`** (`@rocketflare/kit-sdk/ui-kit`, so from a lazy page or palette) lists every
  destination the reader may open: composed nav, settings tabs (`pages/settings/tabs.ts` + plugins'
  `settingsTabs`) and Home links, each through `useNavGuard`, first entry per path wins.
- **`extensions`** on `UiPlugin` is the browser's cross-plugin registry (plain data — it ships in the
  main bundle; a component goes in `sections` or `chatCards`, lazily); the key's owner reads `useUiExtensions(key)` (and `useUiExtensionSources(key)` to
  name a contributor that does not parse) from `@rocketflare/kit-sdk/ui-kit` where the component
  renders, and narrows it.
- **`listAgents(ctx)`** (`@rocketflare/kit-sdk/ai`, on the server) is the agent catalogue (`{ key,
  title, description }`) for a plugin that searches agents; guard it with `read AgentRun` yourself.
- A route's guard, its nav item's and its `homeLinks` entry's are ONE const declared beside them
  (`EXAMPLE_FEATURE_GUARD`), so no link points at a page its reader cannot open. `homeLinks` go
  AHEAD of the core Home links, un-deduplicated.
- **`queryKeys` roots start with `<id>:`** (checked), and **the root IS the `entity` string of the
  server's `entity.changed` nudge**, declared once (`EXAMPLE_NOTES_ENTITY` in `shared.ts`), so
  `invalidationsFor()` covers it with no socket code. Its own hooks read its `query-keys.ts`, never
  the app's merged `kitUi.queryKeys` (it must work installed alone or fifth); a root another unit,
  the kit or the app already declares stops the app at start (`QueryKeyRootCollisionError`).
- **Heavy dependencies stay in its lazy chunk** — never reached from the entry, `components/shared`,
  `App.tsx`, `SideNav` or an eager hook. Compare `pnpm web build` output before and after
  touching an import. A registry the browser reads is a separate file from the one composing other
  plugins' contributions (that one reads the server barrel and drags `postgres` into the UI bundle).
- **CSS:** its pages are scanned by `index.css`'s `@source "../plugins/**/ui/**/*.{ts,tsx}"`, its
  package's UI half (`packages/plugin-<id>/src/ui/`) by `@source "../../../../packages/plugin-*/src/ui/**/*.{ts,tsx}"`
  (a class anywhere else in the package is never generated); a
  library's precompiled CSS needs no scan line and is imported beside the library in its lazy
  component, never added to `index.css`.
