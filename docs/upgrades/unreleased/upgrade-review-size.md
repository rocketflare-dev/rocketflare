---
breaking: false
migrations: []
areas: [db, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An upgrade's report says how large its diff is and how much of it needs review, and gives the command that commits an app's older Drizzle snapshots by themselves.

- The report's "Size of the diff" counts Drizzle snapshots, the kit's packages and everything else apart. `report.json` has the same numbers as `reviewSize`
- When more than one older snapshot goes, `pnpm kit:upgrade --apply` and `pnpm db:generate` print a command that commits all but the last of them. The last goes with the migration, where git shows the new snapshot as its rename

## How to apply

- Commit an app's older `apps/web/migrations/meta/NNNN_snapshot.json` files by themselves, with the command the upgrade prints, before any `git add`. This replaces the 1.27.1 note's advice to commit them with the migration. For a small upgrade pull request, merge that commit first, in one of its own. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `.upgrade/<version>/report.md` has a "Size of the diff" section after `--apply`
