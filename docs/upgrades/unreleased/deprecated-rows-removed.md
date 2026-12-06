---
breaking: true
migrations: []
areas: [api, ui, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./org/tenants#roleLabel
    change: removed
  - row: kit-core/./activity/activity#recordActivity
    change: removed
  - row: kit-core/./http/middleware/body-limit#MAX_PLUGIN_UPLOAD_LIMIT_BYTES
    change: removed
  - row: kit-core/./http/middleware/internal/permissions#isAdminLevel
    change: removed
  - row: kit-sdk/./auth#isAdminLevel
    change: removed
  - row: kit-sdk/./events#recordActivity
    change: removed
  - row: kit-testkit/./integration#dispatchScheduled
    change: removed
  - row: kit-ui/./components/identity/dev-account-label#devAccountLabel
    change: breaking
---

## What changed

The seven deprecated exports leave in 1.0.0, each for the replacement its deprecation named.

- `recordActivity` (kit-core, kit-sdk): use `recordActivityAs(db, input, ctx.actor ?? null)`.
- `isAdminLevel` (kit-sdk, kit-core): use `seesAllRows(auth, unit)`, or `ctx.can(...)` for a power.
- `roleLabel` (kit-contracts): use `roleLabelIn(contracts.roles, role)`, or `useRoleLabel()` in a page.
- `dispatchScheduled` (kit-testkit): use `runCron`.
- `MAX_PLUGIN_UPLOAD_LIMIT_BYTES` (kit-core body-limit): kit-internal now; the body limit still clamps `uploadLimits` to 50 MiB.
- `devAccountLabel(account, roleLabel)` takes the label function, so a seeded account shows the app's role labels.

## How to apply

- Replace each removed name with its replacement above.
- In `apps/web/src/ui/pages/Login.tsx`, call `devAccountLabel(account, roleLabel)` with `const roleLabel = useRoleLabel()` (`@rocketflare/kit-ui/hooks/useRoleLabel`).

## Conflicts to expect

None.

## Verify

- `pnpm typecheck` passes.
