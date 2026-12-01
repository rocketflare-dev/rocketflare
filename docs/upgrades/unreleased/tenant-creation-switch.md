---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A deployment can now close self-service organisation creation: `TENANT_CREATION=admin_only` leaves `POST /api/tenants` to global admins, and the session's `canCreateTenant` is false for everyone else.

- `TENANT_CREATION` (`self_service | admin_only`, missing = `self_service`) in `apps/web/src/config.ts`; `loadConfig` refuses `admin_only` with `SIGNUP_MODE=open` under `TENANCY_MODE=multi`.
- `tenantCreationRefusal` (`apps/web/src/api/services/tenants.ts`) answers 403 `tenant_creation_admin_only` (`ERROR_CODES.tenantCreationAdminOnly`).
- `createTenantForUser`, access-request approval and IdP-managed tenancy are unchanged.
- Design: `docs/CONCEPTS.md` §1.

## How to apply

- Port the kit's changes to `apps/web/src/config.ts`, `apps/web/src/api/services/tenants.ts`, `apps/web/src/api/routes/tenants.ts` and `packages/shared/src/errors.ts`.
- Port the tests in `apps/web/tests/api/security/tenant-creation.test.ts` and `apps/web/tests/config/env-schema.test.ts`.
- Copy the commented `TENANT_CREATION` line into both `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`.
- Before setting `admin_only`, check `SIGNUP_MODE`: with `open` under `TENANCY_MODE=multi` the Worker refuses to load; use `invite_only` or `approval`.
- In a copy that closed `POST /api/tenants` with a local edit to `apps/web/src/api/routes/tenants.ts`: take the kit's file, set `TENANT_CREATION = "admin_only"` in `[vars]` of both tomls, and remove the edit's `localEdits` entry from `.rocketflare.json`.

## Conflicts to expect

- `apps/web/src/api/routes/tenants.ts` → a copy edited the route to refuse creation → keep the kit's version and set `TENANT_CREATION`.

## Verify

- `pnpm test api apps/web/tests/api/security/tenant-creation.test.ts` passes.
- `pnpm test config apps/web/tests/config/env-schema.test.ts` passes.
- `pnpm gate` passes.
