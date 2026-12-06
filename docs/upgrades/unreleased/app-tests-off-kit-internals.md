---
breaking: false
migrations: []
areas: [tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Three of the app's tests stop importing kit-internal modules, so a later release may change those modules without breaking the app's gate.

- `apps/web/tests/config/kit-manifest.test.ts` → `packages/kit-tools/tests/config/checkout-manifest.test.ts`: the checkout's `.rocketflare.json` against kit-tools' own rules, run in an app when asked (`TEST_KIT_PACKAGES=kit-tools`).
- `apps/web/tests/config/guidance-split.test.ts` keeps its two guidance checks; the third, the guard's guidance globs against `.rocketflare.json` `guidance`, is `packages/kit-tools/tests/config/guard-guidance-paths.test.ts`.
- `apps/web/tests/config/theme-names.test.ts` reads `THEMES` from `ThemeToggle.tsx`'s text instead of importing kit-ui's internal module.

## How to apply

- Delete `apps/web/tests/config/kit-manifest.test.ts` if the upgrade left it (it does when you changed it).
- Take the release's `guidance-split.test.ts` and `theme-names.test.ts`.

## Conflicts to expect

None.

## Verify

- `pnpm test config apps/web/tests/config/guidance-split.test.ts apps/web/tests/config/theme-names.test.ts` passes.
- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/checkout-manifest.test.ts` passes.
