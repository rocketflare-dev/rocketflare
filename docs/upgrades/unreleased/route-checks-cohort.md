---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: [feature-knowledge]
requires_surfaces: []
manual: false
exports:
  - row: kit-testkit/./conformance/routes/host#RouteHost
    change: compatible
---

## What changed

The route kit check follows the app's early-access cohort: an app whose `aheadOfRollout` names `owner` no longer fails `route:documents D11` and `route:knowledge N1`, and needs no `routeWaivers` entry for them.

- `RouteHost.contracts` may carry the app's role contracts, and `runsAheadOfRollout(host, role)` (`@rocketflare/kit-testkit/conformance/routes/host`) answers whether the app runs a role ahead of rollout.
- D11 and N1 ask the cohort first: with nothing decided, an owner outside the cohort meets the declared 404 `feature_disabled` and an owner inside it reaches the route. Both then turn the flag off with the organisation's override, which outranks the cohort, and expect the 404 for every owner.

## How to apply

- An app that waived `route:documents D11` or `route:knowledge N1` in `routeWaivers` (`apps/web/src/kit-checks.ts`) because its cohort holds owners: delete the two entries and their replacement tests if they only stood in for these cases: the check now asserts the cohort's answer, which a waiver skips.

## Conflicts to expect

None.

## Verify

- `pnpm test api packages/kit-testkit/checks/api/route-conformance.test.ts` passes with the cohort as the app declares it.
- `pnpm gate` passes.
