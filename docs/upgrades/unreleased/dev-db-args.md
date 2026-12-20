---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm dev:db:up`, `dev:db:down` and `dev:db:status` check their arguments before anything runs: `--help` prints the usage, and an unknown command or flag exits 2, so a mistyped flag never stops a database.

- `parseDevDbArgs` in `packages/kit-tools/src/setup/bootstrap-lib.mjs` holds what each command accepts.

## How to apply

- Nothing to do. A script that passed `dev-db.mjs` a flag it ignored now gets exit 2: drop the flag.

## Conflicts to expect

None.

## Verify

- `pnpm dev:db:down --help` prints the usage and leaves the database running.
