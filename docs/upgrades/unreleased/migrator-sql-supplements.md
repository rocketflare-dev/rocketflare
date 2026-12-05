---
breaking: false
migrations: []
areas: [database, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`db:migrate` now applies the SQL supplements the app's schema barrel exports after the migrations, on every run, in one transaction.

- A unit declares them with `sqlSupplements(unitId, [{ name, sql }])` from `@rocketflare/kit-core/db/supplements` and exports them from its schema slice; kit-agents' `ai_usage.agent_run_id` foreign key is the one today.
- A failing supplement fails the run, naming its unit and name, and none is applied. A database that lost that foreign key gets it back on its next migrate.
- `runMigrations` finds the barrel at `src/db/schema/index.ts` beside the migrations folder; `schema: false` skips the supplements.

## How to apply

Nothing to do: a 1.0 app takes this with the packages. A copy on 0.x replants.

## Conflicts to expect

None.

## Verify

- `pnpm db:migrate` prints `SQL supplements applied (1)`.
- `pnpm test api packages/kit-core/tests/api/schema-supplements.test.ts` passes.
