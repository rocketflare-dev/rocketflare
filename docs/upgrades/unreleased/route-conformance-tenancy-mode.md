---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The route conformance suites follow the app's tenancy mode: a `TENANCY_MODE=single` app's gate no longer fails on the routes single mode closes by design.

- The contracts of `tenant.create`, `tenant.delete`, `auth.select-tenant`, `admin.external-org`, `admin.delete-tenant` and the three flag-override routes declare `MULTI_TENANT_ONLY` (404 `tenancy_mode_single`, exported by `@rocketflare/kit-contracts/routes/contract`), the answer kit-core's `requireMultiTenant` gives.
- The suites read the app's mode from its own session answer (`tenancyModeOf(host)`) and, in single mode, assert that 404 where they asserted the multi-mode answer (`closedHere(host, route)`): cases O5, O6, U4, X2, X4 and X6, and `auth.select-tenant`'s sign-in and session-only cases, which accept it in place of the 401 because the route checks the mode first. A multi-mode app is held to every answer as before.
- The driver suite's identity seam (`describeIdentitySeam`) ran its sign-in and provisioning tests in the checkout's mode, so they failed in a single-mode app; they now name multi, as the leaver's block test names single.
- `packages/kit-testkit/README.md`, `ROUTE-CASES.md` (the O5, O6, U4, X2, X4 and X6 titles) and `.claude/rules/kit/api.md` say so.

## How to apply

- Nothing to do for the kit's part: the change is in `packages/kit-contracts` and `packages/kit-testkit`, which the upgrade merges.
- Keep the app's `apps/web/.env.test` `TENANCY_MODE` as it is. Do not pin `TENANCY_MODE=multi` in `apps/web/tests/api/route-conformance.test.ts`: the suites now prove the app's own mode.
- A waiver an app wrote for O5, O6, U4, X2, X4 or X6 only because of single mode can go: the case passes there now.

## Conflicts to expect

- `.claude/rules/kit/api.md`, if the app edited its `TENANCY_MODE=single` line: keep the app's and add the sentence about `MULTI_TENANT_ONLY`.

## Verify

- `TENANCY_MODE=single pnpm test api apps/web/tests/api/route-conformance.test.ts` and `TENANCY_MODE=multi pnpm test api apps/web/tests/api/route-conformance.test.ts` pass.
- `TENANCY_MODE=single pnpm test driver apps/web/tests/driver/identity.test.ts` passes.
- `pnpm gate` passes.
