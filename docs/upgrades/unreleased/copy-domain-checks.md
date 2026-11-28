---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Two tests that failed or went quiet in a copy now work there.

- `apps/web/tests/api/agent-run-domains.test.ts` read the run-domain backfill from the kit's `migrations/0040_kit-run-domain.sql`, a file no copy has (a copy generates its own migration). It now finds the statement by its text in any migration, and says what to hand-port when none carries it.
- `apps/web/tests/config/units.test.ts` printed its warnings (another unit's tables used directly, a plugin's unwrapped public function, a plugin's sub-hourly cron or plain cron task) with `console.warn`, which Vitest drops for a passing test under its agent reporter. They now go straight to stderr, as the egress warnings do.

## How to apply

- Take both test files as they are.
- Make sure one of your migrations carries the line `UPDATE "agent_runs" SET "domain" = split_part(…)` from the kit's `0040_kit-run-domain.sql` (see `run-domain`).

## Conflicts to expect

None.

## Verify

- `pnpm test api apps/web/tests/api/agent-run-domains.test.ts` passes.
- `pnpm test config apps/web/tests/config/units.test.ts` prints any `[units]` warnings under the agent reporter.
- `pnpm gate` passes.
