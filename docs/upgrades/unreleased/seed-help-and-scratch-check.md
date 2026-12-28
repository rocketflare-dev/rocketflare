---
breaking: false
migrations: []
areas: [cli]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm seed --help` prints its options instead of seeding the database, and `pnpm db:generate --check` names the cause and the command to run when the dev database is down.

- The check is still skipped, with exit code 0, when it cannot reach a database

## How to apply

None.

## Conflicts to expect

None.

## Verify

- `pnpm seed --help` prints the options and writes nothing
