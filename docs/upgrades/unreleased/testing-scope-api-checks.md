---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: [feature-chat, feature-knowledge]
requires_surfaces: []
manual: false
---

## What changed

The api harm suites run from the test kit in every app (the always tier, `packages/kit-testkit/checks/api/`), and the kit's own api scaffold tests leave the app.

- `apps/web/tests/api/{rls-coverage,roles-conformance,route-conformance,schema-invariants,agent-recordings,mount-middleware-once}.test.ts` moved to `packages/kit-testkit/checks/api/` (`middleware-once.test.ts` for the last), and the unit-prefix case of `health.test.ts` to `checks/api/api-prefixes.test.ts`. They read the app only through the test kit; the roles and route hosts (`roles-host.ts`, the route file's host) are the test kit's.
- App inputs, in `apps/web/src/kit-checks.ts`: `routeWaivers` (a route case the app changed on purpose, by its key → why; a permission case `{ reason, replacedBy }`), the route check's `waive`; `agentRecordings` (the folders holding recorded runs, → why; default `tests/agent-recordings`).
- `schema-invariants`: the sign-in uniques and the tenant cascade fail everywhere; a naive `timestamp` or a non-uuid `id` fails on the kit's tables and, on the app's own tables, prints a `⚠ [kit-check] schema-invariants` line instead. `middleware-once` warns the same way in an app.
- The rest of `health.test.ts` is kit-core's (`packages/kit-core/tests/api/http-envelope.test.ts`) and `units-hooks-conformance.test.ts` the test kit's own test. `lazy-mount`, `spa-catch-all`, `inventory-public-functions` and the three `schema-relations*` tests are the kit's own (kit-only).

## How to apply

- `kit:upgrade` removes each moved file where the app left it as shipped. A kept copy (the app edited it) still runs beside the kit check, and it is not frozen: it calls the release's shared suites with its old setup, so it can fail where the kit check passes (the route suites now follow the app's early-access cohort). Move what is yours (exemptions to `kit-checks.ts`, your own cases to an app test), then delete it.
- A waiver in your `tests/api/route-conformance.test.ts` (`waive: { … }`) moves to `routeWaivers` in `apps/web/src/kit-checks.ts`, keys and reasons unchanged. Until it moves, the route kit check runs without it and fails on the case you waived.
- Cases you added to `tests/api/health.test.ts` move to a file of your own under `tests/api/`.
- Recordings kept outside `tests/agent-recordings/`: name the folders in `agentRecordings`.
- An app table with a naive `timestamp` or a text `id` now warns rather than fails; a tenant foreign key without `ON DELETE CASCADE` still fails.

## Conflicts to expect

None in package files. An edited `tests/api/route-conformance.test.ts` or `health.test.ts` is kept and reported with the kit's diff.

## Verify

- `pnpm gate --list` prints `kit checks: always (packages/kit-testkit/checks: api 7, …)`.
- `pnpm test api` passes, with any `⚠ [kit-check]` lines naming your own tables.
- `pnpm gate` passes.
