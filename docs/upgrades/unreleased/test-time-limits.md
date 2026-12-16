---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The base test time limits are higher, so a busy machine no longer fails tests on time alone: 20 s a test, 30 s a hook, 10 s a teardown, and 60 s for the `config` and `kit-only` projects.

- kit-testkit's `setup/latency` exports `BASE_TEST_TIMEOUT_MS`, `BASE_HOOK_TIMEOUT_MS` and `BASE_TEARDOWN_TIMEOUT_MS`; the latency factor still multiplies them.
- The package projects (`pkg-vitest.config.ts`) use them, and their `PROCESS_TEST_TIMEOUT` is 60 s.

## How to apply

- In `apps/web/vitest.config.ts`, import `BASE_TEST_TIMEOUT_MS`, `BASE_HOOK_TIMEOUT_MS` and `BASE_TEARDOWN_TIMEOUT_MS` from `@rocketflare/kit-testkit/setup/latency` beside `latencyFactor`, and set the top-level `testTimeout`, `hookTimeout` and `teardownTimeout` to each times `LATENCY_FACTOR` (in place of `5_000`, `10_000` and `5_000`). <!-- applies: absent apps/web/vitest.config.ts BASE_TEST_TIMEOUT_MS -->
- In the same file, set `PROCESS_TEST_TIMEOUT` to `60_000 * LATENCY_FACTOR`. <!-- applies: grep apps/web/vitest.config.ts PROCESS_TEST_TIMEOUT = 20_000 -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
