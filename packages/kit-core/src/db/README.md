# kit-core: db

How the kit opens a database, the driver seam and row-level security. Every kit table is listed in
`TABLES.md`. Queries, migrations and table conventions: `.claude/rules/kit/database.md`. Turning on
enforcement: `docs/RLS.md`. The drivers: `docs/NEON-DRIVER.md`.

## Slices and views

- Each package's tables are one slice, its `schema.ts`. Kit code imports its own slice or a lower
  package's, never the app's barrel, which also holds the app's and the plugins' tables
- A function takes its package's view (`KitDatabase`, `AiDatabase`…); in kit-ai its context's view, or a
  lower one. `asAppDatabase` widens it at the call that hands it to app or plugin code
- A package's fields on `users`, `tenants` and `ai_usage` are a part in its `relations.ts`, never a second
  `relations()` call. `many()` relations to a hub table never go in the hub's file: it must not import
  its dependents
- A `with:` on a view may name only relations declared in table files; one from a `relations.ts` part
  reaches only the app's `Database`
- A fact read once per invocation goes through `internal/request-memo.ts`; reads started together and
  judged in order through `internal/in-order.ts`

## The driver seam

`client.ts` is the only place the `postgres` and `neon` drivers differ: it normalises the difference, and
`packages/kit-testkit/checks/config/driver-results.test.ts` bans what it cannot.

| Banned outside `client.ts` | Use instead |
|---|---|
| a cast, index or `.rows` / `.count` on an `execute()` result | `rows(result)`, `affected(result)` |
| a driver import | `openDatabase(env, schema)` |
| `err.code === '23505'`, `err.constraint_name` | `isUniqueViolation(err, constraint?)`, `pgErrorCode(err)` |
| session state outside a transaction (`SET`, `pg_advisory_lock`, a temp table) | `db.transaction(…)` with `SET LOCAL`, `set_config(…, true)`, `pg_advisory_xact_lock` |
| `LISTEN` / `UNLISTEN` | a job, or the realtime hub |

**A test that fails under one driver is a seam bug: fix `client.ts` or the guard.** Never skip the test or
branch it on the driver. For a new divergence:

1. Reproduce it in `packages/kit-testkit/src/conformance/database.ts` as an equivalence that fails under
   one driver
2. Normalise it in `client.ts`; or, if one driver lacks the capability, ban the pattern in
   `driver-results.test.ts` and add a row above
3. Record it in `docs/NEON-DRIVER.md` §5 (in an app: its own documents)

## Row-level security

RLS ships inert: the policies exist everywhere and nothing connects as the app role, so the tenant
predicate in each query is the isolation and always stays.

- A table with `tenant_id` calls `tenantIsolation('<table>')`. One without is in `RLS_EXCLUDED_TABLES`
  (`internal/rls.ts`) with its reason; if it holds sign-in secrets it is in `RLS_REVOKED_TABLES` too
- Never inline a copy of the predicate (drizzle-kit compares the SQL text), and never `FORCE ROW LEVEL
  SECURITY`: the owner connection must bypass it
- Only `documents` and `chunks` carry `platformReadable()`

## Adding a kit table

1. `<area>/tables/<name>.ts` in the package that owns the concept, with `tenantRef(tenants)`,
   `timestamps()`, indexes led by `tenant_id`, and `tenantIsolation('<name>')`
2. Re-export it from the package's `schema.ts`, and add its row to `TABLES.md`
3. `pnpm db:generate`, read the SQL, `pnpm db:migrate`
4. A contract in `@rocketflare/kit-contracts` if the API exposes it
