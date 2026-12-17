---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Fixes from upgrading apps to 1.9.0: kit-core's package tests migrate only the fixture app's database.

- kit-core's `schema-supplements` package test and the driver checks' database host migrate with the run's own migrations folder and schema (`runTestMigrations`, `@rocketflare/kit-testkit/fixtures/db`), so `pnpm test --kit kit-core` in an app whose migrations are dated after the fixture's no longer applies the app's migrations to the fixture's database.

## How to apply

- Nothing to do: `pnpm test --kit kit-core` migrates the fixture app's database with the fixture's own migrations. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-core api packages/kit-core/tests/api/schema-supplements.test.ts` passes.
- `pnpm gate` passes.
