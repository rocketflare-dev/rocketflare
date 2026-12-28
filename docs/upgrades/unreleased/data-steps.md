---
breaking: false
migrations: []
areas: [db, cli]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm kit:upgrade` and `pnpm db:generate` add 1.25.0's `UPDATE` statements to the migration they generate, so an app upgrading from before 1.25.0 no longer copies them by hand.

- Without them every stored document was dated the day of the upgrade, and nothing failed
- They go only into a migration just generated, when it adds the column or index they belong to. An app already on 1.25.0 has those, so nothing is added, no migration on disk is edited and no row changes
- The upgrade's report lists the porting steps they do as done, and names the statements under "Database"

## How to apply

None.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes
