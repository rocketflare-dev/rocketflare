---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./kit-ui#KitUiInput
    change: compatible
  - row: kit-ui/./kit-ui#KitUi
    change: compatible
---

## What changed

An app may turn the side nav off: `createKitUi({ shell: { sideNav: false } })` renders the shell with no side nav at any width, no drawer and no menu button, for an app that draws its own nav in the top bar.

- `KitShell` (`sideNav?`), `KIT_SHELL` (the kit's default, the side nav and its drawer) and `useShell()` in `@rocketflare/kit-ui/kit-ui`; `kitUi.shell` holds the shell with every field filled.
- `Layout` reads `useShell()`: with `sideNav: false` it renders the top bar over `<main>`, the brand in the top bar at every width, and `sidebarFooter` (the scaffold's organisation name and role) in the top bar before `headerEnd` from `md` up, its rail text tokens pointed at the bar's (`.app-header-footer` in `kit.css`). With the default nothing changes.

## How to apply

- Nothing to do: the default is the kit's shell.
- An app that replaced the side nav with a top nav by editing `Layout.tsx`, or by editing kit tests that pin the drawer: hand `shell: { sideNav: false }` to `createKitUi` in `apps/web/src/ui/kit.ts`, put its nav in `Layout`'s `headerCenter` (`App.tsx`), and take the kit's `Layout.tsx` (`pnpm kit:upgrade --held <path> --resolved --reason "side nav off through createKitUi({ shell })"` if it was held).

## Conflicts to expect

`packages/kit-ui/src/components/shell/Layout.tsx` in an app that edited it to drop the drawer: keep the kit's file and set `shell: { sideNav: false }`. An app that moved the organisation footer into its top bar by hand: drop that and keep passing it as `sidebarFooter`.

## Verify

- `TEST_KIT_PACKAGES=kit-ui pnpm test ui packages/kit-ui/tests/ui/layout.test.tsx` passes.
- `pnpm gate` passes.
