---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm kit:upgrade` never writes `apps/web/src/kit.ts`, the app's assembly, even while the app has not changed it: a kit change to it is a diff in the report.

- `APP_OWNED_PATHS` (`packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs`) lists `apps/web/src/kit.ts` beside the unit lists; before, an untouched one was replaced, against what `docs/CONCEPTS.md` §13.7 and `/rf-upgrade` said.

## How to apply

- Nothing to do: the upgrader that ships with the release carries the change. A kit change to `src/kit.ts` now arrives under "the app's own" with its diff; port the lines you want by hand.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/upgrade-paths.test.ts` passes.
