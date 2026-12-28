---
paths:
  - apps/web/src/plugins/*/ui/**
  - apps/web/src/plugins/*/ui.ts
  - packages/plugin-*/src/ui/**
  - packages/plugin-*/scaffold/**/ui/**
  - apps/web/src/*/ui/index.ts
  - apps/web/src/app-ui.ts
---

# A unit's UI (a plugin's `UiPlugin`, a domain's `defineDomainUi`)

A domain's entry is `apps/web/src/<id>/ui/index.ts`; its slots, data and loading rules are a plugin's. The UI rules are
`.claude/rules/kit/ui.md`; a plugin's barrels, boundaries and namespacing are in `apps/web/src/plugins/KIT.md`. Paths below are under
`apps/web/src/`; the examples are `plugins/example-feature/` and
`packages/kit-examples/src/example-hr/web/ui/index.ts`.

## The entry

- The scaffold's `plugins/<id>/ui.ts` attaches pages to the engine's UI half with `withPages(engineUi, {
  routes, nav, settingsTabs, homeLinks, homeCards, header })`. The engine's `./ui` holds query keys,
  agent forms and extensions, never a page
- **The entry ships in the main bundle, so it only wires.** It imports `react`,
  `@heroicons/react/24/outline`, its package's `./ui` and `./contracts`, and
  `@rocketflare/kit-sdk/ui-wiring` (an app-owned package also `@rocketflare/shared/*`); types are free.
  `@rocketflare/kit-sdk/ui-kit` and `ui-runs` are for lazy pages only
- Every page, card and header item is `load: () => import('./…')`. A `lazy()` component is neither
  preloaded nor isolated from slow neighbours
- A heavy dependency stays in the plugin's lazy chunk. A registry the browser reads lives in a separate
  file from one that reads the server barrel, or the server's code reaches the bundle

## Slots

- `routes` are per tier: `shell`, `workspace` (full-bleed, icon-rail nav), `noTenant`, `public`
- One guard const for a route, its nav item and its `homeLinks` entry
- `settingsTabs`: guard with `{ feature: '<id>' }`, because a plugin's grants hold in every
  organisation. `group` places the tab
- `header`: compact at every width; a palette or drawer it opens is its own lazy chunk
- Commands for the search box are `extensions['search.commands']`: plain data, `{ id: '<id>:<name>', label, to,
  keywords?, guard? }`, the label a verb first
- `homeCards`: render `null` when there is nothing to ask; read with `useQuery`, never a suspending query
- `sections`: fill your own slots, or those of a unit in `dependsOn`, as literals
- `chatCards`: parse `value` with your own schema and render nothing when it does not parse. Act only
  while `current` is `true`
- **A chat about what a page shows** is not a slot: the page renders `<ChatPanel>`
  (`@rocketflare/kit-sdk/ui-chat`) with a context its server half registers (`.claude/rules/kit/tools.md`,
  "A chat on a page"). An inline one in a tab stays mounted and is hidden: unmounting it stops the reply
- `notificationLinks`: where a click on your own notification goes, for your own `<id>.…` types only
- `userMenu`: links after Profile and Notifications, the app's first
- A unit that draws its own shell mounts `UpdateBanner` itself
- `useNavigationEntries()` is every place the reader may open, as one list, for a command palette
- `extensions`: plain data, narrowed by the key's owner through `useUiExtensions(key)`
- Nothing in the shell names a plugin, and a plugin never imports the Home page

## Data and CSS

- **`queryKeys` roots start with `<id>:`, and the root is the `entity` of the server's nudge**, declared
  once in `shared.ts`. Its hooks read its own `query-keys.ts`, never the app's merged
  `kitUi.queryKeys`
- Classes are generated only for files under `apps/web/src/<domain>/ui/`, `plugins/<id>/ui/` and
  `packages/plugin-<id>/src/ui/`.
  Import a library's CSS beside it in the lazy component, never in `index.css`
