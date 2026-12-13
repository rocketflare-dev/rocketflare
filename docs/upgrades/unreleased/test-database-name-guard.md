---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The test harness refuses a local `DATABASE_URL` or `APP_DATABASE_URL` whose database name does not end in `_test` (or a checkout's `_test_<8 hex>`), so a dev database URL left exported in the shell is never truncated.

- `checkTestDatabaseEnv` adds the name rule for local URLs; the remote gate-branch rules are unchanged.
- `isTestDatabaseName(url)` is exported from kit-testkit's `internal/db-safety` (kit-internal).
- Found in an app's replant, whose earlier version carried this guard in an app test.

## How to apply

- Nothing to do when the app's `apps/web/.env.test` names `<app>_test`, as every kit copy does, and CI writes the same name.
- An app whose test database has another name: rename it to end in `_test` in `apps/web/.env.test`, `docker-compose.test.yml` and CI, then `pnpm test:db:down` and `pnpm test`.
- An app that kept its own copy of this guard (an app test over the database name) may delete it.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-testkit/tests/config/db-safety.test.ts` passes.
- `pnpm gate` passes.
