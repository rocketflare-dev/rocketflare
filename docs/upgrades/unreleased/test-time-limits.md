---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The web test suite's base time limit is now 20 seconds a test, 30 a hook and 60 for the tests that drive child processes, up from vitest's 5 seconds, so a busy machine no longer fails tests that are not slow.

The limits still scale with the latency factor (`apps/web/tests/helpers/latency.ts`): 4 under `neon` through the local proxy, 12 on a Neon gate branch, raised by `TEST_LATENCY_FACTOR`.

Several checkouts running the suite against one machine stretched half-second tests past 5 seconds. A limit that fires on load says nothing about the test.

## How to apply

In `apps/web/vitest.config.ts`, set `testTimeout: 20_000 * LATENCY_FACTOR`, `hookTimeout: 30_000 * LATENCY_FACTOR`, `teardownTimeout: 20_000 * LATENCY_FACTOR` and `PROCESS_TEST_TIMEOUT = 60_000 * LATENCY_FACTOR`.

## Conflicts to expect

A copy that set its own `testTimeout` keeps it; take the larger value.

## Verify

`pnpm test config latency-factor` passes, and `pnpm gate` passes.
