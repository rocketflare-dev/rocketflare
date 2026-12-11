---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`replant parity compare` takes `--added-by <the replant migration>`, so a replant onto a release that adds tables (1.2's email outbox) can compare equal: before, every 1.2 replant's rehearsal failed on the new table.

- A table the named migration creates may be only after with no rows, with its policies and grants; they are printed as added, not as differences.
- Rows in such a table, anything only before, and anything else only after still fail.
- `finish` prints the option with the worktree's `<n>_replant.sql`; `docs/replant/database.md` says to rehearse on a server of its own.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-database.test.ts` passes in the kit repository, with a TCP test database (its role-rename suite skips under an ephemeral one).
