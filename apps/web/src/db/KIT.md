# Database access

`client.ts` opens a database (`openDatabase(env, schema)`, one client per request; the app's
`kit.database` hands in the schema, so the client imports no table), `tenant-scope.ts` wraps
tenant-scoped work (`withTenantScope`, `docs/RLS.md`), `schema/` holds the tables (its own
CLAUDE.md). Rules for queries: `.claude/rules/kit/database.md`.

**Schema slices.** Each kit package's tables are one slice, `schema/pkg/{core,ai,agents,mcp}.ts`,
re-exporting the table files that package owns; the barrel `schema/index.ts` composes the slices
with the app's domains, the plugins and `relations.ts`. Kit code (the services, auth, middleware,
the plugin API, the test helpers, the eval kit and the seed scripts) imports tables from its own
package's slice or a lower one, never from `db/schema`, which also holds the app's own tables and
the plugins'. A package's fields on `users`, `tenants` and `ai_usage` are a relation PART
(`pkg/<package>-relations.ts`, core's included) the shell's `relations.ts` spreads, never a second
`relations()` call: that one strips `with:` from the result type without failing at run time
(`tests/api/schema-relations.test.ts`).

**Package views.** `Database` is the app's whole schema; a kit package's code types its handle as
its package's view (`KitDatabase` for kit-core, `AiDatabase`, `AgentsDatabase`, `McpDatabase`,
`schema/pkg/*-database.ts`), which the app's handle, a higher view and a transaction all satisfy
with no cast. kit-ai has one view per context, stacked (`AiSpendDatabase` → `AiInferenceDatabase`
→ `AiKnowledgeDatabase` → `AiDatabase`, each the one below plus its context's table files), because
a kit-ai file may not import a later context's: a function takes its context's view, or a lower
one when it reads less. The one widening back is `asAppDatabase` (`client.ts`), at a call that
hands the view to app or plugin code (a unit hook, a visibility resource, an entity resolver, a
tool builder's context). `withTenantScope` hands `fn` the
caller's own type. A `with:` on a view may name only relations declared by `relations()` calls in
its package's (or a lower package's) table files: the parts in `pkg/*-relations.ts` reach only the
app's `Database`, through the shell's `relations.ts`.

## The driver seam

The app runs on two drivers (`docs/NEON-DRIVER.md`): `postgres` (postgres.js: local, CI,
Hyperdrive) and `neon` (the Neon serverless driver: HTTP per query, a WebSocket pool per
transaction, the deployed default). **App code is driver-agnostic by construction.**
`client.ts` is the ONLY place the drivers differ. Every divergence is either normalised there or
banned everywhere else, and three things hold it:

- **`client.ts` normalises**: a raw result's shape (`rows()`, `affected()`), a raw array's value
  (`ARRAY_PARSERS`, Neon's own parsers applied to postgres.js), a driver error's SQLSTATE
  (`pgErrorCode()`, `isUniqueViolation()`).
- **`tests/config/driver-results.test.ts` bans** (an AST scan over `src/`, installed plugins
  included):

  | Banned outside `client.ts` | Use instead |
  |---|---|
  | a cast, index or `.rows`/`.rowCount`/`.count`/`.length` on an `execute()` result | `rows(result)`, `affected(result)` |
  | a driver import (`postgres`, `@neondatabase/serverless`, `drizzle-orm/postgres-js`, `drizzle-orm/neon-*`) | `openDatabase(env)` |
  | a SQLSTATE read by hand (`err.code === '23505'`, `case '40001':`) | `isUniqueViolation(err)`, `pgErrorCode(err) === '40001'` |
  | session state outside a transaction: a statement `SET`, `set_config(…, false)`, `pg_advisory_lock`, `CREATE TEMP TABLE` | run it inside `db.transaction(…)` / `withTenantScope(…)`, or use the transaction-scoped form (`SET LOCAL`, `set_config(…, true)`, `pg_advisory_xact_lock`) |
  | `LISTEN` / `UNLISTEN` anywhere | a queue job or the `NotificationsHub` DO |

- **`tests/driver/` proves it**: the conformance suite, run by `pnpm test` under BOTH drivers on a
  local target (postgres, then neon through the local proxy) and under neon on a remote Neon
  branch. Each test states one equivalence and passes unchanged under both.

**A test that fails under one driver is a seam bug. Fix `client.ts` or the guard, never the
test.** Never skip it, `skipIf` it, or branch its expectation on the driver.
`tests/config/driver-conformance.test.ts` fails all three.

When you find a new divergence:
1. Reproduce it in the driver's conformance suite (`tests/kit/conformance/database.ts`, run by
   `tests/driver/`) as an equivalence that fails under one driver.
2. Normalise it in `client.ts` so both drivers give the same answer. If it cannot be normalised
   (a capability one driver lacks), add a rule to `driver-results.test.ts` that bans the pattern,
   with the replacement in its message and a row in the table above.
3. Record it in `docs/NEON-DRIVER.md` §5 and add a porting note, because a copy's own code may
   already contain the pattern.

Raw date/time values are Postgres's text under BOTH drivers: drizzle keeps them unparsed so its
column mappers can. Code reading a timestamp from raw SQL parses it itself (`new Date(value)`). The
query builder returns `Date`s under both.
