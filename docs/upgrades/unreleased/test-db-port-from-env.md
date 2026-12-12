---
breaking: false
migrations: []
areas: [testing, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-tools/./gate/test-db#envTestDatabaseName
    change: compatible
---

## What changed

`pnpm test` and `pnpm test:db:prune` now read a test database port that `docker-compose.test.yml` and `.env.test` take from the environment, `${TEST_DB_PORT:-5435}`, as Compose and dotenv do.

- `packages/kit-tools/src/gate/test-db.mjs` adds `expandVars` (`${NAME}` and `${NAME:-default}`; an unset or empty variable takes the default) and `envTestDatabaseUrl` (`.env.test`'s `DATABASE_URL`, expanded). `envTestDatabaseName` reads through it.
- `testPorts` and `envTestDatabasePort` (`src/gate/internal/test-plan.mjs`) expand the two files before reading them, and take the environment as an optional last argument. Before, a `${…}` port read as the kit's :5433, or as no URL at all.
- `bin/test.mjs` and `bin/test-db-prune.ts` read `DATABASE_URL` through `envTestDatabaseUrl`.

## How to apply

- If the app made the same edit to `packages/kit-tools` (`expandVars` and `envTestDatabaseUrl` in `src/gate/test-db.mjs` and their readers), take the kit's files at the upgrade: they merge to the kit's, and the app's edit to the package goes away.
- Nothing to do for any other app: the change is in `packages/kit-tools`. To take the port from the environment, write `"${TEST_DB_PORT:-<port>}:5432"` in `apps/web/docker-compose.test.yml` and `localhost:${TEST_DB_PORT:-<port>}` in `apps/web/.env.test`'s `DATABASE_URL`, with the same default in both.

## Conflicts to expect

None, for an app that made the same edit: the kit's code is the same text.

## Verify

- `pnpm test config packages/kit-tools/tests/config/test-db.test.ts packages/kit-tools/tests/config/gate.test.ts` passes.
- `pnpm gate` passes.
