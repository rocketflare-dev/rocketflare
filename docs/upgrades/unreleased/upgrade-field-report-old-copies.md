---
breaking: false
migrations: []
areas: [db, scripts]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm db:generate` now catches an index a DROP COLUMN silently loses, and `kit:upgrade` no longer turns a generated file or a skipped example-plugin file into a reject.

- `db:generate` (and `--check`) flags a migration that drops a column carrying an index (a changed generated column is DROP + ADD) without re-creating that index, and prints the `CREATE INDEX` to add.
- `kit:upgrade` hands `docs/plugin-api.md` and `apps/web/worker-configuration.d.ts` to their generators when the kit's patch does not fit the copy's own version, instead of writing a `.rej`.
- `kit:upgrade` adds an `example-feature` file the copy never had even when the hop changes it again; it was reported as "you deleted this file".

## How to apply

- Take the kit's `apps/web/scripts/lib/migration-check.ts`, `apps/web/scripts/db-generate.ts` and `apps/web/tests/config/migration-check.test.ts`.
- With the dev database up, run `pnpm db:generate --check`. If it names a missing index, add the `CREATE INDEX` it prints in a new migration.
- `scripts/upgrade.mjs` arrives with this upgrade, so the other two fixes apply from the next upgrade on.

## Conflicts to expect

None.

## Verify

- `pnpm test config apps/web/tests/config/migration-check.test.ts` passes.
- `pnpm db:generate --check` prints `✔ scratch check: all N migrations apply to an empty database`.
- `pnpm gate` passes.
