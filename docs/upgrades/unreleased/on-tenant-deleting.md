---
breaking: false
migrations: []
areas: [api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./errors#ERROR_CODES
    change: compatible
  - row: kit-contracts/./routes/admin#deleteAdminTenantRoute
    change: compatible
  - row: kit-core/./admin/admin-console#deleteTenantAsAdmin
    change: compatible
  - row: kit-core/./org/tenant-admin#TenantDeleteEffects
    change: compatible
  - row: kit-core/./units/units#UnitHooks
    change: compatible
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
  - row: kit-ui/./hooks/useAdminTenants#useAdminDeleteTenant
    change: compatible
---

## What changed

A plugin or domain can now act on, or refuse, an organisation's deletion before the cascade: both delete routes await `hooks.onTenantDeleting(db, tenant, env)` with the tenant's rows intact.

- `hooks.onTenantDeleting` on `ServerPlugin` and kit-core's `UnitHooks`, with `TenantDeletionRefusal` (`@rocketflare/kit-sdk/plugin-types`, `@rocketflare/kit-core/units/units`); it reaches plugins and app domains alike.
- Each hook runs in list order under 10 s and the run stops at the first unit that objects: `{ refuse: reason }` answers 409 `tenant_deletion_refused` with the reason, a throw or timeout 409 `tenant_deletion_hook_failed` naming the unit. Nothing is deleted or queued in either case.
- `DELETE /api/admin/tenants/:id` accepts `force: true` (`adminDeleteTenantRequestSchema`), which skips failed hooks and never a refusal; the owner's `DELETE /api/tenant` has no force. The admin dialog offers "Delete anyway" after a hook failure (`useAdminDeleteTenant`'s `hookFailure`).
- `TenantDeleteEffects` and `deleteTenantAsAdmin`'s deps take optional `units` and `env` (and `logger`); `deleteTenantAsAdmin` takes an optional trailing `force`. A caller that omits `units` asks no unit.
- The two codes join `ERROR_CODES` and both delete route contracts.
- Design: `docs/CONCEPTS.md` §1 ("A unit is asked before the delete") and §16.

## How to apply

- Pass `units: unitsOf(c)`, `env: c.env` and `logger` to `deleteCurrentTenant` in the app's `DELETE /api/tenant` route, as the kit's `apps/web/src/api/routes/tenant.ts` now does. <!-- applies: edited apps/web/src/api/routes/tenant.ts -->
- Validate the admin delete with `adminDeleteTenantRequestSchema` and pass `units: unitsOf(c)`, `env: c.env` and the body's `force` to `deleteTenantAsAdmin`, as the kit's `apps/web/src/api/routes/admin.ts` now does. <!-- applies: edited apps/web/src/api/routes/admin.ts -->
- Carry the "Delete anyway" alert and button (`remove.hookFailure`, `remove.reset()` on close) into the app's admin organisation page. <!-- applies: edited apps/web/src/ui/pages/admin/TenantDetail.tsx -->
- Pass `units` and `env` wherever the app's own code calls `deleteTenantConfirmed`, `deleteCurrentTenant` or `deleteTenantAsAdmin`. <!-- applies: grep apps/web/src/** deleteTenantConfirmed|deleteCurrentTenant|deleteTenantAsAdmin -->
- Replace a local edit that blocked organisation deletion in either route with an `onTenantDeleting` hook returning `{ refuse: reason }` in the unit that owns the rule. <!-- applies: info -->

## Conflicts to expect

`apps/web/src/api/routes/tenant.ts` and `routes/admin.ts` conflict in an app that edited the delete routes; keep the app's edit and add the kit's `units`, `env` and `force` arguments.

## Verify

- `pnpm test --kit kit-core api packages/kit-core/tests/api/tenant-deleting-hook.test.ts` passes.
- `pnpm gate` passes.
