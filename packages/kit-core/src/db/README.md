# kit-core: db

The area guide for `db/`: how the kit opens a database, the driver seam and row-level security.
Every kit table — file, tenant key, row-level security, what it holds — is listed in `TABLES.md`
beside this file. The package's own guide is `../../README.md`. The rules for
queries and migrations, which apply to an app's own tables too: `.claude/rules/kit/database.md`.
The tenant-scope mode and the RLS runbook: `docs/RLS.md`. The two drivers: `docs/NEON-DRIVER.md`. A path starting with `src/` is from kit-core's root; any other path is relative to this folder unless another package is named.

| File | What |
|---|---|
| `client.ts` | `openDatabase(env, schema)`: one client per request or invocation. The app's `kit.database` hands in the schema, so the client imports no table. `Database`, `KitDatabase`, `asAppDatabase`, `rows()`, `affected()`, `pgErrorCode()`, `isUniqueViolation()`, `getScriptDatabase` |
| `internal/tenant-scope.ts` | `withTenantScope`: tenant-scoped work under `TENANT_SCOPE_MODE` (`docs/RLS.md`); its transaction shares the request's memo, cleared if it rolls back |
| `internal/in-order.ts` | reads started together and judged in their gates' order: `inOrder(reads)` (waits for all, throws the first rejection in list order) and `started(promise)` (a read awaited later or never, its rejection marked handled) |
| `internal/request-memo.ts` | the invocation cache: `beginRequestMemo` (the platform's opener, `cloudflareDatabase`, on every client it opens; `databaseMiddleware` too), `rememberForRequest`, `forgetForRequest`, `primeForRequest`, `shareRequestMemo`, `invocationKey` (`<tenantId>:kit:<fact>`): facts read once per invocation on its own client (what is cached and what forgets it: `docs/CONCEPTS.md` §1, "The invocation cache"). A client that began none remembers nothing. An app or a plugin imports remember and forget from `@rocketflare/kit-sdk/db` |
| `internal/rls.ts` | `tenantIsolation()`, `membershipIsolation()`, `platformReadable()`, `RLS_REVOKED_TABLES`, `RLS_EXCLUDED_TABLES` |
| `internal/columns.ts` | the column helpers every table uses: `tenantRef()`, `platformTenantRef()`, `timestamps()`, `RESOURCE_VISIBILITY_VALUES` |
| `internal/like.ts` | `containsPattern` / `prefixPattern` / `escapeLike`: a `LIKE` pattern from input, escaped. An app or a plugin imports them from `@rocketflare/kit-sdk/db` |
| `internal/text.ts` | text helpers for SQL |

An app or a plugin reaches the table helpers through `@rocketflare/kit-sdk/schema-symbols`, never
through these kit-internal modules.

## Schema slices and database views

**Schema slices.** Each kit package's tables are one slice, its `schema.ts` (kit-core's is
`src/schema.ts`), re-exporting the table files the package owns. The app's barrel,
`apps/web/src/db/schema/index.ts`, composes the slices with the app's domains (`app-schema.ts`),
the installed plugins (`plugins/schema.ts`) and `relations.ts`. Kit code (the services, auth,
middleware, the plugin API, the test helpers, the eval kit and the seed scripts) imports tables
from its own package's slice or a lower one, never from the app's barrel, which also holds the
app's own tables and the plugins'. A package's fields on `users`, `tenants` and `ai_usage` are a
relation part (its `relations.ts`, kit-core's included) that the shell's
`apps/web/src/db/schema/relations.ts` spreads, never a second `relations()` call: that one strips
`with:` from the result type without failing at run time
(the kit's own `schema-relations` tests prove the parts).

**Database views.** `Database` is the app's whole schema. A kit package's code types its handle as
its package's view (`KitDatabase` for kit-core, in `client.ts`; `AiDatabase`, `AgentsDatabase`,
`McpDatabase` in each package's `internal/database.ts`), which the app's handle, a higher view and
a transaction all satisfy with no cast. kit-ai has one view per context, stacked (`AiSpendDatabase`
→ `AiInferenceDatabase` → `AiKnowledgeDatabase` → `AiDatabase`, each the one below plus its
context's table files), because a kit-ai file may not import a later context's: a function takes
its context's view, or a lower one when it reads less. The one widening back is `asAppDatabase`
(`client.ts`), at a call that hands the view to app or plugin code (a unit hook, a visibility
resource, an entity resolver, a tool builder's context). `withTenantScope` hands `fn` the caller's
own type. A `with:` on a view may name only relations declared by `relations()` calls in its
package's (or a lower package's) table files: the parts the shell's `relations.ts` spreads reach
only the app's `Database` (`packages/kit-tools/tests/config/kit-with.test.ts`).

## The driver seam

The app runs on two drivers (`docs/NEON-DRIVER.md`): `postgres` (postgres.js: local, CI,
Hyperdrive) and `neon` (the Neon serverless driver: HTTP per query, a WebSocket pool per
transaction, the deployed default). **App code is driver-agnostic by construction.** `client.ts`
is the only place the drivers differ. Every divergence is either normalised there or banned
everywhere else, and three things hold it:

- **`client.ts` normalises**: a raw result's shape (`rows()`, `affected()`), a raw array's value
  (`ARRAY_PARSERS`, Neon's own parsers applied to postgres.js), a driver error's SQLSTATE
  (`pgErrorCode()`, `isUniqueViolation()`).
- **`packages/kit-testkit/checks/config/driver-results.test.ts` bans** (a syntax-tree scan over the app's and
  the packages' source, installed plugins included):

  | Banned outside `client.ts` | Use instead |
  |---|---|
  | a cast, index or `.rows`/`.rowCount`/`.count`/`.length` on an `execute()` result | `rows(result)`, `affected(result)` |
  | a driver import (`postgres`, `@neondatabase/serverless`, `drizzle-orm/postgres-js`, `drizzle-orm/neon-*`) | `openDatabase(env)` |
  | a SQLSTATE read by hand (`err.code === '23505'`, `case '40001':`), or a constraint (`err.constraint_name`) | `isUniqueViolation(err, constraint?)`, `pgErrorCode(err) === '40001'` |
  | session state outside a transaction: a statement `SET`, `set_config(…, false)`, `pg_advisory_lock`, `CREATE TEMP TABLE` | run it inside `db.transaction(…)` / `withTenantScope(…)`, or use the transaction-scoped form (`SET LOCAL`, `set_config(…, true)`, `pg_advisory_xact_lock`) |
  | `LISTEN` / `UNLISTEN` anywhere | a queue job or the `NotificationsHub` Durable Object |

- **Instrumentation is the one sanctioned meeting with a driver's client**: `openDatabase(env,
  schema, { instrument })` hands each driver's own client (postgres.js, neon-http, the Neon pool)
  to the app's hook before drizzle wraps it (`DatabaseInstrumentation`, typed there, so the hook
  needs no driver import). An app's tracing library wraps it at its query function; the
  conformance suite proves a statement in and out of a transaction reaches the hook under both
  drivers. Absent, nothing is wrapped.
- **The driver kit check proves it** (`packages/kit-testkit/checks/driver/`, run in every app):
  the conformance suite, run by `pnpm test` under both drivers on a local target (postgres, then
  neon through the local proxy) where the app runs both, and under neon on a remote Neon branch.
  An app on one driver (both tomls and its tests) skips the second pass with a warning. Each test
  states one equivalence and passes unchanged under both.

**A test that fails under one driver is a seam bug. Fix `client.ts` or the guard, never the
test.** Never skip it, `skipIf` it, or branch its expectation on the driver.
The kit's own driver-conformance guard fails all three in the driver checks,
`packages/kit-testkit/tests/config/conformance-suites-skip-nothing.test.ts` in the suites.

When you find a new divergence:

1. Reproduce it in the driver's conformance suite (`packages/kit-testkit/src/conformance/database.ts`,
   run by the driver kit check) as an equivalence that fails under one driver.
2. Normalise it in `client.ts` so both drivers give the same answer. If it cannot be normalised (a
   capability one driver lacks), add a rule to `driver-results.test.ts` that bans the pattern, with
   the replacement in its message and a row in the table above.
3. Record it in `docs/NEON-DRIVER.md` §5. The kit also records it in its release's porting note,
   because a copy's own code may already contain the pattern; an app records it in its own documents (docs/app/).

Raw date and time values are Postgres's text under both drivers: drizzle keeps them unparsed so
its column mappers can. Code reading a timestamp from raw SQL parses it itself (`new Date(value)`).
The query builder returns `Date`s under both.

## Row-level security

RLS ships inert (`TENANT_SCOPE_MODE=off`; the `rocketflare_app` role is `NOLOGIN`). The policies
still exist in every environment, so enabling enforcement later is a config change, not a
migration. The rls-coverage kit check (`packages/kit-testkit/checks/api/rls-coverage.test.ts`)
reads the live catalogue, so every table does
one of:

1. **Has `tenant_id`**: `tenantIsolation('<table_name>')` in its `extraConfig` array. `tenants`
   itself uses `tenantIsolation('tenants', sql\`id\`)`; `users` uses `membershipIsolation()`.
2. **No `tenant_id`**: listed in `RLS_EXCLUDED_TABLES` (`internal/rls.ts`) with a reason.
   Pre-tenant infrastructure tables (`user_sessions`, `magic_link_tokens`, `oauth_providers`,
   `access_requests`, and kit-mcp's `oauth_clients` and `oauth_requests`) are in
   `RLS_REVOKED_TABLES` as well: `packages/kit-tools/src/database/db-roles.ts` revokes them from the app role
   outright. `feature_flags`, `invitation_send_counters` and `tenant_creation_counters` are
   excluded but not revoked (the app role reads them).

The predicate `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid` is one shared
object; never inline a copy (drizzle-kit diffs the SQL text). No `FORCE ROW LEVEL SECURITY`: the
owner connection (`DATABASE_URL` under `neon`, `HYPERDRIVE` under `postgres`) bypasses policies,
which is what keeps the sign-in paths and rollback working. **The `eq(x.tenantId, …)` predicates
stay**: RLS is defence in depth underneath them. `documents` and `chunks` (kit-ai) also carry
`platformReadable()`, for the platform rows described in `.claude/rules/kit/database.md`.

## Adding a kit table

1. `<area>/tables/<name>.ts` in the package that owns the concept (kit-internal:
   `<area>/internal/tables/<name>.ts`), with `tenantRef()`, `timestamps()`, its indexes and
   `tenantIsolation('<name>')`.
2. Re-export it from the package's `schema.ts`, and add its row to `TABLES.md`.
3. `pnpm db:generate`, read the SQL in `apps/web/migrations/` (policies included), then
   `pnpm db:migrate` (role, then migrate, then grants). Tests run migrations automatically.
4. A zod contract in `@rocketflare/kit-contracts` if the API exposes it.

An app's own table follows the checklist in `.claude/rules/kit/database.md` instead.

## Table conventions

- Primary key `uuid('id').primaryKey().defaultRandom()`. No ULIDs.
- Tenant foreign key `tenantId: tenantRef(tenants)` (`internal/columns.ts`), which is `tenant_id
  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`. The first column of every index on a
  tenant table is `tenant_id`.
- Timestamps `...timestamps()`: `created_at`/`updated_at` as `timestamptz`, never a naive
  `timestamp`.
- `extraConfig` is the array form, `table => [index(...), tenantIsolation('x')]` (required for
  `pgPolicy`).
- Enums with `pgEnum`, exported; `relations()` next to the table; `export type X = typeof
  x.$inferSelect` and `NewX = $inferInsert`.
- `many()` relations to the hub tables `users` and `tenants` live in the package's `relations.ts`
  part, never in the hub table's file: the hubs must not import their dependents, because
  `tenantRef(tenants)` evaluates its argument at module load.
- The schema is identical in `TENANCY_MODE=multi` and `single`: every table keeps `tenant_id`.
