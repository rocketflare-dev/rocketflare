---
breaking: false
migrations: []
areas: [db, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm db:generate` keeps only the newest drizzle snapshot in `apps/web/migrations/meta/`, so a migration shows in a pull request as the lines its schema change made, not a copy of the whole schema.

- The first migration an app generates after this upgrade also deletes its older `NNNN_snapshot.json` files. drizzle-kit reads only the newest, and `pnpm db:migrate` reads none
- `pnpm examples remove --apply` does the same when it writes a migration
- `pnpm db:generate --check` looks for an index lost with a dropped column in the newest migration only: the check needs that migration's snapshot

## How to apply

- Expect the next generated migration to delete the older snapshots, and commit the deletions with it. Git keeps the old files. <!-- applies: info -->
- Change a script or test of the app's own that reads an older `migrations/meta/NNNN_snapshot.json` to keep its own copy of that file. <!-- applies: grep ** _snapshot\.json -->

## Conflicts to expect

None.

## Verify

- After the next `pnpm db:generate` that writes a migration, `apps/web/migrations/meta/` holds `_journal.json` and one snapshot
