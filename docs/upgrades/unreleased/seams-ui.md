---
breaking: false
migrations: []
areas: [ui, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
order: 2
exports:
  - row: kit-ui/./kit-ui#KitUiInput
    change: compatible
  - row: kit-ui/./kit-ui#KitUi
    change: compatible
  - row: kit-ui/./components/shell/ThemeToggle#default
    change: compatible
  - row: kit-ui/./kit-ui#KitBrand
    change: compatible
  - row: kit-ui/./components/identity/dev-accounts#devAccounts
    change: compatible
  - row: kit-ui/./navigation/nav-config#NavLinkItem
    change: compatible
  - row: kit-ui/./navigation/nav-config#NavNestedItem
    change: compatible
  - row: kit-ui/./navigation/nav-config#NavDrillItem
    change: compatible
  - row: kit-ui/./navigation/nav-config#NavTarget
    change: compatible
  - row: kit-ui/./components/plugins/plugin-slots#ChatCardProps
    change: compatible
  - row: kit-ui/./components/chat/UnitChatCards#UnitChatCardsProps
    change: compatible
  - row: kit-ui/./components/chat/ChatBubble#ChatBubbleProps
    change: compatible
---

## What changed

New UI seams replace edits to kit-ui: the app's own theme list, its brand on the sign-in pages, extra development accounts, a shell without the side nav, worded nav counts, chat cards that know their place, and typed agent forms.

- **Themes**: `apps/web/src/ui/themes.ts` is the app's list, handed to `createKitUi({ themes })` (`KitTheme`, `KIT_THEMES`, `useThemes()`); rename the kit's two, add a third or ship one. `uiBuildReport`, which every `vite.config.ts` already calls, writes the list onto `index.html`'s `<html>`, so the no-flash script names no theme. `ThemeToggle` steps through the list; `THEMES`, `Theme` and `getInitialTheme` are deprecated. The theme kit checks check every listed theme by name.
- **Sign-in brand**: `brand.AuthBrand` draws the brand in the sign-in frame's header, as `brand.NavBrand` does in the side nav.
- **Development accounts**: `devAccountsExtra` in `src/brand.ts` seeds an account per role the app adds and offers it as a quick login (`brandDevAccounts(brand)`).
- **No side nav**: `createKitUi({ shell: { sideNav: false } })` renders the top bar alone, for an app that draws its nav there (`KitShell`, `useShell()`).
- **Nav counts**: `badgeLabel: 'open'` on a nav item shows and speaks "5 open".
- **Chat cards**: `ChatCardProps` carries `conversationId?` and `current?`, so a card that acts can go read-only once the person has written again; the scaffold's `ChatPage.tsx` hands them in.
- **Agent forms**: `AgentForm` and `AgentFormProps` come from `@rocketflare/kit-sdk/ui-wiring`.

## How to apply

- Nothing to do unless the app made one of these changes by editing a kit file: every new option defaults to the kit's behaviour, the kit's shell included. <!-- applies: info -->
- Take the new scaffold files as `kit:upgrade` writes them: `apps/web/src/ui/themes.ts`, `ui/kit.ts` (`themes` handed to `createKitUi`), `ui/index.html`, `public/assets/theme-init.js`, and the theme kit checks. Where the app edited one of them, carry the kit's diff by hand. `vite.config.ts` needs no change: `uiBuildReport`, already in it, writes the list. <!-- applies: edited apps/web/src/ui/kit.ts -->
- An app that renamed its themes, or added one, by editing `THEMES` in `packages/kit-ui/src/components/shell/ThemeToggle.tsx`: write its list in `ui/themes.ts` (each theme's `name`, a `label` read after "Switch to", `dark: true` on the dark ones, `default: true` on the one a page starts on), then take the kit's `ThemeToggle.tsx` (where it conflicts, resolve it to the release's side, or take its `conflict-kept` item's `.new`: nothing is recorded). <!-- applies: edited packages/kit-ui/src/components/shell/ThemeToggle.tsx -->
- An app that edited `theme-init.js` or `index.html` to name its own themes: take the kit's files; the list now comes from `ui/themes.ts`. <!-- applies: edited apps/web/src/ui/public/assets/theme-init.js -->
- Code that imports `THEMES`, `Theme` or `getInitialTheme`: read `useThemes()` (or `KIT_THEMES`), `KitTheme` and `initialTheme` instead. <!-- applies: grep **/*.ts* import\s*(type\s*)?\{[^}]*\b(THEMES|Theme|getInitialTheme)\b[^}]*\}\s*from\s*['"][^'"]*ThemeToggle['"] -->
- Nothing to carry: an app on a 1.5-shaped `vite.config.ts` gets the list from `uiBuildReport`. An app that took the 1.6 `themeListPlugin` may delete it and its imports (`applyThemeList`, `./src/ui/themes`); kept, it writes the same list twice. <!-- applies: grep apps/web/vite.config.ts themeListPlugin -->
- A plugin of the app's that rewrites `<html>` in `transformIndexHtml`: keep the `data-theme*` attributes, or the build warns. <!-- applies: grep **/*.*s transformIndexHtml(?!: html => applyPageIdentity\() -->
- An app that restyled the name by editing `packages/kit-ui/src/components/identity/AuthCard.tsx` (its letter-spacing, say): add a component to `apps/web/src/ui/brand/` that draws `LogoMark` (`@rocketflare/kit-ui/components/shared`) and the name in its own classes, hand it as `AuthBrand` in `ui/brand/index.ts`, then take the kit's `AuthCard.tsx` (where it conflicts, resolve it to the release's side, or take its `conflict-kept` item's `.new`: nothing is recorded). `size` is `split` on the sign-in page (the kit sets the name `text-[15px]` there) and `card` elsewhere (`text-sm`). <!-- applies: edited packages/kit-ui/src/components/identity/AuthCard.tsx -->
- Take the kit's `apps/web/scripts/seed.ts` (it now hands the seed `brandDevAccounts(BRAND)`). Where the app edited it, change its `devAccounts:` line to `devAccounts: brandDevAccounts(BRAND)` and import `brandDevAccounts` from `@rocketflare/kit-ui/components/identity/dev-accounts`. <!-- applies: edited apps/web/scripts/seed.ts -->
- An app that added an account by editing `packages/kit-ui/src/components/identity/dev-accounts.ts`: the upgrade took the kit's file, and the app's version is in `released-edits/`. Move each account it added to `devAccountsExtra` in `BRAND` (`apps/web/src/brand.ts`), for example `devAccountsExtra: [{ email: 'reviewer@example.test', name: 'Rae Reviewer', role: 'reviewer' as const }]`. <!-- applies: edited packages/kit-ui/src/components/identity/dev-accounts.ts; resolve: take-kit -->
- An app that added an account by editing `packages/kit-ui/src/kit-ui.tsx`: move each account to `devAccountsExtra` in `BRAND` (`apps/web/src/brand.ts`), then take the kit's lines. <!-- applies: edited packages/kit-ui/src/kit-ui.tsx -->
- An app test that compares `kitUi.devAccounts` with `devAccounts(BRAND.devAccountDomain)` compares it with `brandDevAccounts(BRAND)`. <!-- applies: edited apps/web/tests/ui/dev-accounts.test.ts -->
- An app that replaced the side nav with a top nav by editing `Layout.tsx`, or by editing kit tests that pin the drawer: hand `shell: { sideNav: false }` to `createKitUi` in `apps/web/src/ui/kit.ts`, put its nav in `Layout`'s `headerCenter` (`App.tsx`), and take the kit's `Layout.tsx` (where it conflicts, resolve it to the release's side, or take its `conflict-kept` item's `.new`: nothing is recorded). <!-- applies: edited packages/kit-ui/src/components/shell/Layout.tsx -->
- An app that worded its counts by editing `packages/kit-ui/src/navigation/nav-config.ts` or `components/shell/SideNav.tsx`: set `badgeLabel` on its items in `apps/web/src/ui/nav.ts` (or its unit's nav) and take the kit's files (where one conflicts, resolve it to the release's side, or take its `conflict-kept` item's `.new`: nothing is recorded). <!-- applies: edited packages/kit-ui/src/components/shell/SideNav.tsx -->
- Take the kit's `ChatPage.tsx`; where the app edited it, add `cardContext={…}` to its two `ChatBubble`s as the kit's does (the persisted list maps with `(message, index, shown)`). <!-- applies: edited apps/web/src/ui/pages/chat/ChatPage.tsx -->
- An app that passed the context by editing `ChatBubble.tsx`, `UnitChatCards.tsx` or `plugin-slots.ts`: take the kit's files (where one conflicts, resolve it to the release's side, or take its `conflict-kept` item's `.new`: nothing is recorded); the prop names are `cardContext` and `context`, the type `ChatCardContext`. <!-- applies: edited packages/kit-ui/src/components/chat/ -->
- A card that acts: read `current` from its props and render read-only unless it is `true`. <!-- applies: grep **/src/**/*.ts* (^|[\s{,])chatCards\s*:(?!\s*\{\s*\[EXAMPLE_) -->
- A unit that typed its `agentForms` entry without `AgentForm` and `AgentFormProps`, or imported them from kit-ui (which the boundary check refuses): import them from `@rocketflare/kit-sdk/ui-wiring`, and keep the component itself in a lazy module. <!-- applies: grep **/src/**/*.ts* (^|[\s{,])agentForms\s*: -->

## Conflicts to expect

- `packages/kit-ui/src/components/shell/ThemeToggle.tsx`, where the app edited `THEMES` → the list moved out → keep the kit's file and move the names to `ui/themes.ts`.
- `packages/kit-ui/src/components/identity/AuthCard.tsx`, where the app edited the header's name → keep the kit's file and move the change to `AuthBrand`.
- `packages/kit-ui/src/components/identity/dev-accounts.ts` or `packages/kit-ui/src/kit-ui.tsx`, where the app added an account → keep the kit's files and move the account to `devAccountsExtra`.
- `packages/kit-ui/src/components/shell/Layout.tsx`, where the app dropped the drawer → keep the kit's file and set `shell: { sideNav: false }`; an organisation footer moved into the top bar by hand goes back to `sidebarFooter`.
- `packages/kit-ui/src/navigation/nav-config.ts`, `components/shell/SideNav.tsx`, `components/chat/ChatBubble.tsx`, `components/chat/UnitChatCards.tsx` or `components/plugins/plugin-slots.ts`, where the app added the same option → keep the kit's files.

## Verify

- `pnpm web build`, then `dist/ui/index.html`'s `<html>` carries `data-themes` with every name in `src/ui/themes.ts`, and the build prints no `⚠ [kit-check] theme-list` line.
- `pnpm seed` lists each `devAccountsExtra` account, and `/login` in development shows its quick-login button.
- `pnpm test --kit kit-ui ui` passes.
- `pnpm gate` passes.
