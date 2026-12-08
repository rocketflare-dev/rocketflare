---
breaking: false
migrations: []
areas: [ui, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

kit-ui's side nav markup test renders a fixture brand of its own, so it passes in an app whose brand is not Rocketflare.

- `packages/kit-ui/tests/ui/sidenav-markup.test.tsx` mounts `testKitUi({ brand })` instead of the app's assembly; `fixtures/sidenav-flat.html` holds the fixture brand's name and mark.

## How to apply

- Take the release: `pnpm kit:upgrade` replaces the test and its fixture, or merges them where the app edited kit-ui's tests.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-ui pnpm test ui packages/kit-ui/tests/ui/sidenav-markup.test.tsx` passes.
- `pnpm gate` passes.
