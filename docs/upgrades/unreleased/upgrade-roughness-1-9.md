---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Fixes from upgrading apps to 1.9.0: a `package.json` whose lines do not merge is merged by key, and kit-core's package tests migrate only the fixture app's database.

- kit-core's `schema-supplements` package test and the driver checks' database host migrate with the run's own migrations folder and schema (`runTestMigrations`, `@rocketflare/kit-testkit/fixtures/db`), so `pnpm test --kit kit-core` in an app whose migrations are dated after the fixture's no longer applies the app's migrations to the fixture's database.
- `kit:upgrade` merges a scaffold `package.json` whose lines do not merge (an app that keeps its `scripts` sorted, or in its own order) by key: each key the kit changed and the app did not takes the release's value, each the app changed is kept, in the app's order and layout, so one changed kit script no longer turns the whole file into a `scaffold-suggestion`.
- A key both sides changed keeps the app's value and is a `scaffold-suggestion` for that key alone (`keys` on the item, each key's two values in `suggestions/<path>.conflict`); the rest of the merge is written (`scaffold.merged`, `byKey: true`).

## How to apply

- Nothing to do: `pnpm test --kit kit-core` migrates the fixture app's database with the fixture's own migrations. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-core api packages/kit-core/tests/api/schema-supplements.test.ts` passes.
- `pnpm gate` passes.
