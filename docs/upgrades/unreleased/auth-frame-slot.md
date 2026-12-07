---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./components/identity/AuthCard#AuthCard
    change: compatible
  - row: kit-ui/./kit-ui#KitBrand
    change: compatible
---

## What changed

The app replaces the frame of every page outside the shell with one brand slot, `brand.AuthFrame`, and can show its tagline in the kit frame's header, without editing the nine public pages.

- `KitBrand.AuthFrame?: ComponentType<AuthCardProps>`: `AuthCard` draws it, handed the page's content, `width`, `footer` and `split` (the sign-in page); without it, the kit's frame as before.
- `KitAuthFrame` (`@rocketflare/kit-ui/components/identity/AuthCard`, new): the kit's frame, which a replacement may draw inside its own.
- `AuthCardProps` is exported from the same module.
- `KitBrand.authHeaderTagline?: boolean`: the kit frame's header shows the tagline (`APP_TAGLINE`, else the brand's) beside the name; default off.

## How to apply

- Take the kit packages (`packages/kit-ui`).
- An app that edited the public pages (`Login.tsx`, `MagicLinkSent.tsx`, `MagicLinkConfirm.tsx`, `InviteAccept.tsx`, `CliConfirm.tsx`, `OAuthConsent.tsx`, `SelectTenant.tsx`, `Pending.tsx`, `NoAccess.tsx`) only to swap `AuthCard` for a frame of its own: put that component on `brand` in `apps/web/src/ui/brand/index.ts` as `AuthFrame` (typed `ComponentType<AuthCardProps>`), and take the kit's pages back.
- An app that edited kit-ui's `AuthCard` to add the tagline to the header: put the kit's file back and set `authHeaderTagline: true` on `brand`.

## Conflicts to expect

None.

## Verify

- `pnpm test ui apps/web/tests/ui/auth-frame.test.tsx` passes.
- `pnpm design:lint` and `pnpm gate` pass.
