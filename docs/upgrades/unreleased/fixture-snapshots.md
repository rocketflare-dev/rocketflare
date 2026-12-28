---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The test kit's fixture no longer ships drizzle's schema snapshots: an upgrade deletes 39 files and about 458,000 lines from `packages/kit-testkit/migrations/meta/`. Nothing behaves differently.

- `packages/kit-testkit/migrations/` keeps its SQL and `meta/_journal.json`, which `pnpm test --kit` migrates from
- The app's own `apps/web/migrations/` is not touched: its snapshots are its history, and `pnpm db:generate` reads them

## How to apply

None.

## Conflicts to expect

None.

## Verify

- `packages/kit-testkit/migrations/meta/` holds `_journal.json` alone
