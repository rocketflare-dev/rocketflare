# kit-core: db

How the kit opens a database, the driver seam and row-level security. Every kit table is listed in
`TABLES.md`. Queries, migrations and table conventions: `.claude/rules/kit/database.md`. Turning on
enforcement: `docs/RLS.md`. Choosing a driver: `docs/DEPLOY.md`, "Database driver".

## Slices and views

- Each package's tables are one slice, its `schema.ts`. Kit code imports its own slice or a lower
  package's, never the app's barrel, which also holds the app's and the plugins' tables
- In kit-ai a function takes its context's view, or a lower one
- A package's fields on `users`, `tenants` and `ai_usage` are a part in its `relations.ts`, never a second
  `relations()` call. `many()` relations to a hub table never go in the hub's file: it must not import
  its dependents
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
| session state outside a transaction, `LISTEN` | `.claude/rules/kit/database.md`, "Queries"; for `LISTEN` a job or the realtime hub |

What each one does:

| | `neon` | `postgres` |
|---|---|---|
| A query | one HTTPS request on a fresh connection | postgres.js, over TCP or Hyperdrive |
| `db.transaction` | a WebSocket pool of one, opened on first use | one of the request's connections |
| URL, the first that is set | `PREVIEW_DATABASE_URL`, `DATABASE_URL` | `PREVIEW_DATABASE_URL`, the `HYPERDRIVE` binding, `DATABASE_URL` |
| With none of them | the config is refused at startup | opening the database fails |

- Under `postgres` a statement in a transaction is one round trip and one outside it is two, on purpose: Hyperdrive's
  read cache would answer the one-trip form (`untypedAsUnknown` in `client.ts`). Never make them alike
- The deployed Worker reads `DATABASE_DRIVER` from the toml (the kit's: `neon`), `pnpm dev` from `.dev.vars`,
  which wins over it, and the tests from `.env.test` (both `postgres`). **A script reads the environment only,
  never a toml**: `pnpm db:migrate:ci` uses postgres.js unless CI sets the variable
- Scripts and test fixtures (`getScriptDatabase`) use a WebSocket pool for everything under `neon`
- `pnpm dev:db:up --neon` puts this checkout's database behind the local proxy, `--postgres` takes it back.
  The proxy opens a Postgres connection per query, so a failure only under heavy parallel load may be its
  own; nothing reads the `neon_control_plane` schema it creates
- **No gate runs under `neon`**: the tests run on one plain Postgres. After a change to `client.ts`, and before
  switching a deployment, run `pnpm test driver` or the whole suite on a throwaway Neon branch
  (`.claude/rules/kit/testing.md`, "Commands", "No Docker")

**A test that fails under one driver is a seam bug: fix `client.ts` or the guard.** Never skip the test or
branch it on the driver. For a new divergence:

1. Reproduce it in `packages/kit-testkit/src/conformance/database.ts` as an equivalence that fails under
   one driver
2. Normalise it in `client.ts`; or, if one driver lacks the capability, ban the pattern in
   `driver-results.test.ts` and add a row above
3. Record a value that differs in the table of `.claude/rules/kit/database.md`, "Queries" (in an app: its own
   guidance)

## Row-level security

On by default when `TENANCY_MODE=multi` (`docs/RLS.md`). `tenantDatabase(db, tenantId)` gives a handle whose every
statement runs as the app role, for one organisation. A request, a tenant's job and an agent run already have one.

- A table with `tenant_id` calls `tenantIsolation('<table>')`. One without is in `RLS_EXCLUDED_TABLES`
  (`internal/rls.ts`) with its reason; if it holds sign-in secrets it is in `RLS_REVOKED_TABLES` too
- Never inline a copy of the predicate (drizzle-kit compares the SQL text), and never `FORCE ROW LEVEL
  SECURITY`: the owner connection must bypass it
- Only `documents` and `chunks` carry `platformReadable()`, and only `users` `formerMemberReadable()`: an organisation keeps
  the names of people who have left it
- Work that crosses organisations on purpose uses `asDatabaseOwner` or `ownerDatabase`, and a comment
  saying why. Forgotten, the rows are missing and nothing fails

## Adding a kit table

1. `<area>/tables/<name>.ts` in the package that owns the concept, with `tenantRef(tenants)`,
   `timestamps()`, indexes led by `tenant_id`, and `tenantIsolation('<name>')`
2. Re-export it from the package's `schema.ts`, and add its row to `TABLES.md`
3. `pnpm db:generate`, read the SQL, `pnpm db:migrate`
4. A contract in `@rocketflare/kit-contracts` if the API exposes it
