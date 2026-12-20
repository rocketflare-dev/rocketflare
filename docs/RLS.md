# Row-level security

**Isolation is the tenant predicate in every query.** Postgres row-level security (RLS) ships inert
(`TENANT_SCOPE_MODE=off`): every tenant table has its policies, but the Worker connects as the owner, which
bypasses them. The predicate stays in every query whatever this setting says.

RLS defends against a forgotten predicate. It does not defend against SQL injection: the app role can set the
tenant itself.

**Do not set `enforce` yet.** The kit opens no connection as the app role, and the measurements below have not
been run.

## What ships

| Piece | Where | What it does |
|---|---|---|
| `tenantIsolation()`, `membershipIsolation()` (on `users`) | `packages/kit-core/src/db/internal/rls.ts` | the policies: `tenant_id` must equal the transaction's `app.tenant_id`, for reads and writes |
| `platformReadable()`, on `documents` and `chunks` only | the same file | every tenant may read a row with no tenant (the app's own guide). Only the owner connection writes one |
| `RLS_EXCLUDED_TABLES` | the same file | tables without a tenant column, each with its reason |
| `packages/kit-testkit/checks/api/rls-coverage.test.ts` | every gate | fails for a tenant table with no policy, or an untenanted one with no exclusion. It does not prove enforcement |
| the role and grants steps of `pnpm db:migrate` | `packages/kit-tools/src/database/db-roles.ts` | create `rocketflare_app`, which cannot log in, is no superuser and does not bypass RLS; grant it data access; revoke the sign-in tables |
| `withTenantScope(db, tenantId, mode, fn)` | `packages/kit-core/src/db/internal/tenant-scope.ts` | under `enforce`, runs `fn` in a transaction that sets `app.tenant_id` for that transaction only |

The tenant must be set inside a transaction because both deployed paths (Hyperdrive, Neon's pooler) reset a
connection between uses.

## The spike: measure before `enforce`

Run it for the driver the deployment uses, from `wrangler dev --remote` or a deployed preview Worker.

- **`postgres`**: a Neon branch or your own Postgres, and two Hyperdrive configs on the direct host, one for
  the owner and one for `rocketflare_app`
- **`neon`**: the branch's pooled host for both roles. Skip step 2

1. **Correctness.** Send 200 concurrent requests alternating tenants A and B through the transactional path.
   No row crosses. A `select count(*)` with no predicate, inside the transaction, counts only the tenant's
   rows. A query outside any transaction on the app connection returns no rows
2. **Cache leak** (`postgres`). With caching on, tenant A runs `select * from <table>` with no predicate in its
   transaction, then tenant B runs the same statement. If B sees A's rows, the app's Hyperdrive must be created
   with `--caching-disabled`. Repeat with caching off to confirm
3. **Latency.** Compare p50 and p95 of `BEGIN`, `set_config`, one select and `COMMIT` with a bare select, with
   and without the `[placement]` the toml sets
4. **Roles.** Run `pnpm db:migrate` against the branch as the project owner. `pg_roles` shows
   `rolbypassrls = false` for `rocketflare_app`, and the owner still bypasses the policies
5. **Pool.** Hold the transaction open for 2 seconds in 50 concurrent requests, and watch the connection count
   and error rate

**Go** if 1 passes, 2 is safe with caching off, and 3 adds less than about 10 ms at p95. Otherwise leave it
`off`. Record the result in your own documents (`docs/app/`).

## Turning `enforce` on (only after a Go)

1. Open a connection as the app role and hand it to every caller of `withTenantScope`: the kit reads none. Then
   give the Worker its credential, per environment:
   - `postgres`: `pnpm --filter @rocketflare/web exec wrangler hyperdrive create <app>-<env>-app --connection-string="<app role url, direct host>" --caching-disabled`,
     and a `[[hyperdrive]] binding = "HYPERDRIVE_APP"` block in **both** tomls, with a
     `localConnectionString`
   - `neon`: `pnpm --filter @rocketflare/web exec wrangler secret put APP_DATABASE_URL`, with the app role's
     pooled URI
2. Set `APP_DATABASE_URL` in the migration environment (the GitHub Environment secret, and
   `apps/web/.dev.vars` locally). Its user must be `rocketflare_app`. Run `pnpm db:migrate` against each
   database: it gives the role a login with that URL's password
3. Set `TENANT_SCOPE_MODE = "enforce"` in `[vars]`: staging first, leave it there for a while, then production
4. Watch the error rate, the count of SQLSTATE `42501`, p95 and the connection count. **A 404 for a row the
   person should see** is the sign of a legitimate cross-tenant read with no escape hatch
   (`packages/kit-testkit/checks/config/unscoped-allowlist.test.ts` lists the allowed ones)

## Rollback

Set `TENANT_SCOPE_MODE = "off"` and deploy. There is no migration to reverse. Unsetting `APP_DATABASE_URL` does
not take the role's login away.

## After a replant: the app role's old name

Only for an app replanted from 0.x, whose role was `<snake>_app`. `.rocketflare.json` names it in
`replanted.legacyRole`, and each `pnpm db:migrate` settles it before creating anything:

| The server has | What happens |
|---|---|
| only the old role | it is renamed to `rocketflare_app`. Its grants, memberships and policies follow, in every database on that server. An MD5 password is lost, and set again from `APP_DATABASE_URL` |
| only `rocketflare_app` | nothing |
| both | nothing is renamed, and the line counts what each holds. Policies stay on the old role until a migration moves them, so under `enforce` those tables show no rows. Drop the old role by hand, once nothing connects as it |
| neither | `rocketflare_app` is created |

**It refuses, changing nothing, when:**

- the old role is privileged, a system role, or the migration owner
- a session is connected as the old role
- the migration owner lacks `CREATEROLE` with the admin option on the old role (Postgres 16 and later). The
  message gives the statement a superuser runs
- `APP_DATABASE_URL` names the old role: change its user to `rocketflare_app`
- the old role can log in and `APP_DATABASE_URL` does not name `rocketflare_app`. The app is in `enforce`, or has
  its own app-role connection. In this order:
  1. `TENANT_SCOPE_MODE=off`, and deploy
  2. `APP_DATABASE_URL` as `rocketflare_app` in the migration environment, with the same password
  3. `pnpm db:migrate`
  4. The new user in the Worker's app-role connection, and deploy
  5. `enforce` again

**Undo**: `ALTER ROLE rocketflare_app RENAME TO <snake>_app;` as the migration owner. The 0.x code then works
again. **A role belongs to the whole server**: on one that holds several databases, the rename and its undo act
on all of them.
