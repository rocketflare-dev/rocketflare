---
breaking: false
migrations: []
areas: [ui, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./components/shell/Layout#LayoutProps
    change: compatible
---

## What changed

An app can draw its own navigation in place of the kit's side nav with `Layout`'s optional `navPanel`.

- `navPanel={({ open, close }) => …}` replaces `SideNav` in the drawer and beside the page. Without it nothing changes.

## How to apply

- Pass the app's own navigation as `navPanel` where it replaced `SideNav` by editing
  `packages/kit-ui/src/components/shell/Layout.tsx`, and take the kit's file.
  <!-- applies: edited packages/kit-ui/src/components/shell/Layout.tsx -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-ui ui packages/kit-ui/tests/ui/layout.test.tsx`
