---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: [feature-chat, feature-agents, feature-knowledge]
requires_surfaces: []
manual: true
---

## What changed

The UI now reads one assembly, `apps/web/src/ui/kit.ts`, and the side nav is the app's own file, `ui/nav.ts`, built from the kit's `KIT_NAV` items by id.

- New `packages/kit-ui/src/kit-ui.tsx`: `createKitUi({ units, nav, quickLinks, settings, brand? })` returns the assembly. Its `units` have each unit's `{ domain }` guard ANDed into every door (this used to happen in `units/ui.ts`, which is now only the join of plugins and domains). Its `nav` is the app's nav with the units' groups spliced in, and `appNav` is the nav as passed in. The same file has `KitUiProvider`, `useKitUi()` (throws `KitUiMissingError` when no provider is mounted) and `useBrand()` (falls back to a neutral name).
- New `packages/kit-ui/src/navigation/kit-nav.ts`: `KIT_NAV` (home, chat, agents, knowledge, search, settings, activity, admin) and the guard consts each kit page shares with its nav item: `CHAT_GUARD`, `AGENTS_GUARD`, `KNOWLEDGE_GUARD`, `SETTINGS_GUARD`, `ACTIVITY_GUARD` and `ADMIN_GUARD`. `App.tsx`'s `RequireGuard`s for those pages use the consts.
- New `packages/kit-ui/src/navigation/nav-config.ts` takes the nav model out of `SideNav.tsx`: `NavItem`, `NavGroup`, `NavConfig`, `PluginNavGroup`, `composeNav`, `filterNavConfig`, `isPathActive`, `activeNavTarget` and `DEFAULT_NAV_ANCHOR`. `SideNav.tsx` still re-exports every one of them. `CORE_NAVIGATION` and `navigationConfig` are gone: `SideNav` renders `useKitUi().nav`, or an `items` prop.
- New app files: `apps/web/src/ui/nav.ts` (`NAV`, the groups) and `apps/web/src/ui/kit.ts` (`kitUi`). `App.tsx` mounts `<KitUiProvider value={kitUi}>` outermost and reads `kitUi.units` for its unit routes and header slots. `Home`, `SettingsLayout`, `useNavigationEntries` and the new `useUiExtensions(key)` read the assembly through `useKitUi()`. `pages/agents/forms/index.ts` reads `kitUi.units`.
- `QuickLink` and `PluginSettingsTab` move to `ui/components/plugin-slots.ts`, and `settingsTabPath` moves to `ui/lib/settings-path.ts`. `pages/home-links.ts` and `pages/settings/tabs.ts` re-export them, so their importers are unchanged.
- `navigationEntries(units, checks, sources)` in `ui/hooks/useNavigationEntries.ts` takes the kit's entries as a third argument (`{ nav, quickLinks, settings }`). `@/plugins/api/ui` is now the app's entry over the plugin SDK's new `plugins/api/ui-kit.ts`. It keeps every name, and binds `uiExtensions`, `uiExtensionSources` and a two-argument `navigationEntries` to `kitUi`. A plugin's imports are unchanged. The surface grows by `NavigationSources` (`@/plugins/api/ui`) and `testKitUi` (`@testkit/integration`).
- Tests: `renderWithProviders` mounts the app's assembly, and a `kitUi` option mounts another. `testKitUi(overrides)` from `@testkit/integration` builds an assembly with no app, for testing a block on its own. A file that renders through the harness loads `ui/kit.ts` before its tests (`TestApp.kitUi()`, loaded by `preloadTestApp`).

## How to apply

- Take the kit's new files: `apps/web/src/ui/lib/{kit-ui.tsx,kit-nav.ts,nav-config.ts,settings-path.ts}`, `packages/kit-sdk/src/ui-kit.ts`, `packages/kit-testkit/src/kit-ui.ts` and `packages/kit-ui/tests/ui/kit-ui.test.tsx`.
- Take the kit's `SideNav.tsx`, `plugin-slots.ts`, `useNavigationEntries.ts`, `plugin-extensions.ts`, `units/ui.ts`, `plugins/api/ui.ts`, `plugins/api/ui-wiring.ts` and `plugins/types.ts`, and its `packages/kit-testkit/src/fixtures/test-app.ts`, `tests/test-app.ts`, `tests/ui/helpers/renderWithProviders.tsx` and `packages/kit-testkit/src/integration.ts`.
- Create `apps/web/src/ui/nav.ts` from the copy's own `CORE_NAVIGATION`. Use a `KIT_NAV.<id>` for each kit item it kept, in the copy's order and groups. Relabel one with `{ ...KIT_NAV.chat, label: 'Ask' }`, and keep each of the copy's own items as written. Leave out an item for a surface the copy removed.
- Create `apps/web/src/ui/kit.ts` as the kit's, with the copy's own quick links and settings tabs if it renamed them.
- In `App.tsx`, wrap the tree in `<KitUiProvider value={kitUi}>`, replace `uiUnits` with `kitUi.units`, and guard each kit page with its const from `@/ui/lib/kit-nav`. A copy's own route keeps its guard, and if it has a nav item, the two share one const.
- In `Home.tsx`, `SettingsLayout.tsx` and `pages/agents/forms/index.ts`, read the units from `useKitUi()` (or `kitUi.units` outside React) instead of `uiUnits`. In `pages/home-links.ts` and `pages/settings/tabs.ts`, take the kit's re-exports and guard consts.
- Where the copy's own code imports `uiUnits` to render a unit's door, read `useKitUi().units`: only that list is gated by domain. Where it calls `navigationEntries` from `@/ui/hooks/useNavigationEntries`, pass the sources (`{ nav: kitUi.appNav, quickLinks: kitUi.quickLinks, settings: kitUi.settings }`), or import it from `@/plugins/api/ui`, whose version passes them for you.
- A copy's own test that renders kit chrome outside `renderWithProviders` wraps it in `<KitUiProvider value={kitUi}>` (or `testKitUi()`).
- Run `pnpm kit:boundaries --update` (the baseline only shrinks) and `node packages/kit-tools/bin/plugin-api-doc.mjs` if the copy keeps them.

## Conflicts to expect

- `packages/kit-ui/src/components/shell/SideNav.tsx` → the copy's edits to `CORE_NAVIGATION` → move them to `ui/nav.ts`, then take the kit's file.
- `apps/web/src/ui/App.tsx` → the copy's own routes beside the kit's `RequireGuard` lines → keep the copy's routes, take the kit's provider and guard consts.
- `apps/web/src/ui/pages/Home.tsx` / `SettingsLayout.tsx` → the copy's layout edits beside the `uiUnits` lines → keep the layout, take the `useKitUi()` reads.
- `apps/web/src/units/ui.ts` → the domain gate is gone from here → take the kit's file, because `createKitUi` gates now.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/kit-ui.test.tsx apps/web/tests/kit-only/ui/assembly-nav.test.tsx apps/web/tests/kit-only/ui/assembly-units.test.tsx` passes.
- `pnpm dev`: the side nav shows the same items, in the same order, as before the upgrade, for an owner and for a member.
- `pnpm gate` passes.
