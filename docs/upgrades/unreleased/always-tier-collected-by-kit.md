---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm test` collects the kit checks (the always tier) itself: an app whose `vitest.config.ts` was edited before 1.6 (its `driver` project naming only `tests/driver/**`) runs the driver checks under both drivers instead of skipping them and failing the neon pass with "No test files found".

- Every web vitest run of `pnpm test` (and `pnpm gate`) is handed the test kit's config, `packages/kit-testkit/src/setup/app-vitest.config.ts`: it loads the app's `vitest.config.ts` and adds each kit check its projects leave out to the project of its kind (`collectAlwaysTier`, `@rocketflare/kit-testkit/setup/isolation`).
- What it adds is said on every run: `⚠ [kit-check] always-tier`, naming the project and the files. A project a check needs that the config lacks (`driver`, `api-fixtures`…) fails the run, naming it.
- A failed run of the `driver` project says what "No test files found" means there.

## How to apply

- Where the run prints `⚠ [kit-check] always-tier`, take the kit's include for the project it names: `testDirs(import.meta.dirname, '<kind>')` (`@rocketflare/kit-testkit/setup/isolation`), as the kit's `apps/web/vitest.config.ts` does. The checks run meanwhile.
- Run web tests through `pnpm test <suite>`; a bare `vitest --project driver` reads only the app's config.

## Conflicts to expect

None.

## Verify

- `pnpm test driver` runs `packages/kit-testkit/checks/driver/*` and prints no `⚠ [kit-check] always-tier` line.
- `pnpm gate` passes.
