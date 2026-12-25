---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A field narrower than its form has its label above it again, on "Your account" and when promoting an entity.

## How to apply

- Add `flex` to the classes of the two field labels in `apps/web/src/ui/pages/Profile.tsx`, if the app has its own account page. <!-- applies: edited apps/web/src/ui/pages/Profile.tsx; done: apps/web/src/ui/pages/Profile.tsx label flex text-sm -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
