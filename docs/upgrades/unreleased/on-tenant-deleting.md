---
breaking: false
migrations: []
areas: [api, plugins, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A unit can now act on, or refuse, an organisation's deletion before the cascade runs: `hooks.onTenantDeleting(db, tenant, env)` is awaited by both delete routes with the tenant's rows intact.

- `ServerPlugin.hooks.onTenantDeleting` and `TenantDeletionRefusal` (`apps/web/src/plugins/types.ts`); it reaches plugins and app domains.
- `runTenantDeletingHooks` (`apps/web/src/api/utils/db/tenant-helpers.ts`) runs each hook under a 10 s timeout and stops at the first unit that objects.
- Returning `{ refuse: reason }` answers 409 `tenant_deletion_refused` with the reason; a throw or timeout answers 409 `tenant_deletion_hook_failed`. Nothing is deleted or queued in either case.
- `DELETE /api/admin/tenants/:id` accepts `force: true` (`adminDeleteTenantRequestSchema`), which skips failed hooks and never a refusal; the admin dialog offers "Delete anyway" after a hook failure.
- `deleteTenant(db, tenantId, deps)` now takes `{ jobs, env, logger?, realtime?, force? }` and returns `{ skippedUnits }`.
- Design: `docs/CONCEPTS.md` §1 ("A unit is asked before the delete") and §16.

## How to apply

- Port the kit's changes to `apps/web/src/plugins/types.ts`, `apps/web/src/api/utils/db/tenant-helpers.ts`, `apps/web/src/api/services/tenants.ts`, `apps/web/src/api/routes/tenant.ts`, `apps/web/src/api/routes/admin.ts`, `packages/shared/src/errors.ts` and `packages/shared/src/tenants.ts`.
- Port `apps/web/src/ui/hooks/useAdminTenants.ts` and `apps/web/src/ui/pages/admin/TenantDetail.tsx`.
- Add `apps/web/tests/api/plugin-tenant-deleting-hook.test.ts`.
- Change any call of `deleteTenant(db, tenantId, jobs, realtime)` in app code to `deleteTenant(db, tenantId, { jobs, env, logger, realtime })`.
- Replace a local edit that blocked organisation deletion in either route with an `onTenantDeleting` hook returning `{ refuse: reason }` in the unit that owns the rule.

## Conflicts to expect

`apps/web/src/api/routes/tenant.ts` and `routes/admin.ts` conflict in a copy that edited the delete routes to block deletion; keep the kit's version and move the rule into a hook.

## Verify

- `pnpm test api apps/web/tests/api/plugin-tenant-deleting-hook.test.ts` passes.
- `pnpm gate` passes.
