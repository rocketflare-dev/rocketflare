---
breaking: false
migrations: []
areas: [plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./units/units#UnitHooks
    change: compatible
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
  - row: kit-sdk/./plugin-types#PluginSeedContext
    change: compatible
  - row: kit-sdk/./db#HookCtx
    change: compatible
  - row: kit-sdk/./db#SeedCtx
    change: compatible
---

## What changed

A unit's `onTenantCreated`, `seed` and `seedDemo` hooks are handed the app's units, so a hook that seeds from a registry other units fill reads it with `extensions(ctx, key)`.

- `onTenantCreated(db, tenant, userId, features, { units })`: a fifth argument, `TenantCreatedContext` (kit-core `units/units`), carrying the units the hooks run over.
- `PluginSeedContext` carries `units`; `pnpm seed` and `pnpm seed --demo` pass the app's.
- `HookCtx` and `SeedCtx` (`@rocketflare/kit-sdk/db`) may carry `units` (optional, so a hook that reads no registry builds its context as before).
- The `units:hooks` conformance suite's U1 asserts the fifth argument is the list the hooks run over.

## How to apply

- Nothing to do. A hook that reads `extensions(ctx, key)` takes the fifth argument (`onTenantCreated`) or `ctx.units` (`seed`, `seedDemo`) and passes it into its `HookCtx` / `SeedCtx`.
- A test that builds a `PluginSeedContext` by hand adds `units` (`[]` when the hook reads no registry).

## Conflicts to expect

None.

## Verify

- `pnpm test api apps/web/tests/api/units-hooks-conformance.test.ts packages/kit-tools/tests/api/seed-features.test.ts` passes.
