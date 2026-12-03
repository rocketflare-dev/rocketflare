# Rocketflare 1.0, Phase A step 7: UI assembly and the CSS split

The working design for step 7 of `hybrid-kit-1-0.md` (§18). Written 2026-12-01 from a read of
`kit/1.0-phase-a` at `46b94e9f`. It covers six items: the UI assembly (§8.6), `RunAgentModal` as a
block, the CSS split (§8.7), the theme names, the UI name fallback and the dev accounts (step 6 §5
and §9 q4–q5), what `kit-ui` exports before Phase B, and the tests.

**Paths** are relative to the repository root. UI paths under `apps/web/src/ui/` are written from
`ui/` where the context is plain.

**Counts** come from throwaway scripts run with the boundary lint's own `analyse()`
(`scripts/lib/kit-boundaries.mjs`). **The prototypes** are throwaway and not committed; their
results are quoted where a design rests on them (§3 and §1, "The prototype").

**The baseline** (`scripts/kit-boundaries-baseline.txt`) has 26 lines today. Fourteen are step 7's:

| Lines | Item |
|---|---|
| `ui/components/SideNav.tsx -> units/ui.ts` | §1 nav |
| `ui/hooks/useNavigationEntries.ts -> units/ui.ts`, `-> ui/pages/home-links.ts`, `-> ui/pages/settings/tabs.ts` (3) | §1 nav |
| `ui/lib/plugin-extensions.ts -> units/ui.ts` | §1 extensions |
| `plugins/api/ui-wiring.ts -> ui/pages/home-links.ts`, `plugins/types.ts -> ui/pages/home-links.ts` (2, sdk, type-only) | §1 nav types |
| `ui/lib/query-keys.ts -> units/ui.ts`, `-> app-ui.ts`, `-> plugins/ui.ts`, `-> packages/shared/src/plugins/index.ts` (4) | §1 query keys |
| `ui/components/AuthCard.tsx`, `ui/components/SideNav.tsx`, `ui/components/shared/index.ts -> ui/components/shared/LogoMark.tsx` (3) | §4 brand |

When step 7 is done none is left. The thin-pages baseline (`scripts/kit-thin-pages-baseline.txt`)
has one line, `RunAgentModal`; it goes to zero (§2).

---

## 1. The UI assembly

### What is there

Every unit's UI half reaches `kit-ui` through module imports of shell files:

- `units/ui.ts` joins the plugin barrel (`plugins/ui.ts`, generated) and the app's domains
  (`app-ui.ts`, by hand) into `uiUnits`, a live list, and ANDs `{ domain: <id> }` into every door a
  unit offers (`gateUnit`).
- `SideNav.tsx` builds `navigationConfig` at module scope from `CORE_NAVIGATION` and `uiUnits`.
- `useNavigationEntries.ts` reads `uiUnits`, `CORE_QUICK_LINKS` (`pages/home-links.ts`) and
  `CORE_SETTINGS_TABS`, `SETTINGS_PAGE_GUARD`, `settingsTabPath` (`pages/settings/tabs.ts`).
- `plugin-extensions.ts` reads `uiUnits` for `uiExtensions(key)`, a plain function on the published
  `@/plugins/api/ui`.
- `query-keys.ts` merges every unit's families into `queryKeys` behind a Proxy, and types the merge
  from the two barrels.
- The shell reads `uiUnits` directly in `App.tsx` (routes per tier, header slots), `Home.tsx`,
  `SettingsLayout.tsx` and `pages/agents/forms/index.ts`.

Two facts make the design simple:

- **Nothing reads a unit's query family through the merged `queryKeys`.** Every plugin and domain
  hook imports its own keys (`example-feature/ui/query-keys.ts` says so on purpose). The merge
  serves the host only: its type, and `websocket-provider.test.tsx`, which checks every realtime
  root is a real family.
- **Only the shell chrome needs the units.** `SideNav`, `useNavigationEntries` and the extension
  read are the only kit-ui readers. Every other kit-ui component a plugin page renders (`PageHeader`,
  `Modal`, `EmptyState`, `api`…) reads no assembly.

### The design: `createKitUi`, one provider, one visible file

The name in the plan and in step 6 holds: `createKitUi`. It mirrors `src/kit.ts` (the app builds a
value and hands it in), and it is not a configure call: it returns a value and sets nothing.

**`kit-ui` (in place: `ui/lib/kit-ui.tsx`, new).**

```ts
export interface KitUi {
  /** Every unit's UI half, each door gated by its domain (gateUnit moves here). */
  readonly units: readonly UiUnit[]
  /** The app's nav (ui/nav.ts), with every unit's groups spliced in by composeNav. */
  readonly nav: NavConfig
  /** Core quick links and settings tabs: what useNavigationEntries lists. */
  readonly quickLinks: readonly QuickLink[]
  readonly settings: { readonly guard: NavGuard; readonly tabs: readonly SettingsTabInfo[] }
  /** The kit's families, the app's own and every unit's, merged once. */
  readonly queryKeys: object
  readonly brand: KitBrand
  /** The seeded accounts the sign-in page offers, built from brand.devAccountDomain. */
  readonly devAccounts: readonly DevAccount[]
  /** Step 6's contracts object, the UI's slice (folds step 6 S5; slice U7). */
  readonly contracts: UiContracts
}

export interface KitBrand {
  readonly name: string                 // the fallback before /api/health answers
  readonly tagline: string              // the sign-in panel's fallback line
  readonly loginPanelArt: LoginPanelArt // the fallback when LOGIN_PANEL_ART is unset
  readonly devAccountDomain: string     // admin@<this> is the seeded global admin
  readonly Mark: ComponentType<{ className: string }>       // the bundled logo mark
  readonly LoginArt?: ComponentType<{ className?: string }> // what 'rocket' draws
}

export function createKitUi<const U extends readonly UiUnit[], A extends object>(input: {
  units: U; nav: NavConfig; quickLinks: …; settings: …; brand: KitBrand
  queryKeys?: A          // the app's own families (replant: a copy's unprefixed roots)
  contracts: UiContracts
}): KitUi & { readonly units: U; readonly queryKeys: MergedQueryKeys<A, U> }

export function KitUiProvider(props: { value: KitUi; children: ReactNode }): JSX.Element
export function useKitUi(): KitUi        // throws KitUiMissingError with no provider
export function useBrand(): KitBrand     // falls back to a neutral brand with no provider
export function useUiExtensions(key: string): readonly unknown[]
export function uiExtensionsOf(units: readonly UiUnit[], key: string): readonly unknown[]
```

- **What `createKitUi` does:** gates each unit (today's `gateUnit`, cached by identity, read on
  each access so a test that swaps the barrel still works, as `liveList` does today), splices unit
  nav groups into the app's nav (`composeNav`), merges query families once and refuses a root two
  sources declare (a startup error naming both), builds `devAccounts`. Nothing else.
- **Two hooks, two behaviours, on purpose.** `useKitUi()` throws `KitUiMissingError` ("mount
  `<KitUiProvider>` (App.tsx), or render with `renderWithProviders` from `@testkit/integration`"):
  a nav or a unit list silently empty would hide the bug. `useBrand()` falls back to a neutral
  brand (`name: 'App'`, no mark), because brand is read by leaf components (`LogoMark`,
  `AuthCard`, `useAppInfo`) that a plugin test may render with a plain `render()`. Twenty-two of the
  sites plugin's UI tests use a plain `render()` with their own wrapper; none renders a nav reader,
  by the import list (to confirm by running them, below).
- **Not carried:** the route table (it is `App.tsx`'s JSX), the agent forms registry (a prop, §2),
  the theme (CSS and fixed names, §3, §4), the API client (a kit-ui module the app does not own).

**The shell (in place).**

| File | What it holds |
|---|---|
| `ui/kit.ts` (new) | `export const kitUi = createKitUi({ units: uiUnits, nav, quickLinks: CORE_QUICK_LINKS, settings: { guard: SETTINGS_PAGE_GUARD, tabs: CORE_SETTINGS_TABS }, brand, contracts })`. The UI twin of `src/kit.ts`. |
| `ui/nav.ts` (new) | The app's nav: today's `CORE_NAVIGATION`, built from `KIT_NAV` items by id (plan §8.6, as spike 3 built it). |
| `ui/brand/` (new) | `BrandMark.tsx` (today's bundled SVG), `LoginArt.tsx` (moved from `components/`), `index.ts` exporting the `KitBrand` value. |
| `src/brand.ts` (new) | Plain data, no React: `{ name, tagline, devAccountDomain }`. Read by `ui/brand/index.ts` and by the seed's shell entry (§4). The rename writes it. |
| `units/ui.ts` | The join only; `gateUnit` leaves for kit-ui. |
| `App.tsx` | Mounts `<KitUiProvider value={kitUi}>` outermost; reads `kitUi.units` for unit routes and header slots. |
| `Home.tsx`, `SettingsLayout.tsx`, `pages/agents/forms/index.ts` | Read `kitUi.units` instead of `uiUnits`. |

**`KIT_NAV` items carry the route's guard by name.** kit-ui exports the guard consts the kit's
routes use (`CHAT_GUARD`, `AGENTS_GUARD`, `KNOWLEDGE_GUARD`…, beside `KNOWLEDGE_FACTS_GUARD`), and
both `KIT_NAV` and `App.tsx` use them, so a relabelled or reordered item keeps its page's guard.

**How a plugin's and a domain's UI half join:** unchanged. A plugin's `ui/index.ts` is a line in
the generated `plugins/ui.ts`; a domain's is a line in `app-ui.ts`; `units/ui.ts` joins them;
`ui/kit.ts` hands the list to `createKitUi`. No new barrel.

**The import cycle goes.** Today a unit's UI entry imports `ui-wiring`, whose hooks reach
`units/ui.ts`, which lists that entry; `ui-wiring` exports `defineDomainUi` first and
`query-keys.ts` merges on first read to survive it. Once no kit-ui file imports the shell, the
cycle is gone. The comments go; `liveList` stays for tests that swap the barrel.

### The published entries stay source-compatible

`docs/plugin-api.md` declares `@/plugins/api/ui-wiring` and `@/plugins/api/ui`. Published plugins
use 41 names from them (both repositories counted); every one keeps its name and meaning.

- **`ui-wiring`** stays kit-sdk. Its `QuickLink` re-export points at kit-ui, where the type moves
  (`ui/components/plugin-slots.ts`, beside `PluginHomeCard`); `pages/home-links.ts` re-exports it.
- **`@/plugins/api/ui`** becomes a shell entry over the SDK, the way `@/plugins/api/index.ts` is on
  the server: the SDK half moves to `plugins/api/ui-kit.ts` (kit-sdk) and `ui.ts` re-exports its
  names one by one, adding the two that need the app: `uiExtensions(key)` and
  `uiExtensionSources(key)`, bound to `kitUi.units`. They must stay plain functions:
  global-search calls them outside React (`readCommands()`, and its test). `ui.ts` joins
  `PLUGIN_SHELL_ENTRIES` in `kit-packages.mjs`. Named re-exports, not `export *` (§22: `export *`
  hid the server SDK from a plugin evaluated inside the barrel cycle).
- `SideNav` and `useNavigationEntries` stay on `ui` and now read the provider. The example plugin's
  nav test and global-search's palette test already render through `renderWithProviders`, which
  will mount it (§6).

Rejected:

- **A module-level registry set by `createKitUi`** (`setKitUi()`): a hidden global (decision 3,
  principle 6), and a test that forgets it reads an empty list.
- **Moving `uiExtensions` to a hook only:** breaks global-search, a published plugin.
- **One provider per concern** (`NavProvider`, `BrandProvider`, `QueryKeysProvider`…): five
  providers to mount in the same order in `App.tsx`, `renderWithProviders` and every block test, for
  values that are built together.
- **Routes in the assembly:** the route table is the app's most-edited file (§2 of the plan); it
  stays JSX in `App.tsx`. The 25-line `pluginRoutes(tier)` helper stays there too.

### The prototype (throwaway, `ui/lib/s7-create-kit-ui.ts` and `ui/s7-kit.ts`)

A kit-ui `createKitUi` importing nothing of the app's, and an app assembly over the real
`UI_PLUGINS` and `APP_DOMAIN_UIS`, under the app's `tsc`:

```ts
export const a: readonly ['agent-run'] = kitUi.queryKeys.agentRuns.all     // a kit family
export const b = kitUi.queryKeys['example-feature:notes'].all            // a unit family
// @ts-expect-error not a family of any unit
export const c = kitUi.queryKeys['nope:missing']
```

It compiles, with one finding: the merge must use `DeclaredBy` (`@rocketflare/shared/kit/units`),
not `NonNullable<U[number]['queryKeys']>`. With the latter the optional field widens to
`Record<string, unknown>` and the `@ts-expect-error` line goes unused (any key is accepted). Today's
`query-keys.ts` already uses `DeclaredBy`; the prototype confirms why.

### What each baseline line becomes

| Line | How it goes | Slice |
|---|---|---|
| `SideNav.tsx -> units/ui.ts` | `items` defaults to `useKitUi().nav`; the module-scope `navigationConfig` is deleted. `CORE_NAVIGATION` moves to the app's `ui/nav.ts`. | U1 |
| `useNavigationEntries.ts -> units/ui.ts` | Reads `useKitUi().units`. The pure `navigationEntries(units, checks, sources)` takes the nav, links and tabs as arguments. | U1 |
| `useNavigationEntries.ts -> pages/home-links.ts` | `CORE_QUICK_LINKS` arrives as `kitUi.quickLinks`; the `QuickLink` type is kit-ui's. | U1 |
| `useNavigationEntries.ts -> pages/settings/tabs.ts` | Tabs and the page guard arrive as `kitUi.settings`; `settingsTabPath` (a URL form, used by four pages) moves to kit-ui `lib/settings-path.ts`, re-exported by `tabs.ts`. | U1 |
| `plugin-extensions.ts -> units/ui.ts` | Becomes `uiExtensionsOf(units, key)` and `useUiExtensions(key)`; the bound `uiExtensions(key)` is the shell entry's (above). | U1 |
| `plugins/api/ui-wiring.ts -> pages/home-links.ts` | `QuickLink` from kit-ui. | U1 |
| `plugins/types.ts -> pages/home-links.ts` | `QuickLink` from kit-ui. | U1 |
| `query-keys.ts -> units/ui.ts`, `-> app-ui.ts`, `-> plugins/ui.ts`, `-> plugins/index.ts` | kit-ui's `queryKeys` is `CORE_QUERY_KEYS` only: a plain object, no Proxy. The merge and its type move to `createKitUi` (typed with `DeclaredBy` from `kit/units`, as proven). 31 files import `queryKeys`; none reads a unit family, so none changes. `SPLIT` loses the entry. | U2 |
| `AuthCard.tsx`, `SideNav.tsx`, `shared/index.ts -> LogoMark.tsx` | `LogoMark.tsx` becomes kit-ui (the `!` exclusion goes): a configured `logoUrl` as `<img data-brand-logo>`, else `useBrand().Mark`. The SVG moves to `ui/brand/BrandMark.tsx`. `LogoMark` stays on `@/plugins/api/ui`. | U3 |

### What a published plugin sees

Nothing, if the provider is mounted by the test harness (§6). Every name on `ui-wiring` and `ui`
keeps its path and meaning. Two things to prove in U1, not assume: the published plugins' UI tests
pass unmodified from their tags (twenty-two sites tests use a plain `render()`), and `plugin check`
accepts `ui.ts` as a shell entry (the surface parser follows the re-exports; the doc is regenerated
and must not change).

### What a copy sees at replant

This is where copies differ most: they edit `App.tsx`, `SideNav.tsx`'s item list, `query-keys.ts`
and the logo. The replant maps each:

- **Nav items** a copy added to `CORE_NAVIGATION` go to `ui/nav.ts`, beside the `KIT_NAV` items.
  `SideNav.tsx` is then a sealed renderer the copy never edits.
- **Query families** a copy added to `CORE_QUERY_KEYS` go to its own `ui/query-keys.ts`, passed as
  `createKitUi({ queryKeys })`. They keep their roots: a root is also the server's nudge entity, so
  renaming one to `<id>:` would change the server too. A clash with a kit root fails at startup.
  Families that belong to a domain the replant creates move to that domain's `queryKeys`.
- **`App.tsx`** stays the copy's; the replant re-applies its route edits over the new file, which
  differs only by the provider and `kitUi.units`.
- **A copy's logo** (`LogoMark.tsx` is a `manual` surface today) moves to `ui/brand/BrandMark.tsx`;
  `.rocketflare.json` `manual` names the new path.

### Tests

- **Before, on the base:** `sidenav.test.tsx`, `navigation-entries.test.tsx`,
  `domain-guard.test.tsx`, `plugin-route-tiers.test.tsx`, `plugin-header.test.tsx`,
  `plugin-settings-tabs.test.tsx`, `plugin-home-cards.test.tsx`, `websocket-provider.test.tsx`, the
  example plugin's `feature-flag-nav.test.tsx`, and global-search's palette test from its tag. Add a
  pin that `uiExtensions` returns every unit's entries in barrel order, and one that a domain's nav
  item, route, home link, header item and settings tab are all hidden for a reader without the
  domain (the gate).
- **After:** `create-kit-ui.test.ts`: the gate (mutations: drop the domain AND; gate a `noTenant`
  route; gate a `public` route; cache per guard object), nav splicing, a duplicate query root
  refused, dev accounts from the domain. `kit-ui-provider.test.tsx`: `useKitUi()` without a
  provider throws the named error; `useBrand()` falls back. `SideNav` rendered over a fixture
  assembly with no app (§6).

### Baseline lines removed

Seven in U1, four in U2, three in U3: **14 → 0**.

---

## 2. `RunAgentModal` becomes a block

### What is there

`pages/agents/RunAgentModal.tsx` is fat for one reason, `[widget]`: three pages reuse it
(`AgentPage`, `AgentsPage`, `HomeRuns`). It picks its form with `formFor(agent)` from
`pages/agents/forms/index.ts` (shell), which merges the core forms with every unit's `agentForms`
and falls back to `schemaForm`, then `jsonForm`.

### The design: a prop

The block moves to `ui/components/agents/RunAgentModal.tsx` and takes the registry as a prop:

```tsx
export function RunAgentModal(props: {
  agent: AgentInfo | null
  /** The app's forms registry: `formFor` from `pages/agents/forms`. */
  formFor: (agent: Pick<AgentInfo, 'key' | 'inputJsonSchema'>) => AgentForm
  onClose: () => void
  onStarted: (run: CreateAgentRunResponse) => void
})
```

The three rungs split along ownership. kit-ui gets `createFormFor(registered)` and `jsonForm`
(`ui/components/agents/forms/registry.ts`): rungs two and three, which are generic. The shell keeps
the registry: `pages/agents/forms/index.ts` becomes
`export const formFor = createFormFor({ ...CORE_AGENT_FORMS, ...unitAgentForms(kitUi.units) })`.

| Caller | Change |
|---|---|
| `pages/agents/AgentPage.tsx` | import the block from kit-ui; pass `formFor` from `./forms` |
| `pages/agents/AgentsPage.tsx` | the same |
| `pages/agents/HomeRuns.tsx` | the same |
| `tests/ui/run-agent-modal.test.tsx` | passes `formFor={createFormFor({})}` (the schema rung it tests); a second case passes a registry with a hand-written form and asserts it wins |

`kit-thin-pages.mjs` loses the `AWAITING_DECISION` entry; the baseline goes **1 → 0**.

**Why a prop and not the assembly.** §22 says the registry is "handed in through the UI assembly".
The assembly is eager: `ui/kit.ts` is imported by `App.tsx`. The forms registry is lazy today: the
modal is reached only from the agents pages and from `HomeRuns`, itself a `lazy()` Home section.
Carrying the registry on `kitUi` would put every hand-written form in the main bundle. A prop keeps
the chunks exactly as they are, and is what the baseline's own note proposes ("each of the three
callers and the modal's test pass `formFor`"). Open question 1 asks the owner to confirm.

Rejected as well: the registry made kit-ui (a kit file importing `units/ui`, a new crossing), and a
lazy loader on the assembly (`agentForms: () => import(…)`), which makes a synchronous `useState`
initialiser asynchronous for no gain.

### What a published plugin sees

Nothing. `UiPlugin.agentForms` keeps its type; the shell still merges it.

### What a copy sees at replant

A copy that added forms keeps them in `pages/agents/forms/`. A copy that edited the modal (none of
the copies checked) re-applies its edit as a copy-out of the block.

### Visual check

The modal opened from each of the three callers, as owner and member, both widths and themes (§7).

---

## 3. The CSS split

### What is there

- `ui/index.css` (796 lines) holds, in order: the imports (`tailwindcss source(none)`,
  `../shared/theme-tokens.css`), the two plugins (daisyui, typography), the `@source` lines (the UI
  tree, plugin `ui/`, domain `ui/`), the prop-built safelist, the rebrand header, **the two
  `[data-theme]` token blocks** (lines 100–228: surfaces, borders, text, rail, series, flare, focus,
  selection, bubble, overlay, shadows, tones), then **the kit's structure**: spacing, density and
  motion in `:root`, `@layer base`, density modes, `@layer components` primitives, and the unlayered
  DaisyUI fixes and small rules (lines 230–796).
- `shared/theme-tokens.css` (121 lines) holds the brand: `@theme` (fonts, radii), the two DaisyUI
  themes, the logo colours. It is imported by `index.css` **and by the sites plugin's public
  stylesheet** (`../../../shared/theme-tokens.css`), which has its own Tailwind build and a size
  budget.
- Tooling reads these two files by path: `contrast.test.ts` and `scripts/lib/contrast.mjs`,
  `scripts/lib/brand.mjs` and `design-docs.mjs --apply-brand`, `rename.mjs`, `kit-guard-rules.mjs`
  (`index.css` is `steer`, `theme-tokens.css` `open`), `ui-lint.mjs` (`TOKEN_FILES`), the kit-only
  look tests, `docs/ADAPTING.md`.
- A copy rebrands by editing `theme-tokens.css` and the token blocks of `index.css` (or writing
  `docs/design/brand.css` and applying it), the logo, `index.html`'s theme colour and `main.tsx`'s
  font imports.

### The design: three files of the app's, one of the kit's

```
ui/index.css            the app's entry: imports, plugins, @source, the app's own rules
  @import "tailwindcss" source(none);
  @import "../shared/theme-tokens.css";   brand: fonts, radii, DaisyUI themes, logo colours (app's)
  @import "./theme.css";                  semantic tokens per theme (app's; the token blocks today)
  @import "./styles/kit.css";             the kit's (Phase B: "@rocketflare/kit-ui/styles.css")
  @plugin "daisyui";
  @plugin "@tailwindcss/typography";
  @source "./index.html";
  @source "./**/*.{ts,tsx}";
  @source "../plugins/**/ui/**/*.{ts,tsx}";
  @source "../*/ui/**/*.{ts,tsx}";
  (Phase B adds: @source "../../../../packages/plugin-*/src/ui/**/*.{ts,tsx}";)
  … the app's own rules, which come after the kit's and so win at equal specificity
```

- **`ui/styles/kit.css` (kit-ui):** today's lines 230–796 unchanged, plus its own `@source` lines
  for its folders (`../components/**`, `../hooks/**`, `../lib/**`) and the prop-built safelist
  (those classes are built from kit components' props). No colour literal, no theme name. It
  answers "what does a primitive look like", never "in which colours".
- **`ui/theme.css` (shell, new):** the two token blocks, with today's rebrand header. This is the
  plan's `theme.css` (§8.7), and the prototype says why it must be its own file: see below.
- **`shared/theme-tokens.css` (shell) stays where it is and as it is.** A published plugin imports
  it by path, and its public bundle must not grow by the admin's token blocks.
- The `.login-art*` rules move from the kit's part to the app's `index.css` with the drawing
  (§4). Order changes only between rules with different selectors.

**The tokens kit-ui reads are declared once** (the #290 row for step 7). `ui/lib/tokens.ts`
(kit-ui) exports `KIT_TOKENS`, each name with a fallback built from DaisyUI's variables
(`--surface-panel: var(--color-base-100)`, `--rail-surface: var(--color-neutral)`, five series
that differ from each other). `kit.css` opens with one `:where(:root) { … }` block declaring them:
zero specificity, so the app's `[data-theme]` blocks always win and a token the app does not
declare degrades to its fallback instead of breaking. A test holds the three in step: every
`var(--x)` in `kit.css` and kit-ui sources is in `KIT_TOKENS` (or is DaisyUI's or Tailwind's);
`kit.css`'s defaults are exactly `KIT_TOKENS`; the kit's own `theme.css` declares every one, so the
kit never shows a fallback. The upgrader's report in Phase B reads the same list and writes nothing.

**Where Tailwind finds classes inside a package.** Each UI package's stylesheet carries `@source`
lines relative to itself (spike 3; proven again below). The app's `index.css` covers its own tree,
plugin trees and domain `ui/` folders by glob, so a plugin install needs no edit. The plan's
"generated `@source` list" (§8.7) is not needed: globs already cover every case, and a generated
CSS file would be a seventh barrel. `ui-sources.test.ts` gains the package case: every file of a UI
package (`UI_PACKAGES`, and in place every kit-ui file) is under one of that package's own
`@source` globs. This is the check the codemod list (§18 B1) asks for, and it can be written now.

**Plugin UI CSS** joins as today. A plugin's own `.css` files imported from its components go
through Vite. A plugin's classes are scanned by the plugin glob (Phase A) or the plugin-package
glob (Phase B). Its public bundle (the sites plugin) keeps importing `theme-tokens.css`.

**`pnpm design:lint`** reads every UI path and every package already (`UI_ROOTS`, `UI_DIRS`). With
the prototype's files in place it reported 264 files, 0 bans: raw colours in `theme.css` are
custom-property definitions, which the rule allows. **The bundle check** (`check-ui-bundle.mjs`)
reported 78 chunks, discipline holding, in every prototype build: CSS does not touch chunks.

### The prototype (throwaway: `packages/kit-ui/`, a split `index.css`, `vite.proto.config.ts`)

Built through the real `apps/web/vite.config.ts` (a wrapper merged one plugin into it that lists
the distinct installed copy of each shared library among the bundle's module ids).

1. **The split in place is lossless.** `index.css` split into `index.css` + `theme.css` +
   `styles/kit.css` exactly as above. The emitted stylesheet is **byte-identical** to the base
   (`cmp`: identical, 227,817 bytes).
2. **The order of the imports is forced.** With the token blocks left in `index.css` and the kit's
   stylesheet imported above them, 32 shared rules came out in a different order (the token
   blocks after the primitives). Moving the kit's `@import` below the token blocks is refused:
   `@import statements must precede all other statements`, and the emitted CSS is broken. Hence a
   separate `theme.css`, imported before the kit's.
3. **A package's classes come from its own `@source`.** A fixture `packages/kit-ui` (exports
   `./components/ProtoPanel` and `./styles.css`, React as a peer), linked into `apps/web`, its
   stylesheet imported as `@import "@rocketflare/kit-ui/styles.css"`, one component rendered from
   `main.tsx` with classes used nowhere else. The build emitted
   `.grid-cols-\[7\.25rem_1fr\]`, `.tracking-\[0\.137em\]`, `.gap-\[13px\]`, DaisyUI's `.btn-accent`
   and the package's `.kit-proto-panel`. Against the base (907 rules against 911): the only additions are those rules, 0 removed, **0 of
   906 shared rules reordered**, +328 bytes. With the package's `@source` line removed, the
   arbitrary-value class was **not** emitted, and the `@layer components` rule still was: the
   `@source` is load-bearing, and the app's globs do not reach a package.
4. **One React.** With React a peer of the package: one copy each of `react`, `react-dom`,
   `@tanstack/react-query`, `react-router`, `zustand` and `zod` in the bundle. With the package
   given its own `react@18.3.1` (spike 3's case): still **one** in the bundle, because Vite's
   `resolve.dedupe: ['react', 'react-dom']` hides it; with `dedupe` emptied, **two**
   (`react@19.3.1` and `react@18.3.1`). Resolving from the two folders shows it plainly:
   `react` from `apps/web` is 19.3.1, from `packages/kit-ui` 18.3.1.

### The dedupe rule, and where it is enforced

The bundle cannot be the check: `dedupe` hides React there, and spike 3 found a second query
library that `dedupe` does not cover. So:

- **Rule:** a library the app and a UI package share is a `peerDependency` of the package (and a
  dev dependency, for its own typecheck), never a `dependency`, on the kit's catalog version. The
  list: `react`, `react-dom`, `@tanstack/react-query`, `react-router`, `zustand`, `zod`,
  `@heroicons/react`, `@ag-ui/core`.
- **Enforced** by `tests/config/ui-single-copy.test.ts`: for each UI package and each shared
  library it declares, the realpath resolved from the package's folder equals the one resolved
  from `apps/web`. Proven on fixtures now (as the guard widening did); live once packages exist.
- **Reported** by `check-ui-bundle.mjs`: the count of distinct copies among the bundle's module
  ids for the same list (the prototype's plugin), failing above one. A second net, for a library
  `dedupe` does not name.
- `resolve.dedupe` stays as it is: it protects production, it is not the check.

### What a published plugin sees

Nothing in Phase A. The sites plugin's `@import` of `theme-tokens.css` keeps its path and contents.
In Phase B a plugin package with UI ships a stylesheet only if it has classes the plugin glob does
not reach; the scaffolded screens are domain folders, already scanned.

### What a copy sees at replant

The look is where copies diverge most, and it lands in exactly three files of theirs:

- `theme-tokens.css`: carried over whole.
- The copy's token blocks (its `index.css` lines between the header and `:root`): written to
  `theme.css`, with the selectors renamed to the fixed theme names (§4).
- The copy's edits to the kit's part of `index.css`: listed by the replant's inventory against the
  kit release it started from. Each becomes a rule in the copy's own `index.css` after the imports
  (it wins at equal specificity, and the kit's file stays sealed), or a patch to `kit-ui` when it
  must change a primitive in place. `kit.css` is never edited to rebrand.

What a copy edits to rebrand after step 7: `theme-tokens.css`, `theme.css`, `ui/brand/`,
`src/brand.ts`, `index.html`'s `theme-color`, `main.tsx`'s font imports, and `public/`. `brand.css`
plus `--apply-brand` writes the first two.

### Tests and tooling to re-point

- `contrast.test.ts` and `contrast.mjs` read `theme-tokens.css` + `theme.css` for tokens, and
  `styles/kit.css` for the unlayered-override check (the prototype left them reading `index.css`:
  112 of 140 contrast tests failed, which is the expected signal, not a regression).
- `brand.mjs`, `design-docs.mjs`, `rename.mjs`, `upgrade-lib.mjs`: the token blocks' file becomes
  `theme.css`.
- `kit-guard-rules.mjs`: `styles/kit.css` is `steer` (Phase B: sealed); `theme.css` and
  `index.css` are `open`.
- `kit-packages.mjs`: `ui/styles/**` joins kit-ui; `ui/theme.css` joins the shell; the
  `ui/index.css` `SPLIT` entry goes.
- `ui-sources.test.ts`: the package `@source` case above.
- Docs: `docs/ADAPTING.md` (the rebrand and theme rows), `docs/CONCEPTS.md` (the default look),
  `.claude/rules/ui.md`, `apps/web/src/ui/CLAUDE.md`.
- Before: save the emitted stylesheet of the base. After: `cmp` equal (U5's acceptance is this
  byte comparison, plus the screenshots).

---

## 4. Theme names, the UI name fallback, dev-account e-mails

### Theme names (decided: fixed kit names)

`rocketflare-light` and `rocketflare-dark` become fixed, like the role name (decision 13).

- `ui/components/ThemeToggle.tsx` (kit-ui) exports `THEMES`, already its name; it is the one list.
- `theme-init.js` (shell, a classic script that cannot import), `index.html`'s `data-theme`,
  `theme-tokens.css`'s two `name:` lines and `theme.css`'s two selectors must agree with it:
  `tests/config/theme-names.test.ts` reads all five.
- `rename-lib.mjs` stops rewriting the two names (they join the fixed list step 6 S8's
  runtime-names guard allowlists); `tests/kit-only/rename-lib.test.ts` line 106 changes with it;
  `brand.mjs`'s adopt-look path (`brand-look.test.ts` expects `acme-light`) writes the fixed names.
- **A copy at replant:** its selectors and `name:` lines are renamed back (mechanical). A browser's
  saved `<slug>-light` falls back to the OS preference once: `theme-init.js` and
  `getInitialTheme()` already accept only the two known names. A copy that wants more than two
  themes is out of scope; the toggle is binary today.

### The UI name fallback

`useAppInfo.ts:10` (`APP_NAME = 'Rocketflare'`) and `lib/login-panel.ts` (the tagline and the
`rocket` default) are brand text inside kit-ui. Both become `useBrand()` fields: `name`,
`tagline`, `loginPanelArt`. `LoginArt.tsx` (the drawing) moves to `ui/brand/`; `AuthCard` draws
`brand.LoginArt` when the art is `rocket`, and nothing when the brand has none. This also answers
spike 4's "brand rendering in the sign-in card and the nav" as a business choice inside a block.

### Dev-account e-mails (decided: the app's domain)

Only the global admin's address carries a brand (`admin@rocketflare.local`, `lib/dev-accounts.ts`
line 28); the three tenant accounts are `@example.test`. The rename writes the domain
(`rocketflare.local` → the copy's `--domain`).

- kit-ui `lib/dev-accounts.ts` exports `devAccounts(domain)` and `isDevAccount(email, accounts)`;
  `DEV_ACCOUNTS` goes.
- `src/brand.ts` (shell) holds `devAccountDomain`; the rename writes it there and nowhere else.
- **The UI:** `createKitUi` builds `kitUi.devAccounts` from the brand; `Login.tsx` (shell) reads
  them from `useKitUi()` for the buttons and the `?as=` allow-list.
- **The seed:** `apps/web/scripts/seed.ts` (shell entry) passes `devAccounts(BRAND.devAccountDomain)`
  to `scripts/lib/seed.ts`, which stops importing `src/ui/lib/dev-accounts` (today the one kit-tools
  → kit-ui import). A copy's existing dev users keep matching: the domain is the one its rename
  wrote.
- Docs: `SETUP.md` and `rf-setup` keep naming `admin@rocketflare.local` (true in the kit).

`src/brand.ts` is plain data so the seed (Node) and the UI read one value. Step 6 S8 adds
`APP_SLUG` to `coreConfig(defaults)` in `config.ts`; whether `config.ts` also reads `APP_NAME` from
`brand.ts` is open question 4.

### What a published plugin sees

Nothing. No plugin reads the theme names, the name fallback or the dev accounts.

### Tests

Before: `theme-toggle.test.tsx`, `branding.test.tsx`, `login.test.tsx`, `dev-accounts.test.ts`,
the seed's account list. After: `theme-names.test.ts`; `dev-accounts.test.ts` over
`devAccounts('acme.example.com')`; `branding.test.tsx` over a fixture brand; a seed test that the
entry passes the domain through.

---

## 5. What kit-ui exports, and how it is consumed before Phase B

### Today, measured

kit-ui has 167 files. **114 of them are imported from outside kit-ui** (342 imports from the
shell, 19 from kit-sdk, 1 from kit-tools). Only 7 of the 114 sit two folders deep
(`components/agents/{forms,interrupts,timeline}/*`). So almost everything kit-ui has is already used
as if public.

### The design: one subpath per public module, listed

- **Entries are modules, not one barrel.** `@rocketflare/kit-ui/hooks/useAuth`,
  `/components/shared`, `/lib/format`, `/components/agents/RunTimeline`, `/styles.css`: the same
  paths the shell imports today with `@/ui/` replaced. The module graph is unchanged, so every lazy
  chunk is unchanged. A single barrel would merge eager and lazy modules into one graph and lean on
  `sideEffects` to split them again; the markdown rule (`components/ai` never in the eager barrel)
  exists because that is fragile. Area barrels that exist (`components/shared`) stay as entries.
- **The list is explicit:** `KIT_UI_ENTRIES` in `scripts/lib/kit-packages.mjs`, generated once from
  today's 114 targets and reviewed. In Phase B it becomes the package's `exports` keys one for one
  (no `./*` wildcard, or every file is public), with `"sideEffects": ["**/*.css"]`: `false` would let
  a bundler drop the stylesheet import.
- **The rule that stops a deep import:** a new boundary-lint kind, `internal`: an import from
  outside a package into one of its files that is not on its entry list. It gets its own baseline,
  which starts empty because the list starts as what is imported. From then on a page that reaches
  into a block's internals fails the lint, before Phase B makes the import fail to resolve. `plugin
  check` already holds plugins to the declared entries.
- **Before Phase B** nothing moves and the imports stay `@/ui/…`; the codemod rewrites them to the
  entries (§18 B1) and rewrites the CSS `@import` of `./styles/kit.css`. The kit stylesheet's own
  contents and `@source` lines survive the move unchanged, because the folders inside kit-ui keep
  their layout (`ui/components` → `src/components`, `ui/styles/kit.css` → `src/styles/kit.css`).

Step 8 (the ledger) decides which of the 114 narrow; 114 is a measured start, not a target (§14:
keep the public API small).

Rejected: `exports: { "./*": … }` (every file public, so nothing to ledger narrowly); one barrel
per area (`/agents`, `/hooks`: re-merges chunk graphs, and a new hook joins the eager graph by
accident).

---

## 6. Tests

### The harness today

`tests/ui/` runs in the `ui` and `ui-isolated` projects (jsdom, `stubFetch` route tables).
`renderWithProviders` (`tests/ui/helpers/renderWithProviders.tsx`) mirrors `App.tsx`'s providers;
`@testkit/integration` re-exports it, `makeSession` and the fetch stubs to plugins. It imports
`@/kit` for the ability matrix. Plugin tests render plugin pages through it, or with a plain
`render()` and their own wrapper.

### The design

- **`TestApp` gains `kitUi`.** `tests/test-app.ts` (the app's side, S15's pattern) loads
  `@/ui/kit` in its loader beside `@/kit`. `renderWithProviders` mounts
  `<KitUiProvider value={testApp.kitUi}>` outermost, so a page test supplies the app's assembly with
  no code of its own, and a plugin's UI test sees the app it is installed in.
- **`renderWithProviders(ui, { kitUi })`**: an override for a test that wants a different assembly.
- **`testKitUi(overrides)`** on `@testkit/integration`: a fixture assembly with no app (no units,
  a fixture nav, a neutral brand, the kit's query keys, the kit's contracts). This is the UI twin of
  `makeAgentToolContext`: a block (`SideNav`, `RunAgentModal`, `AuthCard`) is tested without the
  app, and a plugin tests its own block against a plain kit. Both new names go on the test kit's
  public API, regenerating `docs/plugin-api.md`.
- **Block tests vs page tests.** A block test renders the block over `testKitUi()`; it is a kit
  test and moves with kit-ui. A page test renders the page through `renderWithProviders` with the
  app's assembly; it is the app's scaffold test.
- Vitest's `resolve.dedupe` (if set) mirrors Vite's; the single-copy test (§3) covers both.

### Visual equivalence (new for this step)

Tests mount components; they do not prove a page looks the same. Each slice that changes what
renders (U1, U3, U4, U5, U6) proves it on the built bundle:

- **Setup:** `pnpm web build:ui` on the base and on the branch; each served by
  `node scripts/wrangler-dev.mjs --port <free>` (never 3000 or 3001) over its own
  `pgvector/pgvector:pg17` container seeded with `pnpm seed --demo`, `DEV_WORKERS_AI=off`.
- **Matrix:** every page family (`/login`, the auth holding pages, `/consent`, `/cli/confirm`,
  Home, Profile, Notifications, Activity, each Settings tab, Chat, the agents list, an agent, all
  runs, a run, Knowledge, a document, Search, the entity page, the five admin pages, the example
  plugin's page, the two domains' pages), as owner and member (global admin for `/admin`), at
  1280 and 390 pixels wide, in both themes (`localStorage.theme` set before load).
- **Comparison:** a throwaway Playwright script outside the repository takes full-page screenshots
  of both builds and compares them with `pixelmatch`, masking what changes by itself (relative
  times, the release number, run ids). Expected difference: **zero pixels** for every slice; any
  difference is listed with its cause. For U5 the stylesheet `cmp` comes first: byte-identical CSS
  makes the screenshots a check of the JavaScript side only.
- The modal (§2) is opened from its three callers; the nav is checked collapsed and expanded.

---

## 7. Slices

Every slice passes the full `pnpm gate`, `pnpm kit:boundaries` and `pnpm kit:thin-pages` at the
expected counts, and `node scripts/release-check.mjs --unreleased --base kit/1.0-phase-a`. Each
installs the published plugins with UI from their tags into a scratch clone, unmodified (analytics,
global-search, guide, inbox, issue-reports, web-knowledge, and the commercial sites and sso), runs
`plugin check`, typecheck and their `ui` and `config` tests, and quotes each
`Plugin <id>@<version>` line. Every page family is loaded through the built bundle as owner and
member, and the visual check (§6) runs where the slice changes what renders. A refactor pins
today's behaviour on the base first.

The **UI lines** column counts the fourteen step 7 lines; the whole baseline also moves with step 6.

| Slice | Scope | Files it owns | Depends on | Conflicts with | UI lines after |
|---|---|---|---|---|---|
| **U1. The assembly** | §1 without query keys and brand: `createKitUi`, `KitUiProvider`, `useKitUi`, `useBrand` (neutral only), `useUiExtensions`; `gateUnit` into kit-ui; `ui/kit.ts`, `ui/nav.ts` with `KIT_NAV` and the guard consts; `SideNav`, `useNavigationEntries`, `plugin-extensions`, `settingsTabPath`, `QuickLink`; `@/plugins/api/ui` as a shell entry over `ui-kit.ts`; `App.tsx`, `Home`, `SettingsLayout`, `pages/agents/forms` read `kitUi.units`; `TestApp.kitUi`, `renderWithProviders`, `testKitUi`; plugin API doc | `ui/lib/kit-ui.tsx`, `ui/kit.ts`, `ui/nav.ts`, `units/ui.ts`, `ui/components/SideNav.tsx`, `ui/hooks/useNavigationEntries.ts`, `ui/lib/plugin-extensions.ts`, `plugins/api/{ui,ui-kit,ui-wiring}.ts`, `plugins/types.ts`, `ui/App.tsx`, three pages, `tests/ui/helpers/renderWithProviders.tsx`, `tests/test-app.ts`, `tests/helpers/test-app.ts`, `tests/kit/integration.ts`, `kit-packages.mjs` | — | step 6 S3 (`tests/helpers/*`: merge S3 first, or merge it in before the final gate); U4 (`pages/agents/forms`) | 14 → **7** |
| **U2. Query keys** | kit-ui `queryKeys` = core only, no Proxy; the merge and its `DeclaredBy` type in `createKitUi`; the app's own families option; the duplicate-root check; `websocket-provider.test.tsx` reads `kitUi.queryKeys` | `ui/lib/query-keys.ts`, `ui/lib/kit-ui.tsx`, `ui/kit.ts`, the test | U1 | — | 7 → **4** |
| **U3. Brand and dev accounts** | §4 except themes: `LogoMark` kit-ui, `ui/brand/{BrandMark,LoginArt,index}`, `src/brand.ts`, `useAppInfo` and `login-panel.ts` fallbacks from the brand, `AuthCard`, `devAccounts(domain)`, `Login.tsx`, the seed entry and library, `.rocketflare.json` `manual`, `.login-art` rules to the app's CSS, rename writes `src/brand.ts`, docs | `ui/components/{shared/LogoMark,AuthCard,LoginArt}.tsx`, `ui/hooks/useAppInfo.ts`, `ui/lib/{login-panel,dev-accounts}.ts`, `ui/brand/**`, `src/brand.ts`, `ui/pages/Login.tsx`, `apps/web/scripts/seed.ts`, `apps/web/scripts/lib/seed.ts`, `scripts/lib/rename-lib.mjs` | U1; after U5 (the `.login-art` rules) | step 6 S8 (rename, the names guard): run U3 first | 4 → **0** |
| **U4. `RunAgentModal` as a block** | §2 | `ui/components/agents/{RunAgentModal.tsx,forms/registry.ts}`, `ui/pages/agents/{RunAgentModal,forms/index,AgentPage,AgentsPage,HomeRuns}.tsx`, `tests/ui/run-agent-modal.test.tsx`, `scripts/lib/kit-thin-pages.mjs` | — | U1 (`pages/agents/forms/index.ts`, one line) | thin pages 1 → **0** |
| **U5. The CSS split** | §3: `styles/kit.css`, `theme.css`, `index.css` as the entry, `KIT_TOKENS` and the `:where(:root)` defaults, the tooling and tests re-pointed, `ui-sources` package case, `kit-packages.mjs` map and `SPLIT`, guard tiers, docs | `ui/{index,theme}.css`, `ui/styles/kit.css`, `ui/lib/tokens.ts`, `tests/ui/contrast.test.ts`, `tests/config/ui-sources.test.ts`, `scripts/lib/{contrast,brand,design-docs-lib,kit-guard-rules,ui-lint,upgrade-lib}.mjs`, `scripts/{design-docs,rename}.mjs`, kit-only look tests, `docs/ADAPTING.md`, `docs/CONCEPTS.md`, `.claude/rules/ui.md`, `ui/CLAUDE.md` | — | U3 (`index.css`), U6 (`theme.css`, `theme-tokens.css`) | unchanged; emitted CSS byte-identical |
| **U6. Fixed theme names** | §4 themes: `THEMES` the one list, `theme-names.test.ts`, rename and adopt-look stop rewriting them, the replant note | `ui/components/ThemeToggle.tsx`, `ui/public/assets/theme-init.js`, `ui/index.html`, `scripts/lib/{rename-lib,brand}.mjs`, kit-only rename and look tests | U5 | U3 (`rename-lib.mjs`): either order, merge in before the final gate; step 6 S8 (its allowlist) | unchanged |
| **U7. UI contracts (step 6 S5)** | `contracts` on `createKitUi`; `useContracts()`; `WebSocketProvider`, `useAgents`, `useFeatureFlags` read it; re-point the 11 kit-ui type imports; the tests step 6 §1 lists | `ui/lib/kit-ui.tsx`, `ui/kit.ts`, the three readers, 11 kit-ui files (imports), UI tests | step 6 S3; U1 | step 6 S6 (merge U7 first) | unchanged |
| **U8. Entries and one copy** | §5 and §3's rule: `KIT_UI_ENTRIES`, the `internal` boundary kind and its baseline, the single-copy resolution test on fixtures, the copy count in `check-ui-bundle.mjs`, the codemod notes in §18 B1 | `scripts/lib/{kit-packages,kit-boundaries}.mjs`, a new baseline, `tests/config/ui-single-copy.test.ts`, `apps/web/scripts/check-ui-bundle.mjs`, `CONTRIBUTING.md` | U1–U4 (the entry list is taken after the moves) | step 6 S6, S7 (`kit-packages.mjs`): rebase, `--update`, never hand-merge | unchanged; `internal` baseline 0 |

**Order.** Three can start now, in parallel with step 6 S3: **U1, U4, U5** (they share one line,
`pages/agents/forms/index.ts`; merge U4 first). Then **U2** and **U3** after U1 (U3 also after
U5), and **U6** after U5. **U7** after S3 and U1; it replaces step 6 S5, so step 6 S6 waits for U7
where it waited for S5. **U8** last.

**With step 6's remaining slices:**

| Step 6 slice | Runs in parallel with | Waits for, or is waited for by |
|---|---|---|
| S3 server contracts (running) | U1, U4, U5 | U7 waits for S3; U1 merges after S3 (`tests/helpers/*`) |
| S4 CLI contracts | every U slice | — |
| S5 UI contracts | — | folded into U7 |
| S6 composers to shell | U2, U3, U6 | waits for U7 (as it waited for S5); U8 rebases over it |
| S7 config builder | every U slice | `kit-packages.mjs` merge order only |
| S8 runtime names | U2, U7 | U3 and U6 first, so its guard's allowlist holds only the truly fixed names (theme names, not `Rocketflare` or `rocketflare.local`) |
| S9a–d retyping | every U slice | — |

---

## 8. Departures from the plan's text

- **§8.7 "a generated `@source` list"**: not generated. Static globs cover packages, plugins and
  domains; the kit's stylesheet scans itself.
- **§8.7 `theme.css` "tokens, the DaisyUI theme blocks, fonts"**: the DaisyUI themes and fonts stay
  in `shared/theme-tokens.css` (a published plugin imports it by path, and its public bundle has a
  budget); `theme.css` holds the semantic token blocks.
- **§22 "the registry handed in through the UI assembly"**: handed in as a prop (§2), because the
  assembly is eager. Open question 1.

---

## 9. Open questions

1. **`RunAgentModal`'s forms: a prop (this design) or a field of the assembly?** Recommend the
   prop: the assembly is in the main bundle and the forms are not; the three callers already import
   from `./forms`.
2. **A copy's unprefixed query families: allowed through `createKitUi({ queryKeys })`?** Recommend
   yes, checked only against collisions with the kit's roots and the units'. Forcing `<id>:` roots on
   a replant renames the server's nudge entities too.
3. **kit-ui's entries: one per public module (114 today) or fewer, coarser barrels?** Recommend one
   per module for Phase B, because it keeps every lazy chunk as it is; step 8 narrows the list.
4. **`src/brand.ts` and step 6 S8:** should `config.ts`'s `coreConfig(defaults)` read `APP_NAME`
   (and `APP_SLUG`) from `src/brand.ts`, so the rename writes one shell file for names? Recommend
   yes, decided in S8 with this file in front of it.
5. **`KIT_NAV` labels:** the plan exports the kit's nav items by id (§8.6), which seals their labels
   and icons in kit-ui (§14 says labels stay in the shell). Recommend keeping the plan's design:
   `ui/nav.ts` relabels by spreading (`{ ...KIT_NAV.chat, label: 'Ask' }`), and the item carries the
   route's guard const, which is the part worth sealing.

---

## 10. Claims not verified

- `:where(:root)` token defaults losing to the app's `[data-theme]` blocks in a browser: reasoned
  from specificity (0 against 0,1,0), not rendered.
- Tailwind resolving `@rocketflare/kit-ui/styles.css` was proven through a workspace link only, not
  from a published package in `node_modules`.
- That no published plugin's UI test renders a nav reader outside `renderWithProviders`: from the
  imported names only; U1 runs them. **Settled by U1 (§11): they pass unmodified.**
- `@/plugins/api/ui` as a shell entry: the surface parser and `plugin check` were not run against it.
  **Settled by U1 (§11): both accept it.**
- The screenshot comparison is a design; the script does not exist yet, and the masks will need
  tuning on the first slice.
- `KIT_TOKENS`' fallbacks: not written; that the five series fallbacks stay distinct and above the
  contrast floors is a requirement, not a result.
- The 114-entry count includes test-kit-facing and SDK re-export targets; how many are pages'
  deep imports of block internals (as against intended entries) was not reviewed file by file.
  **Settled by U8 (§11): reviewed file by file; 119 targets, 118 public, one internal (the test
  kit's), fixed.**

---

## 11. As built

(One note per slice, added when it merges.)

### U4. `RunAgentModal` as a block (`kit/s7-u4-run-agent-modal`)

Built as §2 says, and open question 1 as recommended (a prop): the block is
`ui/components/agents/RunAgentModal.tsx` with a required `formFor` prop, kit-ui has
`createFormFor(registered)` and `jsonForm` in `ui/components/agents/forms/registry.ts`,
`pages/agents/forms/index.ts` keeps the app's registry and is `createFormFor(AGENT_FORMS)`, and
`AgentsPage`, `AgentPage` and `HomeRuns` pass `formFor={formFor}` from `./forms`. The block imports
no shell file; `pnpm kit:boundaries` stays at 26 with no new line. Thin pages 1 → 0 by `--update`;
`AWAITING_DECISION` is kept, empty, for the next page that waits on a decision. Where it differed:

- **`FormFor` keeps the bare-key overload.** The shell's `formFor` took an agent or an `AgentKey`
  (a key alone gets the registered form or the JSON one). `createFormFor` returns the same
  signature, typed `FormFor`, and the prop takes that type, so a copy that calls `formFor('key')`
  still compiles. The registry type is `AgentFormRegistry` (`Partial<Record<AgentKey, AgentForm>>`).
- **The unit list is still `uiUnits`.** §2's line reads `kitUi.units`; that is U1's change to the
  same line, so U4 left the read as it was.
- **`pages/agents/forms` still exports `jsonForm`** (re-exported from the registry), with
  `schemaForm` and the form types: `tests/config/run-timeline.test.ts` and a copy's own code import
  them from there.
- **The pins use the app's registry, not `createFormFor({})`.** Written and passing on the base
  first, they render the modal as its callers do, with a plugin form contributed through the
  plugin UI barrel (mocked, so the file runs in `ui-isolated`): a plugin's registered form beats
  the agent's schema and posts its own parsed draft; the schema form keeps focus while typing, posts
  `{ agentKey, input }` and hands the run to `onStarted`; the JSON fallback refuses text that is not
  JSON without posting, then posts the parsed object; a 400's `details` land on the field and the
  message is toasted; a 503 `agent_runs_not_configured` replaces the form with no toast; no agent
  renders nothing. After the move they changed only by supplying `formFor`. §2's two cases were
  added beside them (`createFormFor({})` gives the plugin's agent its schema form; a hand-written
  form in a given registry wins).
- **A callers test the design did not list**, `tests/ui/run-agent-modal-callers.test.tsx`: it
  replaces `pages/agents/forms`' `formFor` with one answering a marker form and opens the modal
  from each of the three pages. Without it, a caller passing `createFormFor({})` passes every
  other test (the fixture agent has no registered form).
- **Mutations**, each run against the two modal files and `run-timeline.test.ts`; all caught:

  | Mutation | Tests that fail |
  |---|---|
  | `createFormFor` always answers `jsonForm` | 7 modal + `formFor` in run-timeline |
  | the app's registry drops plugin forms | the plugin-form pin + run-timeline's `formFor` |
  | `AgentsPage` passes `createFormFor({})` | callers: the agents list |
  | `AgentPage` passes `createFormFor({})` | callers: an agent's page |
  | `HomeRuns` passes `createFormFor({})` | callers: Home's runs section |
  | `createFormFor` skips the schema rung | 5 modal + run-timeline's `formFor` |
  | `createFormFor` ignores the registered rung | the plugin-form pin, the given-registry case, run-timeline's `formFor` |
  | the modal ignores its prop (builds `createFormFor({})`) | the plugin-form pin, the given-registry case, all three callers |
  | `jsonForm` accepts text that is not JSON | the JSON fallback pin |
  | the modal rebuilds the form every render | the focus pin |
  | the modal drops the 503 empty state | the 503 pin |
  | the modal drops a 400's field issues | the 400 pin |
  | submit posts the raw draft, not the parsed one | the plugin-form and JSON pins |

- **Real run:** `pnpm web build:ui`, `wrangler dev` with `DEV_WORKERS_AI=off` on its own
  `pgvector/pgvector:pg17` database, `pnpm seed --demo`, headless Chrome over CDP as the owner.
  From the agents list and from the qualify agent's page the modal opened with the schema form
  (`Lead Id`), and the submitted run settled `succeeded` with the lead as its input. Home offers
  the modal only to an organisation with no runs, and only for its starter agent
  (`research-topic`): with the owner added to the seed's run-free `northwind` (in that throwaway
  database), Home opened the modal with research-topic's hand-written form (the registered rung,
  in the built bundle) and the run started, then failed for want of a provider, as it should.
  The §6 screenshot matrix was not run: the modal's markup is unchanged but for the prop.
- **Plugins**, unmodified, from their tags into a scratch clone of the branch at the slice's commit
  (before step 6 S3 was merged in), installed as `kit.yml`'s plugins job does: analytics 3.17.0,
  web-knowledge 3.17.0, guide 3.16.0 and the commercial sites plugin 0.13.1. `plugin check`,
  typecheck and each plugin's ui and config tests pass. The plugin API is unchanged
  (`node scripts/plugin-api-doc.mjs`: up to date, 847 members).

### U5. The CSS split (`kit/s7-u5-css-split`)

Built as §3 says, with these differences:

- **The split alone is byte-identical** (`cmp`, 227,817 bytes), as the prototype found. **The
  fallbacks add 46 rules and nothing else** (+5,583 bytes): Lightning CSS writes a custom property
  whose value is a `color-mix()` twice, a plain `var()` first and the `color-mix()` under
  `@supports (color: color-mix(…))`, so the one `:where(:root)` block comes out as 46 leaf rules.
  Compared rule by rule with postcss: 0 removed, 0 of 1,752 shared rules out of order, and the
  branch's stylesheet with the 46 removed is byte-for-byte the base's. Every JavaScript chunk is
  identical once Vite's content hashes are taken out of names and references (the stylesheet's
  hash is in a shared chunk's preload list, so every chunk's hash moves). 78 chunks before and after.
- **`KIT_TOKENS` holds all 47 tokens `theme.css` declares**, not only those the kit reads today:
  `--overlay`, `--surface-nav` and `--series-2…5` are read by no kit file, but they are the
  theme's contract (published plugins chart with the series). The test checks that every token
  the kit reads is in the list (or DaisyUI's, Tailwind's, `theme-tokens.css`'s or `kit.css`'s
  own), that the block is exactly the list, that both theme blocks declare all of it, that no
  fallback is a colour literal, and, beyond the design, that **the fallbacks alone pass every
  contrast pair** over the default DaisyUI themes, with five distinct series. That took
  `color-mix(in oklch, …)` fallbacks (the contrast library reads `srgb` and `oklch` mixes), tone
  surfaces at 5% (6% left `--color-warning` at 4.49:1), `--text-secondary: var(--color-secondary)`
  (the equal-tokens rule) and `--shadow-panel: none`.
- **The `.login-art*` rules stay in `kit.css`.** U3 moves them with the drawing; moving them here
  would have reordered rules. They read only tokens, so a rebrand still never edits `kit.css`.
- **The look tooling's field is renamed:** `indexCss` is `themeCss` in `brand.mjs`,
  `design-docs-lib.mjs`, `rename-lib.mjs` and `upgrade-lib.mjs` (and their `.d.mts`), and
  user-facing labels say `theme.css`. `fontLoading` takes `stylesCss` (`index.css` and
  `theme.css`), since a font can be `@import`ed by the entry.
- **The upgrader learned the move** (the design left it to the replant): `LOOK_FILES` is
  `theme-tokens.css`, `theme.css`, `index.html`, `main.tsx`, then `index.css` kept last so the
  release that splits the file still sees a copy's own look in it. A copy with its own look gets
  the added `theme.css` as `manual`, its merged copy the kit's file holding the copy's own blocks
  (`ownLookForAddedFile`). Proven by unit tests, not by an end-to-end `kit:upgrade` of a
  rebranded copy.
- **The guard** names `ui/index.css` and `ui/theme.css` in the `open` tier; `ui-primitives` is now
  `ui/styles/**`. `.rocketflare.json` named neither file, so it is unchanged. The design lint's
  `TOKEN_FILES` is unchanged: `theme.css` holds custom-property definitions only, which the
  raw-colour rule already allows (263 files, 0 bans).
- **`ui-sources` in place** checks every `src/ui/` folder except `pages`, `public` and `styles`
  against `kit.css`'s own globs: U3's `ui/brand/` (the app's) must join that exclusion. The
  package case runs over `UI_PACKAGES` when one exists and is proven on a fixture.
- Two comments still say `index.css` because their files belong to slices in flight:
  `ui/lib/environment.ts` (U1) and `ui/components/agents/RunStatusBadge.tsx` (U4).
- **In a browser** (both builds served by `wrangler-dev.mjs` over one seeded `pg17` database):
  login, Home, an agent page, Settings and a document page at 1280 and 390 pixels in both
  themes, 20 pairs, **0 differing pixels** in every pair. The computed value of eight tokens on
  `<html>` is the same on base and branch in both themes, and differs from what the same tokens
  resolve to with `data-theme` removed (the fallbacks): the theme blocks win.
- **Plugins, unmodified**, installed from their tags into a scratch clone of the branch and of the
  base as `kit.yml` does (`analytics@3.17.0`, `web-knowledge@3.17.0`, `guide@3.16.0`, and the
  commercial `sites@0.13.1` from its local checkout): `plugin check` passes (5 plugins), typecheck,
  the `ui` (109 files, 1,082 tests) and `config` (141 files, 2,257 tests) suites pass, and
  `build:ui` gives 220 chunks on both. Every stylesheet the build emits, the plugins' lazy-chunk
  stylesheets and the sites plugin's public `site.css` included, is byte-identical to the base's,
  except the main one, which differs by the same 46 fallback rules (0 removed, 0 of 2,019 shared
  rules reordered); every JavaScript file is identical once hashes are taken out.
- Contrast: a light `--text-muted` moved to `oklch(0.8 …)` fails 7 of 140 contrast tests. The
  token test fails on a fallback line removed from `kit.css`, a new `var(--x)` in `kit.css`, a
  token removed from a theme block, a literal fallback, and a fallback under the floors.

### U1. The UI assembly (`kit/s7-u1-assembly`)

Built as §1 says, without query keys (U2), brand, `LogoMark` and dev accounts (U3) or contracts
(U7): `createKitUi({ units, nav, quickLinks, settings, brand? })`, `KitUiProvider`, `useKitUi`
(throws `KitUiMissingError`), `useBrand` (only the neutral `{ name: 'App' }` fallback until U3) in
`ui/lib/kit-ui.tsx`; `gateUnit` moved there; `useUiExtensions` / `uiExtensionsOf`; `ui/kit.ts` and
`ui/nav.ts` (groups of `KIT_NAV` items by id); `SideNav`, `useNavigationEntries`,
`plugin-extensions`, `settingsTabPath` and `QuickLink` kit-ui; `@/plugins/api/ui` a shell entry
over the SDK's `plugins/api/ui-kit.ts`; `App.tsx`, `Home`, `SettingsLayout` and
`pages/agents/forms` read the assembly. Boundary lines 26 → 19 on the branch (18 after merging
U5's removal), the 7 of the table above, removals only. Thin pages 0 of 78. Where it differed:

- **The nav model is its own file, `ui/lib/nav-config.ts`** (`NavItem`, `NavGroup`, `NavConfig`,
  `PluginNavGroup`, `composeNav`, `filterNavConfig`, `activeNavTarget`…), not `SideNav.tsx`:
  `kit-ui.tsx` composes the nav and `SideNav` reads `useKitUi()`, so the model in `SideNav` would be
  a cycle. `SideNav.tsx` re-exports every name, so no importer changed.
- **The guard consts live in `ui/lib/kit-nav.ts` beside `KIT_NAV`**, not in `feature-guards.ts`:
  that file exports only `featureGuard` by rule (`lib/CLAUDE.md`), and each const belongs with the
  item that carries it. `CHAT_GUARD`, `AGENTS_GUARD`, `KNOWLEDGE_GUARD` (documents and search),
  `SETTINGS_GUARD`, `ACTIVITY_GUARD`, `ADMIN_GUARD`; `App.tsx` guards those pages with them and
  `SETTINGS_PAGE_GUARD` is `SETTINGS_GUARD`.
- **`KitUi.appNav`**, the nav as handed in, beside the composed `nav`: `navigationEntries` splices
  the units' groups itself (it records each entry's source), so handing it the composed nav would
  list a unit's items twice.
- **`navigationEntries(units, checks, sources)` takes the kit's entries as a third argument**, and
  `@/plugins/api/ui` keeps the published two-argument form as a plain function defaulting
  `sources` to the app's assembly (no published plugin calls it; the public API keeps its meaning).
  `NavigationSources` is new on the entry.
- **`TestApp.kitUi` is a lazy `kitUi(): Promise<KitUi>`**, not a value loaded with the app: the api
  suites and the evals share the loader and must not import React and every UI entry.
  `renderWithProviders` calls `needTestKitUi()` on import, `preloadTestApp` loads it, and
  `testAppKitUi()` reads it synchronously. `testKitUi(overrides)` is on `@testkit/integration`.
- **Extensions are not gated**, as today: `gateUnit` copies them. §1's design never gated them; a
  key's owner reads every unit's.
- **The `defineDomainUi`-first ordering in `ui-wiring.ts` stays**: `useAuth` still reaches
  `query-keys.ts`, which reads `units/ui.ts`, until U2. The comment now says so.
- **The main bundle grows by 1,808 bytes** (327,988 → 329,796): `CORE_QUICK_LINKS` was tree-shaken
  before (no eager reader rendered it) and the assembly now carries it, with the provider and the
  error. Chunks: the same 78 names; the CSS is byte-identical.
- **Tests as built.** Pins first, passing on the base: `tests/ui/assembly-nav.test.tsx` (the side
  nav per role, global admin with and without an organisation, a flagged member; the settings tabs
  per role and with `mcp`; the destinations list), `tests/ui/assembly-units.test.tsx` (fixture
  plugins and a domain through mocked barrels: extension order, unit groups in the nav, the domain
  gate on every door and for a global admin, public and noTenant routes ungated, one guard object
  per route and nav item, each kit page opening exactly where its nav item shows), and
  `tests/example-hr/ui/leave-nav.test.tsx` (the real domain's item). After: `tests/ui/kit-ui.test.tsx`
  (§1's `create-kit-ui` and `kit-ui-provider` cases, in one file, with `SideNav` and
  `useUiExtensions` over `testKitUi()`). The composition pins stay in `tests/ui` (jsdom), filtered
  to the kit's labels and sources, since `kit-only` cannot render.
- **Mutations**, each run against the seven nav/assembly files; all 17 caught:

  | Mutation | Tests that fail |
  |---|---|
  | `createKitUi` skips the gate | 8: the domain-gate pins, leave-nav |
  | the gate leaves nav items alone | 7: the gate pins, leave-nav |
  | public and noTenant routes gated | 3: the two route pins, kit-ui's gate case |
  | `KIT_NAV.settings` loses its guard | 9: the nav and destinations pins |
  | `KIT_NAV.admin` carries `SETTINGS_GUARD` | 10: the nav and destinations pins |
  | `createKitUi` hands no units | 21 |
  | extensions in reverse unit order | the extension pin, kit-ui's hook case |
  | extensions drop the domains | the extension pin |
  | `navigationEntries` ignores the settings guard | 4: destinations, navigation-entries |
  | the quick links not listed | 5: destinations, navigation-entries |
  | `Home` reads ungated `uiUnits` | the every-door gate pin |
  | `SettingsLayout` reads ungated `uiUnits` | the settings-tab gate pin |
  | the header slot reads ungated `uiUnits` | the every-door gate pin |
  | `useKitUi` answers an empty default | kit-ui's provider case |
  | the per-guard cache removed | the guard-identity pin, kit-ui's identity case |
  | the per-unit cache removed | kit-ui's identity case |
  | `SideNav` renders `appNav` (no unit groups) | 7: leave-nav, the unit-group and gate pins |

- **Real run:** `pnpm web build:ui` on base (`kit/1.0-phase-a`) and branch, each served by
  `wrangler dev` (`DEV_WORKERS_AI=off`) over one `pgvector/pgvector:pg17` database seeded with
  `pnpm seed --demo`, headless Chrome over CDP. As owner and as member the side nav, its links, the
  settings tabs (each opened, none errors), the Home links, the page each nav item lands on and the
  refused pages are identical on base and branch. Owner: Home, Chat, Agents, Knowledge, Search,
  Example feature, Leave, Leads · Organisation: Settings, Activity; tabs General, People, Groups,
  Domains, API keys, AI, Prompts, Agent models, Usage; `/admin` → `/`. Member: the first group
  only; `/settings`, `/activity`, `/admin` → `/`. Screenshots of Home and Settings at 1440 and 390
  in both themes, 16 pairs: 10 differ by 0 pixels, the six 1440 Home pairs (a member's Settings is
  Home) by 59 pixels each, one "sent 17m ago" against "18m ago" (the branch was shot a minute
  later).
- **Plugins, unmodified, on the final code** (the merge with `kit/1.0-phase-a` at S4 and U5),
  installed as `kit.yml` does into a scratch clone: analytics 3.17.0, web-knowledge 3.17.0, inbox
  3.16.0, connectors 3.16.0, guide 3.16.0, and the commercial sites 0.13.1 and sso 0.11.0 from the
  local checkout at their tags. `plugin check` (8 plugins), typecheck, every plugin's `ui` (29
  files, 355 tests) and `config` (36 files, 710 tests) tests and `build:ui` (229 chunks) pass. This
  settles §10's two U1 claims: no published plugin's UI test needs the provider outside
  `renderWithProviders`, and the surface parser and `plugin check` accept `ui.ts` as a shell entry.
  The plugin API grows by two members (`NavigationSources`, `testKitUi`: 848 → 850), none removed.
  Found on the way, not U1's: `pnpm kit:boundaries` with guide installed fails on its seeded
  `src/host/guide/content.generated.ts` (unclassified; `kit-packages.mjs` has no rule for
  `src/host/<id>/`), on the base too; it is not a gate step.

### U6. Fixed theme names (`kit/s7-u6-theme-names`)

Built as §4 says, with these differences:

- **The five files held.** Under `src/` (installed plugins excepted) exactly five files name a
  theme: `ui/components/ThemeToggle.tsx`, `ui/public/assets/theme-init.js`, `ui/index.html`,
  `ui/theme.css`, `shared/theme-tokens.css`. No plugin-facing constant names one, and the kit has
  no separate bundle. Tests that name them: `tests/ui/theme-toggle.test.tsx`, and the two new
  ones. `contrast.test.ts` and the look tooling match by the `-light`/`-dark` suffix and name none.
- **`tests/config/theme-names.test.ts`** checks more than agreement: `THEMES` is a light then a
  dark of one prefix; `theme-tokens.css` defines exactly those, light `default`, dark
  `prefersdark`; `theme.css` has exactly the two selectors; `index.html` starts on light;
  `theme-init.js` accepts exactly the two; the set of files naming one is exactly the five; and no
  file selects or defines a theme `THEMES` lacks. Mutations: a renamed `theme.css` selector fails
  two cases, a sixth file naming a theme fails one.
- **`ThemeToggle.tsx` reads `THEMES`** (`const [LIGHT, DARK] = THEMES`, an `isTheme` guard)
  instead of repeating the literals, so the list is the one list in TypeScript too. The JS
  chunks' hashes move with it; the stylesheet does not.
- **The rename change is `KIT.fixed`** in `rename-lib.mjs`, protected like `KIT.preserved` but
  only as a whole name (`(?![\w-])`: `rocketflare-lightbox` still moves). Because
  `applyReplacements` is the one translator, the rename, `kit:upgrade`, `plugin add|upgrade` and
  `design:docs --adopt-default-look` all keep the names with no edit of their own; `brand.mjs`
  needed comments only (its blocks match by suffix). The rename's summary prints the fixed names.
  The edit in `rename-lib.mjs` is the constant, the loop and three comment lines, for U3 to merge
  over.
- **The fallback writes the fixed name when the toggle mounts**, not on the next toggle:
  `ThemeToggle`'s effect saves the state it starts from, and both shells mount one (`Layout`,
  `AuthCard`). A person who had picked the theme opposite to their OS gets the OS one once and
  picks again. `tests/ui/theme-fallback.test.tsx` runs `theme-init.js` itself in jsdom, then
  mounts the toggle under a `MutationObserver` (every old value of `data-theme` across the mount
  is the OS theme: no repaint), then toggles. Mutation: `theme-init.js` accepting any saved
  value fails four of five cases.
- **In a browser, final code** (headless Chrome over CDP, `wrangler dev` serving the built
  bundle, the same database): cold `/login` 12 requests, 281,757 bytes (7 asset files: the six
  start-up files and one font); cold Home as owner 30 requests, 353,234 bytes; the same
  click-through, 32 chunk loads, none failed, no console error after sign-in.
- **In a browser, base against the first cut** (before the `plugins` group; headless Chrome over CDP, the branch's built bundle served by `vite
  preview`, a log of every `data-theme` value installed before any page script):
  `localStorage.theme` = `my-app-light` or `my-app-dark`, reload, under
  `prefers-color-scheme: light` → `rocketflare-light`, under `dark` → `rocketflare-dark`, in all
  four cases; the attribute only ever held the OS theme after `theme-init.js` ran (the log is the
  script's value, then React's same value); `localStorage` held the fixed name after that first
  load; the next load kept it; a click saved the other fixed name.
- **Emitted CSS is byte-identical**: the branch's `index-*.css` is the same file, same hash, as
  the base's. A copy renamed with this branch's rename (`my-app`, as `kit.yml` does) now emits
  the KIT's stylesheet byte for byte, where before it differed in the theme names; its `ui`
  (84 files, 763 tests) and `config` (113 files, 1,680 tests) suites, typecheck and `build:ui`
  pass, and `grep` finds no `my-app-light`/`-dark` anywhere in it.
- **What published plugins select on**: across every plugin in the published repository, only
  analytics names a theme: `ui/drizzle-cube-theme.css` selects
  `:root[data-theme="rocketflare-light"], :root[data-theme="rocketflare-dark"]`, and
  `CubeClientProvider.tsx` compares `data-theme` to `rocketflare-dark` to mirror a `dark` class
  for drizzle-cube (plus its ui test). The commercial sites plugin selects on its own site theme
  keys, not the kit's names. **The design's guess that a renamed copy broke these is wrong**:
  `pnpm plugin add` translates a plugin's text with the copy's names, so a renamed copy got
  `acme-dark` in the plugin as well, consistently. The real argument is the next step: kit-ui
  arriving as a package is never translated, so the names inside it must be the app's names.
  The consequence for the replant: an installed plugin's files carry the copy's old names too and
  must be renamed with the copy's own (§18 "Replant" of the plan, and the porting note).
- **A copy renamed before this release that takes kit or plugin files through the new tooling**
  gets the fixed names in them while its own files still say `<slug>-`: the porting note
  (`fixed-theme-names`, `breaking`, `manual`) says to rename the copy's names first.
- **Plugins, unmodified**, installed from their tags into a scratch clone of the branch, and of
  the base for comparison, as `kit.yml` does: `analytics@3.17.0`, `guide@3.16.0` and the
  commercial `sites@0.13.1` from its local checkout. `plugin check` passes (4 plugins), typecheck,
  `ui` (110 files, 1,095 tests) and `config` (142 files, 2,218 passed, 11 skipped) pass,
  `build:ui` gives 219 chunks, and all six stylesheets the build emits (the main one, four lazy
  chunks' and the sites plugin's public `site.css`) are byte-identical to the base host's.

### U2. Query keys (`kit/s7-u2-query-keys`)

Built as §1 says: `ui/lib/query-keys.ts` holds the kit's families only, a frozen plain object
(`queryKeys`, type `KitQueryKeys`), with no Proxy and no import of the app. The merge is
`mergeQueryKeys` in a new `ui/lib/query-key-merge.ts`, called once by `createKitUi`: the kit's
families, then the app's own (`createKitUi({ queryKeys })`), then each unit's in unit order. A root
declared twice throws `QueryKeyRootCollisionError` naming both owners. `kitUi.queryKeys` is typed
`KitQueryKeys & A & UnitQueryKeys<U>`, the unit part through `DeclaredBy`. Boundary lines 17 → 13
after merging the base (the four `query-keys.ts` lines, removals only; `SPLIT` loses its entry).
Thin pages 0 of 78. Where it differed:

- **WebSocketProvider holds no query-key read.** What a nudge invalidates is computed in shared
  (`invalidationsFor`, the entity string is the root); the provider only calls
  `invalidateQueries`. Nothing to move there, so U7's edits to it do not meet this slice's.
- **`defineDomainUi` erased a domain's family type**, so the base's merged type never held the
  example domains' roots, only the plugin's. It now keeps `queryKeys` exactly
  (`DefinedUiDomain<S, Q>`, not exported), and `units/ui.ts` types `uiUnits` as each unit was
  installed (`AppUiUnit`), not widened to `UiUnit`.
- **The app's families with a kit root: refused at compile time and at assembly.** `AppQueryKeys`
  maps every kit root to `never`, so `createKitUi({ queryKeys: { members: … } })` does not compile;
  the merge refuses it at run time too. A unit against a unit, the kit or the app is refused only
  at assembly: a unit's roots are runtime strings in a list typed per unit, and their `<id>:`
  prefix is already `plugins.test.ts`'s. The assembly is eager (`ui/kit.ts` evaluates at app
  start), so a collision stops the app before the first render, not on a first read.
- **The only behaviour change is that error case.** Before, nothing refused a duplicate root: the
  kit's family won over a unit's, and a later unit silently replaced an earlier one's.
- **The `defineDomainUi`-first ordering in `ui-wiring.ts` is gone**, proven unnecessary:
  `tests/ui/ui-entry-load-order.test.ts` imports each installed unit's UI entry first in a fresh
  registry and finds every unit in the list. It failed on the base for a domain entry imported
  first (2 of 3 cases: `APP_DOMAIN_UIS` held `undefined`), and passes now.
  `tests/config/plugin-ui-kit-graph.test.ts` gains a runtime-import graph check: no module a UI
  entry reaches at run time reads a unit list.
- **The bundle: 78 → 92 chunk names; the CSS is byte-identical.** The cycle made the unit list,
  and everything it reaches, statically reachable from every page that imports `query-keys`;
  Rolldown merged that set into the main chunk. Without it, 14 groups of modules that main and
  some pages share (shared contracts such as `units.ts`, `auth.ts`, `tenants.ts`, `groups.ts`;
  `useAuth`, `AbilityContext`, `useInvitations`) become common chunks, each preloaded by
  `index.html`. Nothing moves to lazy loading. Main 329,757 → 321,269 bytes; the start-up set
  7 → 21 files, 644,354 → 646,986 bytes (196,642 → 201,756 gzip); all JS 1,256,005 → 1,261,203.
  Putting the cycle back (`query-keys.ts` importing `units/ui`) restores exactly 78. Not fixed
  here: restoring the old shape needs either that edge or a chunking rule in `vite.config.ts`.
- **Unit goldens live with the unit.** A core test may not name a removable example
  (`tests/kit-only/example-surfaces.test.ts`), and `plugin check` refuses a unit's test that
  imports past the declared entries. The core tests walk `kitUi.units`; each example pins its own
  family through `testKitUi` (`tests/example-hr/ui/leave-query-keys.test.tsx`,
  `tests/example-sales/ui/lead-query-keys.test.tsx`,
  `src/plugins/example-feature/tests/ui/notes-query-keys.test.ts`). `testKitUi` now types its
  merged keys as `createKitUi` does.
- **Published names unchanged.** `node scripts/plugin-api-doc.mjs`: 850 members, no diff.
  `queryKeys` was never on `@/plugins/api/ui`; plugin hooks read their own keys objects.
- **Tests as built.** Pins first, passing on the base: the golden (130 kit keys, byte for byte),
  what a nudge invalidates (a kit entity, Home, each unit root, the typed events), the collision
  behaviour as it was, the types. Then `query-keys-collisions.test.ts` (unit/unit, unit/kit,
  app/kit, app/unit, merge order, frozen) and `query-keys-types.test.ts` (unknown family, exact
  unit types, app families, a kit root refused, the app's merge carrying every installed unit's
  type). Fifteen mutations, each caught: a kit root renamed, a key segment renamed, a unit dropped,
  the domains' families dropped, merge order reversed, the duplicate check off, the merge made
  lazy, a nudge mapped to the unit id, `agent-run` not refreshing Home, the provider invalidating
  nothing, `NonNullable` in place of `DeclaredBy`, `defineDomainUi` erasing again, an app family
  allowed a kit root, the units list widened, and the cycle put back.
- **Plugins, unmodified**, installed from their tags into a scratch clone of the branch as
  `kit.yml` does (`plugin add … --apply --allow-dirty`, then `db:generate --name
  plugin-<id>-<version>`): `analytics@3.17.0`, `web-knowledge@3.17.0`, `inbox@3.16.0`,
  `connectors@3.16.0`, `guide@3.16.0`, and the commercial `sites@0.13.1` and `sso@0.11.0` from the
  local checkout. `plugin check` passes (8 plugins), typecheck passes, `ui` (125 files, 1,220
  tests) and `config` (150 files passed, 1 skipped; 2,452 tests passed, 11 skipped) pass,
  `build:ui` passes (243 chunks).
- **The real look**, on the built bundle served by `wrangler-dev.mjs` (`DEV_WORKERS_AI=off`) over
  a seeded demo database, in headless Chrome over CDP as the owner: a qualify run started for a
  fresh lead. The leads page's line went from `Look Co · new` to `Look Co · disqualified · score 50`
  within 150 ms, and the runs list in a second tab gained the run. Both refetched with no
  navigation and the same document. The socket carried `entity.changed` for `agent-run` and
  `example-sales:leads`. A member's role changed from one tab (`PATCH /api/members/:id`) showed in
  the People list of another tab in 150 ms, again with no reload, and the change back did too.

### U3. Brand and dev accounts (`kit/s7-u3-brand`)

Built as §4 says (themes apart), with these differences:

- **The neutral brand is `{ name: 'App' }` alone**: no `Mark`, no `LoginArt`, no tagline. With no
  `KitUiProvider`, `LogoMark` draws an empty box of the mark's size (`aria-hidden`) and `AuthCard`
  no panel, so a leaf rendered alone shows no kit artwork and nothing throws. The `rocket`
  default lives in the app's `ui/brand/index.ts` (`loginPanelArt`), not in kit-ui; `useAppInfo`
  falls back to `brand.loginPanelArt ?? 'none'`. The neutral dev-account domain is `example.test`.
- **`src/brand.ts` is `BRAND`**: `name`, `tagline`, `devAccountDomain`, frozen, importing nothing.
  The rename writes it (`applyBrand` in `rename-lib.mjs`, three `<field>: '<text>'` lines) and
  its token pass skips the file; it is NOT in `EXCLUDED_PATHS`, so `kit:upgrade` still
  translates the kit's version of it like any other. `KIT.fixed` and the preserve loop merged
  unchanged. `units.mjs` gained `brand` among the kit's root names.
- **The seed library takes the accounts and the name**: `SeedApp` gains `appName` (the single
  tenant's name when `APP_NAME` is unset; it was the UI's `APP_NAME`) and `devAccounts`;
  `seedAccounts(accounts)` splits them into members, owner and global admin and throws with no
  owner. The entry passes `appName: BRAND.name, devAccounts: devAccounts(BRAND.devAccountDomain)`.
  `tests/config/seed-accounts.test.ts` holds the entry's source to that and the library to no
  `src/ui` import.
- **`devAccountLabel` moved to `ui/lib/dev-account-label.ts`.** The assembly builds the list at
  start, so `dev-accounts.ts` is in the main bundle; its `roleLabel` import folded the `groups`
  and `tenants` chunks into `LogoMark` (92 → 91 chunk names against the merged base). The label
  is the lazy login page's; a test holds `dev-accounts.ts` to type imports.
- **Tests**: `tests/ui/brand-pins.test.tsx` (12, written and passing on the base first: the card's
  name and mark, `APP_NAME`, `APP_TAGLINE`, `APP_LOGO_URL`, the three panels, health failing and
  slow, the side nav, the dev buttons with and without dev login); `brand-assembly.test.tsx`
  (a fixture brand, "Harbour Ops", through every fallback, and a bare render); `dev-accounts.test.ts`
  over `devAccounts('acme.example.com')`; kit-only `brand-values.test.ts` (no kit-ui file holds
  the kit's brand values), `rename-lib.test.ts` (`applyBrand`) and `agent-docs-renamed.test.ts`
  (a renamed copy's `brand.ts` and the rename's report line). `branding.test.tsx` is unchanged.
- **Mutations, each caught** (tests failing): the fallback name hard-coded (4), the tagline
  fallback hard-coded (2), the art fallback ignoring the brand (8), `LogoMark` ignoring the
  configured URL (7), `LogoMark` ignoring `brand.Mark` (10), `AuthCard` ignoring
  `brand.LoginArt` (5), the assembly's accounts at a fixed domain (2), a fixed domain inside
  `devAccounts` (5), the seed entry passing a fixed domain (1), the seed library ignoring the
  accounts (1), `Login` ignoring the `?as=` allow-list (1), the dev buttons shown in production
  (3), dev login offered by the server in production (1), the rename translating `brand.ts`
  instead of writing it (1), a value import in `dev-accounts.ts` (1).
- **The `.login-art*` rules moved** to the end of `ui/index.css`, after the app's-own marker.
  The emitted stylesheet has the same 1,798 rules; the 281-byte block is byte-identical and the
  text outside it is identical; it moved past `.main-gradient`, `toast-in`, `activity-arrive`
  and its reduced-motion `@media`, none of which can match the drawing's elements. Computed
  styles of the panel and the drawing's four classes are equal on base and branch, in both
  themes at 1280 and 390 px.
- **Bundle**, against a build of the merged base (U2 in): the same 92 chunk names; the
  stylesheet the same size (233,400 bytes), its only change the block's move; `index` 321,269 →
  319,496 bytes; the `LogoMark` chunk (where kit-ui's shared code lands) 191,252 → 193,641.
- **Boundary baseline**: the three `LogoMark` lines removed (`AuthCard.tsx`, `SideNav.tsx`,
  `shared/index.ts -> shared/LogoMark.tsx`), 13 → 10 after U2; the UI's lines are zero.
- **A renamed copy** (`rename.mjs my-app --domain example.com`, install, `plugin-api-doc`,
  `lint:fix`): `brand.ts` reads `name: 'My App'`, the kit's tagline, `devAccountDomain:
  'example.com'`; the rename reports "the seeded global admin is admin@example.com"; the seed
  entry reads `BRAND`; no `rocketflare.local` left under `apps/web/src` or `scripts`; `ui` (90
  files, 859 tests) and `config` (115 files, 1,694 passed, 3 skipped), typecheck and `build:ui`
  pass (before the U2 merge).
- **In a browser** (headless Chrome over CDP, each built bundle served by `wrangler-dev.mjs`,
  `DEV_WORKERS_AI=off`, over one seeded demo database): base and branch show the same sign-in
  page (Rocketflare, the mark, the rocket panel, four quick logins with the global admin at
  `admin@rocketflare.local`), the Owner button lands on Home signed in, the side nav shows the
  name and mark, the title is `Rocketflare` then `[dev] Rocketflare`. Sixteen screenshot pairs
  (login and Home, both themes, 1280 and 390 px; then again with `APP_NAME=Harbour Ops` and
  `LOGIN_PANEL_ART=none`, which shows the name on the card and the nav and no panel) differ by 0
  pixels. The document title stays `Rocketflare` under `APP_NAME` on both: it is the built
  `index.html`'s, outside this slice.
- **Plugins, unmodified**, on the merged branch (U2 in), installed from their tags into a scratch
  clone as `kit.yml` does (`plugin add … --apply --allow-dirty`, then `db:generate --name
  plugin-<id>` for the four with tables): `analytics@3.17.0`, `web-knowledge@3.17.0`,
  `guide@3.16.0`, and the commercial `sites@0.13.1` and `sso@0.11.0` from the local checkout.
  `plugin check` passes (6 plugins), typecheck passes, `ui` (126 files, 1,234 tests) and `config`
  (150 files passed, 1 skipped; 2,425 tests passed, 11 skipped) pass, `build:ui` passes. No plugin
  imports `LogoMark`'s old SVG, the dev accounts or the login panel. `kit:boundaries` there fails
  only on guide's `src/host/guide/content.generated.ts` (unclassified), as on the base (U1).
- **Not verified**: `kit:upgrade` end to end on a rebranded copy (the porting note's moves are
  by hand); the browser check and the renamed copy ran before the U2 merge and the label split
  (neither changes what renders; the unit and pin tests ran after both); a copy whose old
  `LogoMark.tsx` held a different mark (the note covers it, nothing ran it).

### U7. UI contracts, step 6 S5 (`kit/s7-u7-ui-contracts`)

Built as §1 and §7 say: `createKitUi` takes a required `contracts` (`UiContracts` =
`KitContractsSlice<'agents' | 'features' | 'realtime'>`), `ui/kit.ts` hands it `contracts` from
`@rocketflare/shared/contracts`, the assembly carries it as `kitUi.contracts`, and
`useContracts()` in `ui/lib/kit-ui.tsx` reads it. After the slice no kit-ui file imports a
composer, a re-export, the contracts object, a unit list or the plugins barrel. Where it differed:

- **The measured list: 20 kit-ui files, not 17 (or the design's 3 readers and 11 re-points).**
  Four read a composed VALUE: `WebSocketProvider.tsx` (`invalidationsFor`), `useAgents.ts` (seven
  agent schemas and the timeline), `useFeatureFlags.ts` (two flag schemas) and
  **`components/agents/RunsTable.tsx` (`AGENT_KEYS`, the runs filter), which S3's census missed**.
  Fifteen named only types or generic schemas and were re-pointed to `kit/agents` (`RunAgentModal`,
  `RunStatusBadge`, `agentMetrics`, `forms/registry`, `timelineModel`, `useLiveRun`,
  `useRunStream`, `home-runs`), `kit/permissions` (`AbilityContext`, `IfCan`, `useNavGuard`,
  `useNavigationEntries`, `usePermissions`, with `FeatureName` from `kit/features`) and
  `kit/realtime` (`websocketClient`, whose `realtimeEventSchema` is generic, and
  `websocketStore`). The twentieth, `lib/query-keys.ts`, imported `DeclaredBy` from the plugins
  barrel: re-pointed to `kit/units` on this branch (one baseline line); U2, merged in, removed
  every app-side import from that file, so the merge took U2's side.
- **The readers.** The hooks call `useContracts()`; the `…QueryOptions` factories take the slice as
  their first argument (`agentsQueryOptions(contracts)`, `agentRunsQueryOptions(contracts,
  filters)`, `agentRunRowQueryOptions` / `agentRunQueryOptions(contracts, id)`,
  `featureFlagsQueryOptions(contracts)`), typed `KitContractsSlice<'agents'>` /
  `<'features'>`; no other file calls them. The exported constant `agentRunsResponseSchema` became
  `agentRunsResponseSchema(contracts)`, built once per agents object (a `WeakMap`).
- **`useContracts` throws** `KitUiMissingError` with no provider, like `useKitUi`, rather than
  falling back like `useBrand`. Who renders a reader: `WebSocketProvider` is mounted by `App.tsx`
  only (not by `renderWithProviders`), and the agent hooks, the flag hooks and `RunsTable` are
  reached only from kit pages. None is on `@/plugins/api/ui`, so a plugin test cannot render one
  with a plain `render()`; the plugins' ui tests (below, run on this code) pass with the throw. A
  fallback to the kit's own contracts would refuse every plugin's and domain's agent and flag with a
  validation message that says nothing about a missing provider.
- **`testKitUi()` carries the kit's own contracts** (`buildKitContracts([])`, cast: the compiler
  refuses contracts built from fewer units than are registered, which is what a kit with no app
  is); `contracts` overrides them.
- **Pages keep the composers.** 17 files under `ui/pages/` import `ai/agents`, `features` or
  `permissions` (the agent forms and outputs, the run pages, the flag admin pages, settings). They
  are the app's files (shell), parsing with the app's own composed schemas, which is correct for
  the app; step 6 S6 moves the composers to the shell beside them. `ui/kit.ts` is the eighteenth
  shell UI file importing the app side (the contracts object), by design.
- **The kit-only assertion.** `tests/kit-only/kit-boundaries.test.ts` now says: no kit-ui file
  imports a composer, a re-export, the contracts object, a unit list, the domain list, the plugin
  barrel or the example agents (and kit-ui does import `kit/contracts`); and no kit file but
  kit-contracts imports a composer, a re-export or the contracts object. Re-adding
  `@rocketflare/shared/realtime` to `WebSocketProvider` (a type import) fails both cases while
  `pnpm kit:boundaries` says ok (a composer is still kit-contracts).
- **Pins first** (`857a2419`, passing on the base): `tests/ui/ui-contracts.test.tsx`, over the
  app's assembly with a fixture plugin appended to the shared barrel (an agent, a flag and an
  `access.changed` root, which no shipped unit declares): a core event's roots; `access.changed`
  with a unit's root; `entity.changed` for a plugin's and a domain's root; an unknown event type
  dropped (nothing invalidated, no toast); the agents list with a core, a plugin's, a domain's and
  the fixture's agent; an undeclared agent → the query errors with `Response validation failed for
  /api/agents: items.1.key: Unknown agent` (api-client's message, not a thrown `ZodError`); a
  domain agent's run parses, an undeclared one's does not; the runs filter lists every agent in the
  app's order (examples, plugins, domains); flags and overrides likewise. After the change the pins
  read each unit's keys from the app's contracts at run time instead of naming the examples (the
  kit-only example-surfaces test lists every test that names an example agent), so a copy's own
  units count. Added with the change: `tests/ui/contracts-context.test.tsx` (each reader over
  `testKitUi({ contracts })` built from one fixture unit no app declares accepts that unit's agent,
  flag and root, which a reader importing a composer would refuse, and refuses them over
  `testKitUi()`'s kit-only contracts; plus the type tests) and three cases in `kit-ui.test.tsx`.
- **Mutations**, each against the whole `ui` suite, on the final pins, reverted; all 11 caught:

  | Mutation | Tests that fail |
  |---|---|
  | M1 `ui/kit.ts` hands core-only contracts | 52 (ui-contracts, agents-page, run-page, home-runs, run-agent-modal, its callers, the example form) |
  | M2 `WebSocketProvider` ignores the context (core-only realtime) | 2 (ui-contracts, contracts-context) |
  | M3 `useAgentList` parses with core-only agent contracts | 15 |
  | M4 `useAgentRun` parses with no schema | 30 (run-page, ui-contracts) |
  | M5 `RunsTable` lists no agent | 2 (ui-contracts, contracts-context) |
  | M6 `useFeatureFlags` parses with core-only flag contracts | 3 (ui-contracts, contracts-context) |
  | M7 `useFlagOverrides` parses with no schema | 1 (ui-contracts) |
  | M8 `useAgentList` imports the composer again | 1 (contracts-context); kit-only boundary 2; `kit:boundaries` ok |
  | M9 `useContracts` falls back to core-only with no provider | 1 (kit-ui) |
  | M10 `createKitUi` drops the contracts | 74 |
  | M11 `testKitUi` hands the app's contracts | 1 (kit-ui) |

- **Type proofs** (`contracts-context.test.tsx`, checked by `pnpm typecheck`): `useContracts()`
  returns exactly `KitContractsSlice<'agents' | 'features' | 'realtime'>`; each factory's first
  parameter is exactly `KitContractsSlice<'agents'>` / `<'features'>`; the agent key a list parses
  to and `AGENT_KEYS[number]` equal `AgentKey`, a flag's key `FeatureName`, `invalidationsFor`'s
  event type `RealtimeEventType`, and none of the three is wide enough to take `string`; the kit's
  own contracts passed to a factory are refused (`@ts-expect-error`). Widening `UiContracts` by
  `'jobs'` fails two assertions; widening a factory's slice fails eight.
- **Baselines.** Boundary edges 18 → 17 on the branch (the `query-keys.ts → plugins/index.ts`
  line), 16 after merging S7's; bindings 0, contexts 1; `kit:thin-pages` 0 of 78. The composers'
  five `units.ts` lines stay (S6).
- **Bundle: 92 → 82 chunk names against the merged base (U2 in); the stylesheet byte-identical;
  nothing becomes eager.** Not the "same 92 names" acceptance: on the branch no eager module
  imports the `ai/agents` composer, so it moves to a lazy chunk (`schemaFields-*` → `agents-*`, the
  chunk the run page and the agent forms share), and Rolldown then folds 10 of U2's 14 preloaded
  common chunks (`units`, `AbilityContext`, `useInvitations`, `activity`, `knowledge-facts`, five
  icons) back into main. Bisected: restoring only `useAgents.ts`'s composer import gives 92
  again; `ui/kit.ts`'s import of the contracts object does not matter (83 without it). Measured
  over source maps, the start-up set (what `index.html` loads) gains no module and loses two
  (`ai/agents.ts`, `realtime.ts`, the latter and `features.ts` gone from the bundle entirely).
  Main 321,269 → 368,242 bytes; start-up 23 → 13 files, 881,407 → 879,337 bytes (239,140 →
  235,703 gzip); all JS 1,261,203 → 1,258,482. Forcing 92 would mean an eager composer import, the
  thing this slice removes; U8 owns the chunk shape. Nothing server-only in main (`drizzle`,
  `postgres`, `hono` 0 before and after; the job-envelope contract moved from the preloaded
  `units` chunk into main).
- **Real look** (the final code, U2 and S7 merged; run before the U2 merge too, same result; built bundle served by
  `node apps/web/scripts/wrangler-dev.mjs --port 38777`, `DEV_WORKERS_AI=off`, its own
  `pgvector/pgvector:pg17` on 55777, `db:migrate`, `pnpm seed --demo`; headless Chrome over raw
  CDP). As owner and as member: the agents list links all six agents (three examples,
  `example-feature.note-stats`, `example-sales.qualify-lead`, `example-sales.lead-follow-up`; the
  HR domain declares none), the runs filter offers the same six, the side nav shows the flagged
  domain items (Leave, Leads); starting `example-sales.qualify-lead` on a seeded lead (202, no AI
  provider) put the run in the open list and showed it Succeeded with no reload (same document),
  the socket carrying `entity.changed agent-run` and `example-sales:leads` nudges. As the global
  admin, `/admin/feature-flags` lists `knowledge-facts`, `knowledge-context`, `mcp`,
  `example-feature`, `example-hr`, `example-sales`. No console error or exception (the one log line
  is the signed-out `/auth/session` 401 before dev login), no `ZodError` or response-validation
  message, no `ERROR` in the wrangler log.
- **Plugins unmodified, on the final code** (`81fc156e`, U2, S7 and S9a merged; the same on `26ecfd74` before S9a): a scratch clone of the
  branch, installed as `kit.yml`'s plugins job does (`pnpm plugin add <repo>@<id>-v<ver> --subdir
  plugins/<id> --apply --allow-dirty`, then `db:generate --name plugin-<id>-<ver>` for each with
  tables): `Plugin analytics@3.17.0`, `Plugin web-knowledge@3.17.0`, `Plugin inbox@3.16.0`,
  `Plugin connectors@3.16.0`, `Plugin guide@3.16.0` (no tables), and from the local commercial
  checkout `Plugin sites@0.13.1` (its UI parses a composed agent-list schema through the composer
  path, which this slice leaves alone) and `Plugin sso@0.11.0`. `plugin check`: 8 plugins check
  out. Typecheck passes. Every plugin's ui tests (7 plugins with ui tests, 31 files, 363 tests)
  and config tests (39 files, 723 passed, 8 skipped, sites' own) pass, which confirms the throw:
  no plugin test renders a contracts reader. `pnpm web build:ui`: 244 chunks, discipline holds,
  exit 0.
- **Published plugins: nothing changes.** `@/plugins/api/ui` re-exports nothing that reads the
  contracts; `useContracts` is not published (step 11). `node scripts/plugin-api-doc.mjs`: up to
  date, 850 members, none added or removed.

### U8. kit-ui's entries, one copy, the start-up set (`kit/s7-u8-entries`)

Built as §5 says, with a start-up rule and bundle ceilings the design did not have. Where it
differed, and what was measured:

- **The entries, reviewed file by file.** On the merged base (U1 to U7) 119 kit-ui modules were
  imported from outside kit-ui, by 378 imports (§5 counted 114 before U1 to U7 moved files). 118
  are public: a page, the shell, the test kit, kit-sdk's published UI entries or the vendored
  plugin composes with each as a whole. `KIT_UI_ENTRIES` (`scripts/lib/kit-packages.mjs`) lists
  them in ten groups, one comment line each: assembly and nav; the frame `App.tsx` mounts;
  primitives; signing in; the organisation; form plumbing; agents; AI; knowledge (with
  `KIT_UI_STYLESHEET`, `styles/kit.css`). One was internal: the test kit's `tests/helpers/kit-ui.ts`
  imported `AppQueryKeys` / `MergedQueryKeys` from `lib/query-key-merge`; `lib/kit-ui.tsx` now
  re-exports both types and the helper imports them there. Kept public after a second look:
  `components/agents/timeline/toolResults` (the artifact view and the run output tab render a
  tool's answer with its `pretty`, `truncate` and `JsonDisclosure`, which is what the module is
  for), `timeline/timelineModel` (its selectors are documented for callers), `lib/nav-config`
  (`SideNav` re-exports it too). No domain and no vendored plugin imports kit-ui directly; kit-ui's
  own tests (`tests/ui/`, 23 more modules, outside the lint's scope) reach parts and move with the
  package.
- **The `internal` kind.** `analyse()` takes `options.entries` (default `PACKAGE_ENTRIES`, only
  kit-ui): an import from another group into a listed package, to a file that is not an entry
  (`isPackageEntry`: extension and a trailing `/index` stripped), is an `internal` crossing, type
  imports included. Its baseline, `scripts/kit-boundaries-internal-baseline.txt`, is empty;
  `--update` writes it, `--json` lists `internalLines`, `--report` prints them, the ok line counts
  them. Proven on a fixture map (`kit-boundaries-lib.test.ts`: allowed edges, a page, a package, a
  plugin and a type-only import flagged, the ratchet, an unlisted package unchecked), and on the
  kit by mutation: `pages/Activity.tsx` importing `components/shared/Modal` failed, `--update`
  wrote the line, and the fix reported it as removed. `kit-boundaries.test.ts` holds each entry to
  one kit-ui file and the published `@/plugins/api/{ui,ui-kit,ui-wiring}` to listed modules only
  (a mutation re-exporting the internal `Modal` from `ui-kit.ts` failed both it and the lint).
  `plugin check` refuses a plugin's deep `@/ui` import as before (it allows only the declared
  entries).
- **One copy.** `UI_SHARED_LIBRARIES` (`scripts/lib/source-roots.mjs`): react, react-dom,
  react-router, @tanstack/react-query, zustand, zod, and three more kit-ui imports the app also
  uses (@heroicons/react, @casl/ability, @ag-ui/core). Checked against kit-ui's bare imports:
  those plus `@rocketflare/shared` and its own `react-markdown`, `remark-gfm`, `date-fns`.
  `ui-single-copy.test.ts` resolves each, through the pnpm store's realpaths, from `apps/web` and
  from every `packages/*` that declares it (today `packages/shared`: zod, @casl/ability,
  @ag-ui/core), and refuses a UI package that takes one as a `dependency`. Its fixtures: a
  pnpm-like store with a folder per version, a linked peer that holds, a package with its own
  React 18.3.1 that fails by name, and a Vite `build()` (`write: false`) on that fixture: with
  `resolve.dedupe: ['react']` the bundle holds one copy, without it two, and the check reports the
  problem either way, so the bundle alone cannot be the proof. `check-ui-bundle` counts copies
  too, as the second net.
- **The start-up set.** Measured from the built `index.html` (`theme-init.js`, the entry, its
  modulepreloads, the stylesheet), gzip level 9 per file:

  | Tree | Chunks | Files at start | JS at start (bytes / gzip) | Start incl. CSS, gzip |
  |---|---|---|---|---|
  | before step 7 (`5f8485bd`) | 77 | 7 JS + CSS | 638,358 / 193,953 | |
  | before U2 (`670aaa21`) | 77 | 7 JS + CSS | 644,354 / 196,341 | 233.8 kB |
  | U2 (`64206884`) | 91 | 21 JS + CSS | 646,986 / 201,447 | |
  | U7, this slice's base | 81 | 11 JS + CSS (13 with `theme-init`) | 645,503 / 198,114 | 235.7 kB |
  | U8, two groups (first cut) | 73 | 3 JS + CSS (5 with `theme-init`) | 643,614 / 191,549 | 229.0 kB |
  | U8 final, with the `plugins` group, S6 merged | 74 | 4 JS + CSS (6 with `theme-init`) | 192.3 kB of the kit's JS gzip | 230.5 kB |

  The 303 modules loaded at start are the same with and without the rule. Against before U2 the
  set differs only by files moved or renamed (the brand files, `dev-account-label`,
  `query-key-merge` and `contracts.ts` in; `LoginArt`, `login-panel`, `ai/agents`,
  `agent-timeline` and realtime out). Page code at start: Home, Login, NotFound and Home's eager
  sections (`HomeActivity`, `HomeSpend`, `HomeTeam`, `home-sections`, `home-links`,
  `settings/tabs`), all eager before step 7 too: nothing a signed-out visitor did not already
  load. So the slice adds a rule rather than moving code.
- **The rule.** `vite.config.ts`, `build.rolldownOptions.output.codeSplitting.groups`: `vendor`
  (JavaScript under `node_modules`, `tags: ['$initial']`, priority 3), `plugins` (JavaScript under
  `src/plugins/<id>/` but not `api/`, or `packages/plugin-*/`, `$initial`, priority 2) and
  `index` (the rest of `$initial`, priority 1). `$initial` is what the entry imports statically,
  so no lazy page's code can join any. The order matters: rolldown pulls a captured module's
  dependencies into its group (`includeDependenciesRecursively`), so with `plugins` above `vendor`
  the first cut put React and zod in the plugins' chunk; below it, `plugins` takes only the kit
  modules the plugins import that `vendor` did not (in the kit, `pagination.ts` and Vite's preload
  helper), and no chunk imports the entry back. Tried and rejected: one group for all JavaScript and CSS (the CSS split into a
  vendor stylesheet; §3 wants one file); a single `start` group (one JS file, the same 191.5 kB
  gzip, but a kit or app change re-downloads the libraries). Rolldown adds a `rolldown-runtime`
  chunk no group can capture, hence three JS files. Total JavaScript 1,254,401 bytes against
  1,258,043.
- **The ceilings** (new `scripts/lib/ui-build-report.mjs`, a build plugin writing
  `dist/ui-build.json` beside `dist/ui`, not served, with every chunk's modules and every
  module's static and lazy imports): `uiBuildReport({ startUp: { files: 5, jsGzipBytes: 196_000
  }, views: { home: { modules: ['src/ui/pages/home-sections.ts'], jsGzipBytes: 24_000 } } })`.
  `check-ui-bundle` measures the start-up set and each view (the view modules' dynamic imports and
  their closure beyond the start-up set) and fails above a ceiling; it refuses a missing or stale
  report. Measured on the final kit: start 5 files counted (6 loaded), 192.3 kB of the kit's
  JavaScript gzip (+0.7 kB the vendored plugin's), 37.5 kB of CSS; Home beyond start 12 files,
  22.5 kB. With the seven plugins installed: 193.4 kB (+12.0 kB theirs), 40.8 kB of CSS; Home 14
  files, 22.8 kB. Mutations on the kit: no rule at all, "loads 12 files, above its ceiling of 5"
  and "198202 gzip bytes of JavaScript, above its ceiling of 196000"; earlier, an eager
  `SettingsLayout` failed the gzip ceiling (263,034 bytes against the first cut's 232,000).
- **Made about the kit, not its plugins.** A module under `src/plugins/<id>/` (not `api/`) or
  `packages/plugin-*/`, and a library only such modules import (a fixpoint over importers), is
  the plugin's: its share of a chunk is taken out of the gzip bytes in proportion to rendered
  size, the chunk carrying a plugin's source (`plugins`) is not counted as a file, and a plugin's
  lazy facade is never part of a view. The first cut failed both ceilings with the plugins
  installed, and two measures were changed rather than raised: **the gzip ceiling counts
  JavaScript only**, since the stylesheet is generated from every class any page uses (the
  plugins add 3.3 kB of CSS gzip, and no module owns a share of it); and **Home's ceiling is on
  bytes, not files**, since which lazy chunks the bundler cuts depends on every other lazy page
  sharing a module (the plugins' pages split `ArrowUpIcon` and the agent field set into chunks of
  their own: 14 files, the same 22.8 kB). The split into four start-up files costs the kit 0.4 kB
  of gzip against the first cut.
- **The sites regression, found by step 6 S6's plugin run.** With the commercial sites plugin
  installed and the UI built, its test "the admin entry chunk carries no Puck, Tiptap or blocks"
  failed on the integration branch: the entry chunk held `sites.unknown`. Traced through the
  report's import graph: the string is `SITES_UNKNOWN_TYPE` in the plugin's CONTRACTS
  (`packages/shared/src/plugins/sites/document.ts`), reached statically `main.tsx` → `App.tsx` →
  `ui/kit.ts` → `units/ui.ts` → `plugins/ui.ts` → the plugin's `ui/index.ts` → its contracts
  barrel; no Puck, Tiptap or ProseMirror was at start. Bisected on scratch trees with only sites
  installed: U1 merged (`4f9f6ef5`), U2 merged (`64206884`) and U3 merged (`0d0cf310`) pass, the
  string in a preloaded shared chunk (`LogoMark-*` at U1, `units-*` at U3); U7 merged fails, the
  chunk folded into the entry; U8's first cut failed too. So nothing lazy had moved to start; a
  plugin's eager code had moved into the app's entry file, which the plugin's own test reads as
  its proxy. The `plugins` group is the fix (the published plugin passes unmodified), and two
  checks in `check-ui-bundle` catch it without the plugin, on fixtures in
  `ui-bundle-check.test.ts` and by mutation on the kit: **a plugin's module in the entry chunk**
  (the vendored example is enough: the group removed, "the entry chunk carries 4 module(s) of
  installed plugins"), and **a start-up module only a lazy import reaches** (a group forcing
  `HomeRuns` into the entry: "the start-up set carries 15 module(s) only a lazy import reaches").
- **Route chunks.** The 34 lazy route chunk names are the same before and after (AccessRequests …
  UserList, with ExampleFeaturePage, LeadsPage, LeavePage, HomeComposer, HomeDocuments,
  HomeRuns). Ten shared chunks folded into the entry or `vendor` (LoadingIndicator,
  LockClosedIcon, LogoMark, domain-grants, format, groups, shared, tenants, useAuth,
  useMutation); `vendor`, `plugins` and `rolldown-runtime` are new. The stylesheet is byte-identical
  (`index-tfsoF9AL.css`, `cmp`).
- **In a browser** (headless Chrome over CDP, `wrangler dev` serving each built bundle on its own
  port against one seeded pgvector database, `DEV_WORKERS_AI=off`, cache disabled): cold `/login`
  signed out, base 20 requests and 290,200 bytes (14 asset files), U8 12 requests and 281,582
  bytes (6 asset files, of them one font); cold Home as owner, base 37 requests and 360,743 bytes,
  U8 29 and 351,989. Every top-level nav item (Home, Chat, Agents, Knowledge, Search, the example
  feature, leave, leads, Settings, Activity), two settings tabs and All runs, on both: the same
  page chunks load, 32 each, none failed, no console error after sign-in (the one before it is the
  signed-out `/auth/session` 401, on both).
- **Plugins unmodified, on the final code** (the merge of `kit/1.0-phase-a` with S6 and S9b,
  `4c70289d`): a scratch tree (`git archive`, `git init`, `pnpm install --frozen-lockfile`),
  installed as `kit.yml`'s plugins job does (`pnpm plugin add <repo>@<id>-v<ver> --subdir
  plugins/<id> --apply --allow-dirty`, then `db:generate --name plugin-<id>-<ver>` for each with
  tables, migrations 0048 to 0053): `Plugin analytics@3.17.0`, `Plugin web-knowledge@3.17.0`,
  `Plugin inbox@3.16.0`, `Plugin connectors@3.16.0`, `Plugin guide@3.16.0` (no tables), and from
  the local commercial checkout `Plugin sites@0.13.1` and `Plugin sso@0.11.0`. `plugin check`: 8
  plugins check out. `kit:boundaries` ok (1744 files, 3 known, 0 internal). Typecheck passes.
  `pnpm web build:ui` FIRST: 221 chunks, discipline holds, start-up 5 files and 193.4 kB under the
  ceilings, no `sites.unknown` in the entry; the sites plugin's site bundle is unchanged
  (`site.css` 97,200 bytes, `sites-form.js` 7,683, as on U3). Then every plugin's ui tests (31
  files, 363 tests) and config tests (39 files, 731 tests, none skipped: `sites-bundles.test.ts`
  ran against the build) pass. A deep import of a kit-ui part from a plugin's UI entry
  (`@/ui/components/shared/Modal` in guide's `ui/index.ts`, scratch only) is refused by the
  host's `tests/config/plugins.test.ts` ("reaches the host only through a declared entry"), not
  by `plugin check`, which reads the `uses` list recorded in the plugin's manifest when it was
  published.
