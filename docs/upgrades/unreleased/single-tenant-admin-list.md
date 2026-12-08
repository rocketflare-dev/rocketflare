---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`GET /api/admin/tenants` answers in single-tenant mode with the one organisation, so the admin console's Organisation page opens it instead of showing "No organisations match".

- `listAdminTenantsAs` (`packages/kit-core/src/admin/admin-console.ts`) no longer calls `requireMultiTenant`; the issuer-org link, organisation delete, a `new_org` approval and the per-organisation flag overrides still answer 404 `tenancy_mode_single`.
- `.claude/rules/kit/api.md` drops the list from the operations that call `requireMultiTenant`.
- New test `apps/web/tests/ui/admin-tenant-list.test.tsx`: the page opens the one organisation in single mode and lists every one in multi mode.

## How to apply

- Take the release: `pnpm kit:upgrade` merges `admin-console.ts` and replaces the rule and the test.
- If the app's own code or tests expect 404 `tenancy_mode_single` from `GET /api/admin/tenants`, expect the list instead.

## Conflicts to expect

None.

## Verify

- `pnpm test ui apps/web/tests/ui/admin-tenant-list.test.tsx` passes.
- `pnpm gate` passes.
