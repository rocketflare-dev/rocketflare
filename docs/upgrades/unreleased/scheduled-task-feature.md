---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./jobs#perTenantTask
    change: compatible
---

## What changed

A cron task may name a feature flag, `perTenantTask(name, run, { feature })` or `feature` on an `allTenants` task, and the kit then skips the organisations where the flag is off and the whole task where the deployment does not ship it.

- The organisations where the flag resolves off (with no user, as `tenantFeatures` resolves it for background work) join the task's `tenantsOff`: a per-tenant task is not called for them, an all-tenants task is told them.
- A flag the deployment does not ship (`environmentGated` and not in `FEATURES_ENABLED`, or a key the registry does not have) skips the whole task; its report is `ok`.
- Either case writes one log line per tick, never one per organisation. Two queries per tick for the flag, whatever the number of organisations.
- New public type `PerTenantTaskOptions` (`@rocketflare/kit-sdk/jobs`, re-exported by `@/plugins/api`). A task with no `feature` runs exactly as before.

## How to apply

- Nothing is required. A unit's cron task that read the flag per organisation itself (`tenantFeatures(...)` in a loop) may pass `{ feature }` instead.
- In an app whose `apps/web/src/plugins/api/index.ts` was changed, add `PerTenantTaskOptions` to its `@rocketflare/kit-sdk/jobs` type re-exports.

## Conflicts to expect

None.

## Verify

- `pnpm test api packages/kit-core/tests/api/scheduled-feature.test.ts packages/kit-core/tests/api/domain-access.test.ts` passes.
- `pnpm gate` passes.
