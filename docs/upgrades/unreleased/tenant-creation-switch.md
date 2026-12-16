---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./errors#ERROR_CODES
    change: compatible
  - row: kit-core/./config#coreConfig
    change: compatible
---

## What changed

A deployment can close self-service organisation creation: `TENANT_CREATION=admin_only` leaves `POST /api/tenants` to global admins, and the session's `canCreateTenant` is false for everyone else.

- `TENANT_CREATION` (`self_service | admin_only`, missing or blank = `self_service`) in kit-core's config slice (`packages/kit-core/src/config.ts`); `loadConfig` refuses `admin_only` with `SIGNUP_MODE=open` under `TENANCY_MODE=multi`.
- `tenantCreationRefusal` (`packages/kit-core/src/org/tenants.ts`) answers 403 `tenant_creation_admin_only` (`ERROR_CODES.tenantCreationAdminOnly`) after the IdP-managed check and before the access-request one, so a pending or rejected requester gets the new code under `admin_only`.
- `createTenantForUser`, access-request approval into a new organisation and IdP-managed tenancy are unchanged; the UI needs no change (it already reads `canCreateTenant`).
- Both tomls carry the var as a comment; no `[vars]` key is added. Design: `docs/CONCEPTS.md` §1, setup: `SETUP.md` 2.4d.

## How to apply

- Nothing to do to keep today's behaviour: the rule is in the kit packages, and an unset `TENANT_CREATION` is `self_service`. <!-- applies: info -->
- To close self-service creation, add `TENANT_CREATION = "admin_only"` to `[vars]` in both `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml` (the parity test compares the keys). First check `SIGNUP_MODE`: with `open` under `TENANCY_MODE=multi` the Worker refuses to load; use `invite_only` or `approval`. <!-- applies: info -->
- An app that closed `POST /api/tenants` with its own refusal in `apps/web/src/api/routes/tenants.ts`: drop it, set `TENANT_CREATION = "admin_only"` in both tomls, and run its tests. <!-- applies: grep apps/web/src/api/routes/tenants.ts ForbiddenError -->
- An app that edited `tenantCreationRefusal` to refuse creation: keep the kit's version, set `TENANT_CREATION = "admin_only"` in both tomls, and run its tests. <!-- applies: edited packages/kit-core/src/org/tenants.ts -->

## Conflicts to expect

- `packages/kit-core/src/org/tenants.ts` → an app that edited `tenantCreationRefusal` to refuse creation → keep the kit's version and set `TENANT_CREATION`.

## Verify

- `pnpm test --kit kit-core api packages/kit-core/tests/api/security/tenant-creation.test.ts` passes.
- `pnpm gate` passes.
