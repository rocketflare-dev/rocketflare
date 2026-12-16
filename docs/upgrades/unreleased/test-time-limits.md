---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Tests hold up on a busy machine: the base time limits are higher (20 s a test, 30 s a hook, 10 s a teardown, 60 s for `config` and `kit-only`), and the test Postgres skips crash safety it never needs.

- kit-testkit's `setup/latency` exports `BASE_TEST_TIMEOUT_MS`, `BASE_HOOK_TIMEOUT_MS` and `BASE_TEARDOWN_TIMEOUT_MS`; the latency factor still multiplies them.
- `BASE_ASYNC_UTIL_TIMEOUT_MS` (5 s, times the factor) is how long Testing Library's `findBy…` and `waitFor` wait in UI tests, in place of its 1 s.
- The package projects (`pkg-vitest.config.ts`) use them, and their `PROCESS_TEST_TIMEOUT` is 60 s.
- `apps/web/docker-compose.test.yml` starts the test Postgres with `fsync`, `synchronous_commit` and `full_page_writes` off and `shared_buffers=512MB`: no commit waits on a disk flush.

## How to apply

- In `apps/web/vitest.config.ts`, import `BASE_TEST_TIMEOUT_MS`, `BASE_HOOK_TIMEOUT_MS` and `BASE_TEARDOWN_TIMEOUT_MS` from `@rocketflare/kit-testkit/setup/latency` beside `latencyFactor`, and set the top-level `testTimeout`, `hookTimeout` and `teardownTimeout` to each times `LATENCY_FACTOR` (in place of `5_000`, `10_000` and `5_000`). <!-- applies: absent apps/web/vitest.config.ts BASE_TEST_TIMEOUT_MS -->
- In the same file, set `PROCESS_TEST_TIMEOUT` to `60_000 * LATENCY_FACTOR`. <!-- applies: grep apps/web/vitest.config.ts PROCESS_TEST_TIMEOUT = 20_000 -->
- In `apps/web/tests/ui/setup.ts`, import `BASE_ASYNC_UTIL_TIMEOUT_MS` and `latencyFactor` from `@rocketflare/kit-testkit/setup/latency` and `configure` from `@testing-library/react`, then call `configure({ asyncUtilTimeout: BASE_ASYNC_UTIL_TIMEOUT_MS * latencyFactor(process.env) })` at the top level. <!-- applies: absent apps/web/tests/ui/setup.ts asyncUtilTimeout -->
- In `apps/web/docker-compose.test.yml`, add `-c fsync=off -c synchronous_commit=off -c full_page_writes=off -c shared_buffers=512MB` to the `postgres-test` service's `command` after `-c max_connections=300`. The next `pnpm test` recreates the container with them. <!-- applies: absent apps/web/docker-compose.test.yml fsync=off -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
