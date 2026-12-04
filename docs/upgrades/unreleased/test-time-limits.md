---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The web test suite keeps vitest's 5 second limit a test, and the `config` and `kit-only` projects, which drive child processes, now give their hooks the same 20 seconds as their tests.

- `testTimeout` stays 5 seconds, `hookTimeout` 10 and `teardownTimeout` 5, all scaled by the latency factor (`packages/kit-testkit/src/setup/latency.ts`): 4 under `neon` through the local proxy, 12 on a Neon gate branch, raised by `TEST_LATENCY_FACTOR`.
- `config` and `config-isolated` (and `kit-only` in the kit) set `hookTimeout` to `PROCESS_TEST_TIMEOUT`, 20 seconds, beside their `testTimeout`. A `beforeAll` there builds a git fixture or a TypeScript program over the whole repository. Under a full run one measured up to 10.7 seconds, past the 10 second default.
- A cron tick fired from a test no longer has to walk every tenant in the shared test database: scope it with `runCron(cron, env, ctx, { unit, tenants })` (`runcron-scope`).

## How to apply

- In `apps/web/vitest.config.ts`, add `hookTimeout: PROCESS_TEST_TIMEOUT` beside `testTimeout: PROCESS_TEST_TIMEOUT` in `configProject` (and in a `kit-only` project, if the copy kept one). Keep `testTimeout: 5_000 * LATENCY_FACTOR`, `hookTimeout: 10_000 * LATENCY_FACTOR` and `teardownTimeout: 5_000 * LATENCY_FACTOR` at the top level.
- A copy whose own tests time out at 5 seconds: find what the test waits for before raising anything. A cron tick over every tenant is fixed with the `runCron` scope.

## Conflicts to expect

- `apps/web/vitest.config.ts`, in a copy that changed its projects: keep them, and add the one `hookTimeout` line to each project that sets `testTimeout: PROCESS_TEST_TIMEOUT`.

## Verify

- `pnpm test config latency-factor` passes.
- `pnpm gate` passes.
