---
paths:
  - apps/web/src/db/**
  - apps/web/src/*/db/**
  - apps/web/migrations/**
  - apps/web/drizzle.config.ts
  - packages/kit-tools/src/database/**
  - apps/web/scripts/seed.ts
  - packages/kit-tools/src/seed/**
  - packages/kit-core/src/db/**
  - packages/kit-*/src/**/tables/**
  - packages/kit-*/src/schema.ts
  - packages/kit-*/src/relations.ts
  - packages/kit-*/src/**/database.ts
  - packages/kit-agents/src/supplements.ts
  - apps/web/src/app-schema.ts
  - apps/web/src/plugins/schema.ts
  - packages/plugin-*/src/schema/**
---

# Database Patterns

Drizzle over Postgres, through one of two drivers (`neon` or `postgres`) the code never sees. Opening a
database, the driver seam, the RLS helpers and a kit table's checklist:
`packages/kit-core/src/db/README.md`. The RLS runbook: `docs/RLS.md`.

## Tenant isolation

- **Every query filters by `tenantId` from the auth context**, never from a client-supplied id. RLS
  checks again underneath (`TENANT_SCOPE_MODE`), and is a net for a forgotten predicate, never a reason to leave it out
- **`ctx.db` shows one organisation's rows.** A read that should cross organisations comes back short, with no error:
  wrap it in `asDatabaseOwner(db, db => …)` and say why. Work that has only just proved its organisation (a public
  hook, an inbound email) takes `tenantDatabase(db, tenantId)`
- Every domain table has `tenantId: tenantRef(tenants)`, first in every composite index, and
  `tenantIsolation('<table>')` in its `extraConfig`. A table with no tenant is listed with its
  reason: `RLS_EXCLUDED_TABLES` (kit) or `rlsExcludedTables` (a plugin)
- **Every foreign key carrying `tenant_id` has `onDelete: 'cascade'`**, or `tenant.purge` misses rows.
  To stop a row pointing at another tenant's, use a composite key `(tenant_id, x_id) → t(tenant_id,
  id)`; the target needs `unique(tenant_id, id)`
- Cross-tenant SQL lives in the admin console and the pre-tenant sign-in paths only. Another place
  is a design decision: an entry with a reason in `apps/web/src/kit-checks.ts` (the app) or the
  unit's `unscopedAllowlist`
- A null tenant means a platform row every organisation reads: `documents` and `chunks` only, written
  only by kit-ai's `platform-documents.ts`. Never make another table's tenant nullable
- `users` is global; a person is visible through `tenant_users`, which holds outside people too: a query that
  means colleagues adds `staffOnly(ctx)` (`@rocketflare/kit-sdk/auth`), or `staffOnly(contracts)`
  (`@rocketflare/shared/contracts`) in a service without a context

## Where a table goes

| Whose | File | Exported through |
|---|---|---|
| a domain's | `apps/web/src/<domain>/db/schema.ts` | one line in `apps/web/src/app-schema.ts` |
| a plugin's | `packages/plugin-<id>/src/schema/` | one line in `apps/web/src/plugins/schema.ts` |
| the kit's | `<area>/tables/<name>.ts` in its package | the package's `schema.ts` |

- Never export a table from `apps/web/src/db/schema/index.ts` directly. Kit code never imports that
  barrel, and a file inside a domain or a plugin imports table files directly: the barrel closes a
  cycle
- Table files reach the kit's tables and helpers through `@rocketflare/kit-sdk/schema-symbols` and
  each other relatively: drizzle-kit resolves no tsconfig path
- Prefix a table with its unit's namespace (`example-hr` → `example_*`). Two units declaring one table
  name compile cleanly and then share one table; `pnpm plugin check` fails it
- **`relations()` once per table, for your own tables only.** A second call for a table strips `with:`
  from its results in the types, app-wide, with no run-time error. The app's fields on `users`,
  `tenants` and `ai_usage` go in `apps/web/src/db/schema/relations.ts`

## Conventions

- `id: uuid('id').primaryKey().defaultRandom()`, `...timestamps()` (`timestamptz`), the array form of
  `extraConfig`, `export type X = typeof x.$inferSelect`
- **An index on a sorted column has no `.desc()`**: a plain one serves `desc()` and `asc()`. Drizzle's `.desc()`
  sorts nulls the other way from a query's `desc(column)`, so the list reads every row. A list over a kit
  table that has one orders by `newestFirst(column)` (`@rocketflare/kit-sdk/db`)
- `pgEnum` for a closed set; append values last, because a migration cannot use a value it adds
- `jsonb` is typed with `$type<>()` from a zod schema in the contracts
- **Restrictable rows**: a `visibility` column plus a junction table to `groups`. The column is the
  decision, the rows only the grants: `groups` with no rows means owner and admins only. Never
  infer "restricted" from "has rows": deleting the last group would publish the row
- **One active job per key is a claim row**: `UPDATE … WHERE status IN (…) RETURNING` with a partial
  unique index (`agent_runs` is the model), never a lock or a `Map`. Build the index's status list
  from the exported array. `ACTIVE_RUN_STATUSES` and `CLAIMABLE_RUN_STATUSES` differ on purpose: a
  run parked on a person holds its slot and must not be claimable. Never unify them
- A pre-aggregated table is a plain table, rebuilt: materialised views cannot refresh through the
  pooler. Its grain is a unique constraint, with no surrogate `id` and no foreign key to `users`
- **"Only one of these" is a unique constraint**, never a read before the insert: two requests at once
  both find nothing and both insert. Insert with `onConflictDoNothing` (or catch `isUniqueViolation`) and
  answer with the row that won
- A generated column added to a large table rewrites it under an exclusive lock
- A foreign key to a kit row names the table through `@rocketflare/kit-sdk/schema-symbols`. One to
  `agentRuns` or `documents` is nullable with `onDelete: 'set null'`, and needs that unit in the app. A stored
  file gets its row from `storeUploadedFile`
- `EMBEDDING_DIM` must match the default embeddings model. Another width is a new table and a
  re-embed, never an `ALTER`. Every chunk records its `embedding_model`, or dense search never finds it
- `knowledge_facts` has no grants of its own: every read joins `documents` under
  `visibleDocuments(scope)`

## Queries

- Open a database only through the app's `kit.database` (`c.get('db')`, `ctx.db`); one client per
  request or invocation
- **SQL takes bound parameters** (Drizzle, or the `sql` tag). Never build it from strings
- **Raw results only through `rows()` / `affected()`**, driver errors only through `pgErrorCode()` /
  `isUniqueViolation(err, constraint?)` (`@rocketflare/kit-sdk/db`). The values raw SQL gives are in the
  table below
- **Session state only inside a transaction** (`SET LOCAL`, `set_config(…, true)`,
  `pg_advisory_xact_lock`): outside one it works locally and is gone by the next query deployed. No
  `LISTEN/NOTIFY`, session advisory locks or `PREPARE`
- **Await everything a transaction runs inside its callback**: afterwards a statement on `tx` is refused
  (`EndedTransactionError`). Work in `defer` uses the handle, never `tx`
- `db.transaction` for multi-table writes, kept short: each costs a WebSocket handshake under `neon`
- **Escape a pattern from input**: `containsPattern(q)`, `prefixPattern(q)`, `escapeLike(q)`, never
  `%${q}%`. A vector is `vectorLiteral(v)` through the `sql` tag, cast `::vector`
- A kit package's function takes its package's view (`KitDatabase`, `AiDatabase`…), and
  `asAppDatabase(tx)` hands it to app code, never a cast. App code uses `Database`. A `with:` on a
  view sees only relations declared in table files; one from a `relations.ts` part is typed `never`

**Raw SQL gives the same values under both drivers**, not what postgres.js alone would
(`packages/kit-testkit/checks/driver/driver.test.ts`):

| Value | You get |
|---|---|
| a timestamp | Postgres's text (`'2026-01-02 03:04:05.678+00'`), never a `Date`: parse it where you read it |
| `bigint`, `numeric` | a string |
| `text[]`, `int[]`, `bigint[]`, `jsonb[]` | arrays of strings, numbers, strings, objects |
| date, interval and `numeric` arrays | Postgres's text, unparsed |

## Migrations

1. Edit the table file, then `pnpm db:generate` (a plugin's: `--name plugin-<id>-<version>`)
2. **Read the SQL**, policies included. It is also applied to a scratch database, and the statement
   Postgres refuses is named
3. `pnpm db:migrate`. Tests migrate by themselves

- Without a terminal `db:generate` fails when drizzle-kit has a question (new, or renamed?): run it in one
- drizzle-kit emits a composite foreign key before the unique index it needs: `db:generate` and
  `kit:upgrade` move it after, and the gate's `migration-order` check fails on one left before
  (`pnpm db:generate --reorder` moves it)
- Both end a migration that takes a kit release's new column with the kit's `UPDATE` that fills it
- Never edit an applied migration or `apps/web/migrations/meta/`. Custom SQL or a data fix:
  `pnpm db:generate --custom`, edited before it is applied
- `migrations/meta/` keeps only the newest snapshot. To generate an unapplied migration again, put the
  folder back first, never delete its files by hand (this drops every uncommitted migration):
  `git restore --staged --worktree apps/web/migrations && git clean -f apps/web/migrations`
- When two branches both add a migration, take the
  base branch's whole `migrations/`, then generate yours again (carry over any SQL you wrote by hand)
- **A plugin ships no migration**: the host generates its DDL. Its `migrations/` holds data fragments
- Never rename a plugin's table or column across releases, only expand then contract: drizzle-kit's
  rename prompt stops an unattended install
- A kit package's object that a table file cannot declare (a function, a cross-package constraint) is
  an SQL supplement, run on every migrate, so idempotent
  (`packages/kit-core/src/db/supplements.ts`). Never `SECURITY DEFINER` over a tenant table. To
  retire one, replace it with one that drops the object `IF EXISTS`
- Never write a migration that renames or drops the app role (`docs/RLS.md`, "After a replant")
