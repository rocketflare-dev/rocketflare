---
breaking: false
migrations: []
areas: [db, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`apps/web/migrations/meta/` now keeps only the newest drizzle snapshot, so a migration shows in a pull request as the lines its schema change made, not a copy of the whole schema.

- `pnpm db:generate`, `kit:upgrade` and `pnpm examples remove --apply` delete the older `NNNN_snapshot.json` files when they write a migration. drizzle-kit reads only the newest, and `pnpm db:migrate` reads none: no database is touched
- The first migration written after the change, often this upgrade's own, deletes all of an app's older snapshots at once. The upgrade's report says how many
- `pnpm db:generate` refuses to run when migrations have no snapshot left, where drizzle-kit would write every table again, and prints the command that puts the folder back
- `pnpm db:generate --check` looks for an index lost with a dropped column in the newest migration only: the check needs that migration's snapshot

## How to apply

- Commit the deleted `apps/web/migrations/meta/NNNN_snapshot.json` files together with the migration whose generation deleted them. Do not restore them: git history keeps them. <!-- applies: info -->
- To generate a migration again before any database has run it, first put the folder back with `git restore --staged --worktree apps/web/migrations && git clean -f apps/web/migrations`, which drops every uncommitted migration. Deleting the new migration's files by hand, as was safe before, leaves no snapshot. <!-- applies: info -->
- On an open branch that adds a migration, merge the base branch, take the base branch's whole `apps/web/migrations/`, run `pnpm db:generate` again and carry over any SQL written by hand. Do not keep both branches' snapshots. <!-- applies: info -->
- Change a script or test of the app's own that reads an older `migrations/meta/NNNN_snapshot.json` to keep its own copy of that file. <!-- applies: grep **/*s _snapshot\.json(?! linguist) -->
- Have a script of the app's own that runs `drizzle-kit generate` run `pnpm db:generate` instead: drizzle-kit alone leaves the older snapshot in place. <!-- applies: grep ** drizzle-kit['", ]+generate -->

## Conflicts to expect

None.

## Verify

- After the next migration is written, `apps/web/migrations/meta/` holds `_journal.json` and one snapshot
- `pnpm db:generate --check` applies every migration to an empty database
