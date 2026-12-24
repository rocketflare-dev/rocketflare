---
breaking: false
migrations: ["a read policy on users for people who have left an organisation"]
areas: [db, api, jobs, agents, mcp, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
exports:
  - row: kit-tools/./database/db-roles#ApplyDbRolesOptions
    change: compatible
  - row: kit-core/./config#coreConfig
    change: compatible
  - row: kit-core/./db/client#CoreSchema
    change: compatible
  - row: kit-core/./db/client#CreateDatabaseOptions
    change: compatible
  - row: kit-core/./db/client#DatabaseEnv
    change: compatible
  - row: kit-sdk/./workflow#workflowCtxOn
    change: compatible
---

## What changed

Postgres row-level security now protects organisations from each other by default in a multi-tenant app. An app that already sets `TENANT_SCOPE_MODE = "off"` keeps it off until it changes the line.

- Unset, `TENANT_SCOPE_MODE` is `enforce` under `TENANCY_MODE=multi` and `off` under `single`; the shipped tomls no longer set it.
- A signed-in request, a job with a `tenantId`, an agent run and an `/mcp` call each get a `db` that Postgres limits to their organisation.
- The Worker keeps its one database login: `pnpm db:migrate` lets that login switch to `rocketflare_app`, with no new secret or Hyperdrive.
- `@rocketflare/kit-sdk/db` exports `tenantDatabase` and `asDatabaseOwner`, and `workflowCtxOn`'s invocation takes an optional `tenantId`.
- Spans carry `rocketflare.rls.enabled` and `rocketflare.rls.scoped`, and the request log line `rls`.
- An organisation can still read the `users` row of people who have left it, so their names stay on their work (a read-only policy).
- `deliverEvents` and `runQueuedJobs` in the test kit open the database as the app does, so a handler's test meets row-level security.
- `tenantDatabase` and `withTenantScope` refuse a handle that `openDatabase` did not return, and a transaction already begun.
- **Fixed: requests that hung under `DATABASE_DRIVER=postgres` behind Hyperdrive.** Since 0.25.0 (postgres.js 4), two queries started together on one request could wait for ever, with or without row-level security. The kit now sends one at a time on each connection, and opens up to five connections for reads started together.
- **postgres.js 4 is recommended.** The pin to 3.4 avoided the hang above, which the kit now fixes. An app that keeps 3.4 gets the same isolation, for one more round trip on each scoped statement.

## How to apply

- Generate the migration with `pnpm db:generate --name kit-former-members`: one `CREATE POLICY` on `users`. <!-- applies: always -->
- Run `pnpm db:migrate` in every environment before `TENANT_SCOPE_MODE` changes there. Without it every scoped statement fails with `42501`. <!-- applies: always -->
- Decide whether to turn row-level security on, following `docs/RLS.md` "Turning it on in an app that has `off`": staging first. <!-- applies: grep apps/web/wrangler*.toml ^TENANT_SCOPE_MODE\s*=\s*"off" -->
- Move a pinned `postgres` 3.4 to 4: delete its override in `pnpm-workspace.yaml`, set `"postgres": "^4.0.0"` in `apps/web/package.json`, run `pnpm install` and `pnpm gate`, and try it on staging first. The pin still works if you need it. <!-- applies: grep pnpm-workspace.yaml postgres:\s*["']?[\^~]?3\. -->
- Check the app's own reads that cross organisations and wrap each in `asDatabaseOwner`: with row-level security on they come back short, with no error. <!-- applies: always -->

## Conflicts to expect

- `apps/web/src/api/routes/integrations-callback.ts` → connects on the organisation's handle → take the kit's.
- `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml` → the `TENANT_SCOPE_MODE` line is now a comment → keep the app's own line until it turns row-level security on.
- `apps/web/.env.test` → `TENANT_SCOPE_MODE=enforce` → take the kit's.

## Verify

- `pnpm test api` passes with `TENANT_SCOPE_MODE=enforce` in `apps/web/.env.test`.
- `pnpm gate` passes.
