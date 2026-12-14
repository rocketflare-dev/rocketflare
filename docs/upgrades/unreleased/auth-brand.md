---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./kit-ui#KitBrand
    change: compatible
---

## What changed

An app can draw the brand in the kit sign-in frame's header without editing kit-ui: `brand.AuthBrand` renders in place of the kit's mark and name, as `brand.NavBrand` does for the side nav.

- `KitBrand.AuthBrand?: ComponentType<{ name: string; size: 'split' | 'card' }>` in `@rocketflare/kit-ui/kit-ui`; `KitAuthFrame`'s header draws it, handed the app's name and `split` (the sign-in page) or `card` (the other public pages). The tagline beside it and the theme switch stay the kit's.

## How to apply

- Nothing to do.
- An app that restyled the name by editing `packages/kit-ui/src/components/identity/AuthCard.tsx` (its letter-spacing, say): add a component to `apps/web/src/ui/brand/` that draws `LogoMark` (`@rocketflare/kit-ui/components/shared`) and the name in its own classes, hand it as `AuthBrand` in `ui/brand/index.ts`, then take the kit's `AuthCard.tsx` (`pnpm kit:upgrade --held <path> --resolved --reason "sign-in brand through brand.AuthBrand"` if it was held). `size` is `split` on the sign-in page (the kit sets the name `text-[15px]` there) and `card` elsewhere (`text-sm`).

## Conflicts to expect

`packages/kit-ui/src/components/identity/AuthCard.tsx` in an app that edited the header's name: keep the kit's file and move the change to `AuthBrand`.

## Verify

- `TEST_KIT_PACKAGES=kit-ui pnpm test ui packages/kit-ui/tests/ui/auth-brand.test.tsx` passes.
- `pnpm gate` passes.
