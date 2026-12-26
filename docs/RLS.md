# Row-level security

Two things keep organisations apart. **Every query filters by its organisation**, and Postgres row-level security
(RLS) checks again underneath: if a query forgets its filter, Postgres still answers with that organisation's rows only.

| `TENANT_SCOPE_MODE` | What happens |
|---|---|
| not set | `enforce` under `TENANCY_MODE = "multi"`, `off` under `"single"`, where there is no other organisation to keep out |
| `"enforce"` | work done for an organisation runs as the `rocketflare_app` role, which the policies bind |
| `"off"` | everything runs as the tables' owner, which bypasses them. The filter in each query is all there is |

**It does not defend against SQL injection**: injected SQL could name another organisation, or step back to the owner.
It is a net under a forgotten filter, so the filter stays in every query.

## How it works

The Worker keeps its one login, the owner's. `tenantDatabase(db, tenantId)` (`packages/kit-core/src/db/client.ts`) gives a
handle over the same connection whose every statement goes out in a transaction of its own:

```sql
begin; set local role rocketflare_app; set local app.tenant_id = '<id>'; <statement>; commit;
```

Both settings end with the transaction, so nothing is held open across a model call and nothing reaches the pooler's next
borrower. `db.transaction` sets them once, at its start. There is no second password, secret or Hyperdrive config.

| Scoped to its organisation | On the owner's handle |
|---|---|
| a request, once it has signed in; a stream it opens | sign-in, `/auth/*`, a person's own account pages |
| `/mcp`, once the token names the caller | `/api/admin/*` |
| a job whose payload has a `tenantId` | `tenant.purge`, and a sweep over every organisation |
| every step of an agent run | migrations, seeds and scripts |
| an integration's webhook, once it names its organisation | public hooks and inbound email, until their handler scopes itself |
| the end of connecting an integration | `/oauth/*`, the membership check of `/ws`, writing traces, `onTenantCreated` and `onTenantDeleted` |

`asDatabaseOwner(db, fn)` steps past RLS for a statement that crosses organisations by design; `ownerDatabase(db)` gives
the owner's handle outside a transaction. `asTenant(tx, tenantId, fn)` goes the other way: it limits the owner's own transaction to
one organisation while `fn` runs, for a unit's hook in work that crosses organisations. Each use says why in a comment. Scope a handle before you begin a
transaction on it: `tenantDatabase` refuses one the owner has already begun.

The role's own `statement_timeout` and `lock_timeout` apply when something logs in as it, so not to the Worker's
statements.

The policies, the excluded tables and the coverage check: `packages/kit-core/src/db/README.md`, "Row-level security".

## Is it on?

Each request's log line carries `rls: { enabled, scoped }`, and each span `rocketflare.rls.enabled` and
`rocketflare.rls.scoped`: the setting, and whether that work's handle was held to one organisation. Enabled and not scoped is
right for the second column above. On anything else, look at it.

## Turning it on in an app that has `off`

An app made before 1.16 has `TENANT_SCOPE_MODE = "off"` in both tomls, and an upgrade leaves it.

1. Run `pnpm db:migrate` against the environment: it lets the user in `DATABASE_URL` switch to the role. **Before the
   setting**, or every scoped statement fails with `42501`. If the Worker logs in as another user (its Hyperdrive config),
   grant that one too. If the user may not grant it, the command prints what a superuser must run
2. `pnpm test`, with `TENANT_SCOPE_MODE=enforce` in `apps/web/.env.test`
3. Look for reads that cross organisations. **Postgres hides rows without an error**, so one comes back empty instead of
   failing: a list that is too short, a count that is too low, a 404 for a row that exists. Wrap it in `asDatabaseOwner`
4. Delete the line, or set `"enforce"`, in `wrangler.staging.toml`. Leave staging for a while, then do production
5. Watch the error rate, SQLSTATE `42501` and p95

## What has been measured

- **Correctness**, on `postgres` against a local Postgres 17 and on `neon` through its local proxy: no row crosses in 200
  interleaved statements, and a statement with no filter sees one organisation
- **Round trips**, on `postgres` without Hyperdrive, through a connection delayed by 80 ms: no more than the owner's handle takes, for one
  statement, five started together, and a transaction. On `neon` a statement is still one request, and a transaction
  costs one more trip
- **On Cloudflare with Neon**: a two-organisation app on `neon`, Worker and database both in London, Postgres 17. 600
  requests from both organisations, 40 at a time, each with seven unfiltered reads: none saw another organisation's
  rows. Unfiltered updates and deletes touched nothing, and a queued job saw its own organisation only
- **Latency there**, timed in the Worker, 240 of each, median then p95 in ms: one statement 6 / 7 without and 8 / 10
  with; five together 6 / 8 and 10 / 13; a transaction of two statements 14 / 19 and 18 / 25
- **On Cloudflare through Hyperdrive**: the same app on `postgres`, against the same database. The same checks pass, and
  10,869 requests at 50 at a time had no failure and no other organisation's rows
- **Latency there**, 200 of each: one statement 10 / 14 without and 17 / 23 with; five together 12 / 15 and 22 / 26; a
  transaction of two statements 31 / 40 and 34 / 44. Since then a statement in a transaction is sent whole: against a
  database beside the Worker, one scoped statement went from 18 to 9-13 ms, a transaction of three from 46 to 20-30
- **postgres.js 3.4**, which an app may still pin: the same checks pass, but a scoped statement takes one more round trip.
  Move to 4: the Hyperdrive hang that was the reason for the pin is fixed in the kit
- **Hyperdrive's cache**: it never answered a statement inside a transaction, so never a scoped one, even for identical
  text from two organisations with its cache on. Outside one it answers a statement that is named (postgres.js
  `prepare: true`) or sent whole, and a read after a write then came back old. The kit's are neither

## Rollback

Set `TENANT_SCOPE_MODE = "off"` and deploy. There is no migration to reverse.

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
  4. The new user in the app's own app-role connection, if it has one, and deploy
  5. `enforce` again

**Undo**: `ALTER ROLE rocketflare_app RENAME TO <snake>_app;` as the migration owner. The 0.x code then works
again. **A role belongs to the whole server**: on one that holds several databases, the rename and its undo act
on all of them.
