---
breaking: false
migrations: []
areas: [api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Fixes from upgrading apps to 1.9.0: a `package.json` whose lines do not merge is merged by key, the report says what put a step in place, a domain's test can mark the tab stale, and kit-core's package tests migrate only the fixture app's database.

- kit-core's `schema-supplements` package test and the driver checks' database host migrate with the run's own migrations folder and schema (`runTestMigrations`, `@rocketflare/kit-testkit/fixtures/db`), so `pnpm test --kit kit-core` in an app whose migrations are dated after the fixture's no longer applies the app's migrations to the fixture's database.
- `kit:upgrade` merges a scaffold `package.json` whose lines do not merge (an app that keeps its `scripts` sorted, or in its own order) by key: each key the kit changed and the app did not takes the release's value, each the app changed is kept, in the app's order and layout, so one changed kit script no longer turns the whole file into a `scaffold-suggestion`.
- A key both sides changed keeps the app's value and is a `scaffold-suggestion` for that key alone (`keys` on the item, each key's two values in `suggestions/<path>.conflict`); the rest of the merge is written (`scaffold.merged`, `byKey: true`).
- A porting step its done test settles says what put the change in place: "in place after the merge" only for a merged file, "done by the upgrade" where the upgrade replaced, added or edited it, "already in the app's file" where it wrote none (`how` on the step in `report.json`).
- The report's `.rocketflare.json` section names what changed in `surfaces` (`surfaces.example-feature: source.version 1.8.0 → 1.9.0`, `manifestKeys.surfaces`) instead of "`surfaces`: the release's value".
- The test kit marks the tab stale for a test of a shell that mounts `UpdateBanner` or reads `useAppStale`: `markAppStale(serverBuild?)` and `resetAppVersion()` (`@testkit/integration`, `@rocketflare/kit-testkit/fixtures/ui`), since the units kit check refuses kit-ui's store from a domain; `resetKitUiState` resets the tab's build state too.

## How to apply

- Nothing to do: `pnpm test --kit kit-core` migrates the fixture app's database with the fixture's own migrations. <!-- applies: info -->
- A scaffold `package.json` the app reordered now takes the kit's script changes by key; read it in `git diff` after the upgrade, and carry over by hand only the keys a `scaffold-suggestion` names. <!-- applies: info -->
- In a domain's or plugin's test of its own shell, mark the tab stale with `markAppStale()` from `@testkit/integration` (and `resetAppVersion()` after) in place of any copy of kit-ui's store. <!-- applies: grep apps/web/** noteServerBuild|resetAppVersionForTests -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-core api packages/kit-core/tests/api/schema-supplements.test.ts` passes.
- `pnpm gate` passes.
