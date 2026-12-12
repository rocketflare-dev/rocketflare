---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./kit-ui#KitBrand
    change: compatible
---

## What changed

An app can now replace the side nav's brand row with its own component, `brand.NavBrand`, which is told whether the rail is collapsed and handed the app's name.

- `KitBrand` gains an optional `NavBrand: ComponentType<{ collapsed: boolean; name: string }>`. `SideNav` renders it inside the brand row's link in place of `LogoMark` and the name; unset, the row is the kit's (`docs/CONCEPTS.md` §7).
- The link keeps the app's name as its `aria-label`, so a `NavBrand` may render no text.

## How to apply

- If the app added `NavBrand` to `KitBrand` in kit-ui's `kit-ui.tsx` and to the brand row in `components/shell/SideNav.tsx`, take the kit's files at the upgrade: they merge to the kit's, and the app's edits to the package go away. The app's `NavBrand` in `apps/web/src/ui/brand/index.ts` stays as it is.
- Nothing to do for any other app: the change is in `packages/kit-ui`. To draw the row yourself, set `NavBrand` on the brand in `apps/web/src/ui/brand/index.ts`.

## Conflicts to expect

None, for an app that made the same edit: the kit's code is the same text.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/sidenav-brand.test.tsx` passes.
- `pnpm gate` passes.
