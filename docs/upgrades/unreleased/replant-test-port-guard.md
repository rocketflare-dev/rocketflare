---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A replant's `done` and `finish` now print the test database's host and port before they run the app's tests, and refuse when `.env.test` takes the port from a variable the shell does not set.

- An app may write its test port as `${TEST_DB_PORT:-<port>}` in `apps/web/.env.test`. A shell without the variable sent `done`'s kit tests and `finish`'s gate to the committed default, which on the machine running the replant may be another app's server. `--allow-default-port` takes the default on purpose. `finish` refuses before its install, so the worktree is left as it was.

## How to apply

- Nothing to do. The change is in the replant's scripts, which run from the kit checkout.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
