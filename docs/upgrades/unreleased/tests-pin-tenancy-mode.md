---
breaking: false
migrations: []
areas: [api, config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit's tests of multi-tenant behaviour now pin `TENANCY_MODE=multi` themselves, so they pass in a copy whose `apps/web/.env.test` says `single`.

- With `TENANCY_MODE=single` in `.env.test`, 106 api tests in 20 files and one config test failed: creating, selecting and deleting organisations, the admin console, issuer orgs and identity events, domain access, per-tenant feature overrides. Each of those files now starts with `vi.stubEnv('TENANCY_MODE', 'multi')` after its imports. The per-file setup unstubs it after the file.
- `packages/kit-core/tests/config/env-schema.test.ts` accepts either mode in the `.env.test`-shaped config.
- The ui suite already pinned `multi` in `makeSession` and passed under both.
- `packages/kit-testkit/tests/api/test-database.test.ts` skips its per-checkout check when `DATABASE_URL` names a database other than `.env.test`'s (a shared Postgres, a hand-picked one), and runs a test named for that database instead. `applyCheckoutDatabase` (`packages/kit-tools/src/gate/test-db.mjs`) sets `TEST_DATABASE_GIVEN` to that name.

## How to apply

- Take the changed test files: `apps/web/tests/api/{admin,admin-console-rules,auth-dev-login,auth-magic-link,auth-oauth,auth-oidc,auth-session,domain-access,domain-switch-identity,feature-flags,mcp-oauth,org-admin-rules,tenant-purge,tenants,test-database}.test.ts`, `apps/web/tests/api/security/{identity-events,plugin-identity-admission,realtime-socket-revocation,tenant-creation}.test.ts`, `packages/kit-core/tests/config/env-schema.test.ts`, and `packages/kit-tools/src/gate/test-db.mjs`.
- If you installed the vendored `example-feature` plugin, take `apps/web/src/plugins/example-feature/tests/api/{example-feature,identity}.test.ts` too.
- A copy that already pinned these by hand (`createTestEnv({ TENANCY_MODE: 'multi' })`, its own `vi.stubEnv`) can keep its lines or drop them in favour of the file-level stub.

## Conflicts to expect

A copy that pinned the mode by hand in one of these files sees a conflict just under its imports: keep one pin.

## Verify

- With `TENANCY_MODE=single` in `apps/web/.env.test`, `pnpm test api` and `pnpm test config` pass. Put the line back afterwards.
- `pnpm gate` passes.
