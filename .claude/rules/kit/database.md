---
paths:
  - apps/web/src/db/**
  - apps/web/migrations/**
  - apps/web/drizzle.config.ts
  - apps/web/scripts/migrate.ts
  - apps/web/scripts/db-roles.ts
  - apps/web/scripts/seed.ts
  - apps/web/scripts/lib/seed.ts
---

# Database Patterns

Drizzle ORM over PostgreSQL (Neon or any Postgres deployed, Docker locally). **Two drivers (D35):**
the Neon serverless driver (`DATABASE_DRIVER=neon`) or `postgres.js` (`postgres`, through
Hyperdrive), chosen per deployment. Never add `pg`. **No driver import outside
`apps/web/src/db/client.ts` and `apps/web/scripts/lib/sql.ts`** (+ `migrate.ts`'s migrators) —
`tests/config/driver-results.test.ts` fails one in `src/`. All domain data is tenant-scoped.

## Tenant isolation (the invariant)

- Every domain table has `tenantId` via `tenantRef()` (`apps/web/src/db/schema/_helpers.ts`) — `uuid`, FK to
  `tenants.id`, `onDelete: 'cascade'`, and it comes FIRST in every composite index
- To make a row unable to point at another tenant's row, reference it with a composite FK
  `(tenant_id, x_id) → t(tenant_id, id)` (the target needs `unique(tenant_id, id)`), and give it
  `onDelete: 'cascade'` too: EVERY foreign key carrying `tenant_id` must cascade, so `tenant.purge`
  reaches every row — a reference with no `onDelete` is NO ACTION, which `schema-invariants.test.ts` fails
- Every query filters by `tenantId` from the auth context (`withAuthAndDb`), never from a client-
  supplied id. This predicate is what keeps the `(tenant_id, …)` indexes selective; it never goes away
- Cross-tenant SQL lives in exactly two places: `apps/web/src/api/routes/admin.ts` (behind
  `globalAdminMiddleware`) and the pre-tenant auth path (`middleware/auth.ts`, `api/auth/*`, `routes/auth/*`,
  invite accept). `apps/web/tests/config/unscoped-allowlist.test.ts` pins the exceptions — it fails when
  any function queries a `tenant_id` table without naming a tenant — so adding one is a design
  decision (an entry there, with a reason, and a line in the PR), not a refactor
- `users` is global (a person belongs to many tenants); visibility is through `tenant_users`
- `TENANCY_MODE=single` changes nothing here: the schema is identical in both modes (D25)
- **Platform rows** are the one sanctioned null tenant: `documents` and `chunks` use
  `platformTenantRef()` (nullable) instead of `tenantRef()`, and a row with `tenant_id` NULL is the
  app describing itself, readable by EVERY tenant. Never give another table a nullable tenant
  without the same review. A CHECK makes a platform document carry `source` + `external_id`
  (`documents_platform_source_external_uq` is their identity), and only
  `services/ai/platform-documents.ts` writes them, on the owner connection, from a job or cron.
  Every tenant read keeps `tenant_id = $t`; platform rows are reached only by `tenant_id IS NULL
  AND source = ANY(…)` in `searchChunks`. Code reading `DocumentRow.tenantId` gets
  `string | null`; `documentTenantId(row)` is the narrowing that throws on a platform row

## Row-level security — shipped inert (D1, docs/RLS.md)

Every table with a `tenantId` MUST include `tenantIsolation('<table>')` in its `extraConfig`; a table
without one goes in `RLS_EXCLUDED_TABLES` (`apps/web/src/db/schema/rls.ts`) with the reason.
`apps/web/tests/api/rls-coverage.test.ts` fails CI either way until you do. `documents` and
`chunks` also carry `platformReadable('<table>')`, a second permissive policy `FOR SELECT … USING
(tenant_id IS NULL)` with no `WITH CHECK`. Policies OR, so a scoped read sees its tenant's rows plus
the platform rows, and writes stay under `tenantIsolation` alone, whose `WITH CHECK` refuses a
null tenant. `rls-coverage` pins the pair and the exact table list: a new platform-readable table
is a design decision. The policies are `FOR ALL TO
rocketflare_app` with `USING` and `WITH CHECK` on `tenant_id = nullif(current_setting('app.tenant_id',
true), '')::uuid`. `apps/web/scripts/db-roles.ts` creates `rocketflare_app` `NOLOGIN` via SQL (never a
`neon_superuser`), so policies resolve while nothing can connect as the role.

`TENANT_SCOPE_MODE`: `off` (default — `withTenantScope(db, tenantId, fn)` is `fn(db)`) · `enforce`
(`db.transaction` + `set_config('app.tenant_id', $1, true)` — over the WebSocket pool under `neon`
— on an app-role connection that is not wired yet: `HYPERDRIVE_APP` under `postgres`,
`APP_DATABASE_URL` under `neon`; needs the spike in docs/RLS.md to pass first). Threat model stated honestly: RLS catches a **forgotten
predicate**, not SQL injection — the app role can `set_config` itself.

## Schema conventions

- One file per table in `apps/web/src/db/schema/`, re-exported by its kit package's slice
  (`pkg/{core,ai,agents,mcp}.ts`), which `index.ts` composes (drizzle-kit reads `index.ts`). Kit code
  imports tables from its package's slice or a lower one, never from `@/db/schema`
  (`apps/web/src/db/CLAUDE.md`)
- `id: uuid('id').primaryKey().defaultRandom()`; `...timestamps()` gives `createdAt`/`updatedAt` as
  `timestamptz` — never bare `timestamp`
- `pgEnum` for closed sets; append values last (a migration cannot USE an enum value it adds)
- `jsonb` for flexible metadata, typed with `$type<>()` from a `@rocketflare/shared` zod schema. The one
  one exception is a PLUGIN's column typed from the plugin's own dependency: the analytics plugin's
  `analytics_pages.config` is `$type<DashboardConfig>()` from `drizzle-cube/client` (type-only
  import), because shared may import only zod, so its `dashboardConfigSchema` is loose and the
  precise type lives on the web side (D19, D31)
- `relations()` for type-safe joins; no polymorphic FKs
- Encrypted-at-rest columns (`oauth_providers.access_token`, `ai_configs.credentials`) are `text`
  written only through `token-crypto.ts`
- pgvector (D18): `chunks.embedding` is `vector('embedding', { dimensions: EMBEDDING_DIM })` with
  `EMBEDDING_DIM` imported from `@rocketflare/shared/ai/config` (1024 — the native width of the default
  embeddings model `@cf/baai/bge-m3`; the `openai*` adapters request `dimensions: 1024` so every
  provider fits the column). **The constant must match the model the default resolver picks**; a
  different width is a NEW table (or a fresh migration on an empty table), never an `ALTER`, and every
  existing chunk must be re-embedded (`documents.content` is kept for exactly that). ANN index:
  `index('chunks_embedding_idx').using('hnsw', table.embedding.op('vector_cosine_ops'))` — cosine,
  matching the `<=>` operator `services/ai/retrieval.ts` orders by; the tenant predicate still comes
  first in every query and in every btree index. The `vector` extension is created by
  `apps/web/scripts/migrate.ts` (`CREATE EXTENSION IF NOT EXISTS vector`) before the migrations run,
  not by a migration file (`pg_trgm` likewise — the trigram index on `knowledge_entities.name`;
  migration 0028 also creates it). Every chunk records its `embedding_model`, and each dense leg filters on
  the query vector's model — a chunk row written without one is invisible to dense search. Lexical
  search reads `chunks.search_vector`, a GENERATED tsvector (context + heading path + table header + text) with
  a GIN index; its `'english'` literal must equal `SEARCH_TEXT_CONFIG` (`retrieval.ts`), which
  `tests/config/search-text-config.test.ts` pins. `chunks.text` is an exact slice of
  `documents.content` at `[char_start, char_end)` — chunk through `chunkText`, never by hand
- **Generated columns** (`chunks.search_vector`): declared with `.generatedAlwaysAs(sql…)`,
  never written by the app. Adding one to an existing table rewrites the whole table under an
  exclusive lock — above about 1M rows that migration needs a maintenance window
- **Knowledge facts (D43)**: `knowledge_facts.entity_id` is text with **no FK** (it names a
  staging entity or a row of any registered domain table), so nothing cascades from the entity;
  `document_id` cascades and `chunk_id` is set null (a re-index keeps the fact's span and quote).
  A fact has no grants of its own: every read joins `documents` under `visibleDocuments(scope)`.
  `knowledge_entities.name` has a GIN `gin_trgm_ops` index (`pg_trgm`, above)
- Query vectors are parameters: `vectorLiteral(v)` (`[0.1,0.2,…]`) interpolated through the drizzle
  `sql` tag and cast `::vector` — never string-concatenate a query; `embedding` values are inserted as
  `number[]` through drizzle
- **Fact tables (D19)** are the ANALYTICS PLUGIN's now, and so is every rule about them
  (`apps/web/src/plugins/analytics/services/fact-tables/CLAUDE.md` once it is installed). The shape
  is worth knowing anyway, because it is what any pre-aggregated table should look like:
  `tenantRef()` first, the grain columns, the measures, then
  `factRefreshedAt: timestamp('fact_refreshed_at', { withTimezone: true }).notNull().defaultNow()`
  and `tenantIsolation('<table>')`. **No surrogate `id`, no `timestamps()`** (the grain IS the key),
  and no FK to a table whose rows may vanish (`users`): a refresh must never fail because an actor
  was deleted. The grain is a `unique('<table>_grain').on(...)` constraint, `.nullsNotDistinct()`
  when a grain column is nullable (`UNIQUE NULLS NOT DISTINCT`, Postgres 15+). First index column is
  `tenant_id`, as everywhere. Rows are derived data — rebuilt, never hand-migrated.
- **Visibility (D29)**: a resource people may restrict carries a `visibility` text column
  (`RESOURCE_VISIBILITY_VALUES` in `_helpers.ts`, `tenant | groups`, default `tenant`) PLUS its own
  junction table to `groups` (`document_groups`, and a plugin's own — the analytics plugin's
  `analytics_page_groups`: `tenantRef()` first, PK on
  the pair, both FKs cascade, index `(tenant_id, group_id)`). **The column is the decision and the
  rows are only the grants** — `groups` with zero rows means owner-and-admins-only, which is what
  deleting the last group must leave. Never infer "restricted" from "has rows": that turns the same
  delete into a silent publish. `group_members` shows the other half of the pattern — a composite FK
  `(tenant_id, user_id) → tenant_users` with cascade, so losing a membership loses the group
  memberships in the DATABASE rather than in service code
- **Feature flags (D30)** are two tables with different shapes on purpose. `feature_flags` is
  PLATFORM state — `key` is the primary key (no surrogate `id`: the key is the identity in every
  consumer, so a uuid beside it is a second identity nobody uses), a `check` keeps
  `rollout_percent` in 0..100, and it has no `tenant_id`, so it is listed in `RLS_EXCLUDED_TABLES`
  (excluded, NOT revoked — the app role reads it every request). `tenant_feature_overrides` is
  ordinary tenant data: `tenantRef()` first, PK on the pair, `tenantIsolation()`. Two things not to
  "fix": it carries **no composite FK to `tenant_users`** (unlike `group_members` — the person
  setting an override is a global admin who is almost never a member of that tenant, so the FK would
  reject every write), and its `flag_key` index is **not led by `tenant_id`**, because the one query
  it serves is cross-tenant by design behind `globalAdminMiddleware`
- Per-call rows: `ai_usage` (append-only, `(tenant_id, at DESC)`), `ai_spans` (D32 — append-only trace store, unique `(tenant_id, trace_id, span_id)` for `onConflictDoNothing`, `run_id`/`conversation_id`/`user_id` plain uuids with NO foreign key so deleting a run never rewrites its trace; pruned nightly per tenant), `agent_run_events` (`(run_id, seq)`
  unique, numbering continues across attempts). Concurrency is a claim row, never a lock:
  `agent_runs` `UPDATE … WHERE status IN ('queued','running') RETURNING` plus the partial unique index
  `agent_runs_active_exclusive_idx` on `(tenant_id, agent_key, concurrency_key)` over active rows
  with a key (`''` the tenant-wide slot, a caller's key one per key, NULL no slot) — the pattern
  for any "one active job per key" need ("one run EVER per key" is `enqueueRun({ idempotencyKey })`,
  which derives the run id from it — the primary key is that gate, no column needed). The predicate reads a COLUMN, never the code: a deploy that
  flips an agent's exclusivity must not change which in-flight rows the index covers (D39)
- **The predicate is the guarantee, so it is written once and rendered.** `agent_runs` is the worked
  example. Its exclusive index covers `ACTIVE_RUN_STATUSES` (`queued`, `running`, `awaiting_input` —
  a run parked on a human still holds the slot), and the SQL literal list in `extraConfig` is BUILT
  from that exported array rather than typed out, because an index whose SQL and whose TypeScript
  disagree about what "active" means is a bug no test can see. The claim above reads a deliberately
  narrower `CLAIMABLE_RUN_STATUSES` (`queued`, `running`): a parked run must hold the slot and must
  NOT be claimable, or answering it and a stray step retry would both run it. `finishStep` keeps a
  third, inline list for its "still active at the end → fail it" backstop — widening THAT one turns
  every legitimately parked run into a `failed` row. Three lists, three jobs; do not unify them
- **`agent_run_interrupts`** is the HITL question (issue #17): `tenantRef()` first, `UNIQUE (run_id,
  key)` — the idempotency that makes a re-entered agent find the ANSWER instead of asking again —
  a typed `spec` jsonb, `(tenant_id, status, created_at DESC)` for the tenant-wide inbox, and a
  status that only ever moves out of `pending` by **compare-and-set**, which is what makes two
  people answering at once one 200 and one 409 rather than a lost decision.
  **`agent_run_artifacts`** is what a run produced: `UNIQUE (run_id, key)` too, but there it is the
  UPSERT key, so a redrafted artifact replaces itself. A steering note is deliberately NOT a table —
  it is immutable, positional and per-run, so it is an `agent_run_events` row, and its once-only
  delivery cursor is the existing `agent_run_effects` ledger. Decide which of those three shapes a
  new concept is before you reach for a migration

## Connection

- `apps/web/src/db/client.ts`: `openDatabase(env, schema) → { db, close }` — the ONLY way the Worker
  opens a database (middleware, `streamDatabase`, queue consumer, cron, workflow steps, the span
  store), always through the app's `kit.database(env, config)`, which hands in the barrel: the
  client imports no table. `env` is `{ ...config, poolerUrl }` (`DatabaseEnv`; the Cloudflare opener,
  `cloudflareDatabaseEnv`, fills `poolerUrl` from `HYPERDRIVE` — the seam names no binding). `Database` is
  `PgDatabase<PgQueryResultHKT, …>` over the app's whole schema (registered by `src/env.ts`), the
  base both drivers share. A kit package's function takes its package's VIEW, `KitDatabase<S>`
  (`KitDatabase` for kit-core, `AiDatabase`, `AgentsDatabase`, `McpDatabase` in
  `db/schema/pkg/*-database.ts`; kit-ai's code takes its CONTEXT's view, `AiSpendDatabase`,
  `AiInferenceDatabase`, `AiKnowledgeDatabase` or `AiDatabase`, because a lower context may not
  import a higher one), and its config slice (`CoreConfig`, `AiConfig`…); the app's
  `Database`, a higher view and a `tx` pass to it with no cast, and a transaction opened on a view
  is that view. Handing a view OUTWARD, to code typed against the app's whole schema (a unit hook, a
  visibility resource, a plugin's callback, an agent's `run(ctx)`, a tool builder's context), is `asAppDatabase(tx)` (`asAppConfig(cfg)` for the
  config), never a cast. Carriers keep `Database` (`c.get('db')`, job and task contexts,
  `PluginContext.db`); app code, and a context the kit hands to it, keeps `Database`. The test
  kit, the seed, the eval kit and the platform builders take views and slices too (`createTestUser`
  `KitDatabase`, the MCP fixtures `McpDatabase`), which only widens what they accept: a test passes
  `setupTestDatabase()` as before. On a view a
  `with:` names only a relation its own package (or a lower one) declares in a table file: a
  relation part spread by the shell's `relations.ts` is absent there, and drizzle types the field
  `never` without an error (`tests/config/kit-with.test.ts`)
- Driver: `DATABASE_DRIVER` (`neon | postgres`, missing = `postgres`; `loadConfig` refuses `neon`
  without `DATABASE_URL`). URL: `neon` → `PREVIEW_DATABASE_URL ?? DATABASE_URL` (the pooled Neon URI);
  `postgres` → `PREVIEW_DATABASE_URL ?? poolerUrl ?? DATABASE_URL` (`poolerUrl` = Hyperdrive's
  `connectionString` on Cloudflare)
- `neon` handle: every query over neon-http (one round trip each, no connection held); the first
  `db.transaction` opens a WebSocket `Pool` (max 1) that `close()` ends. `NEON_LOCAL_PROXY` (local
  only) routes both through the proxy in front of the compose Postgres
- `postgres` handle: postgres.js `max: 1`, `prepare: false`, `fetch_types: false` — Hyperdrive is the pool
- One client per request/invocation, opened through the app's `kit.database` (`databaseMiddleware`,
  a queue message, a cron tick, an inbound message; a workflow step still opens its own), closed in
  `finally` — or, where the invocation defers work, through `closeWhenSettled`
  (`platform/deferred.ts`), after every deferred promise has settled. Don't carry
  pool-budget arithmetic into this repo — it is meaningless here
- `db.transaction(tx => …)` for multi-table writes (invite accept, tenant create). Keep them short:
  under `neon` each one costs a WebSocket handshake, under `postgres` Hyperdrive cannot reuse a
  connection mid-transaction
- No `LISTEN/NOTIFY`, advisory locks or `PREPARE` on the request path — neither Hyperdrive nor
  Neon's pooler supports them. Realtime goes through the DO hub; locks go through `operationLock` over
  `platform.locks` (`RATE_LIMIT_KV` on Cloudflare)
- **The driver seam** (`apps/web/src/db/CLAUDE.md`): app code is driver-agnostic, `db/client.ts`
  is the only place `postgres` and `neon` differ, `tests/config/driver-results.test.ts` bans the
  rest, and `tests/driver/` proves it under both drivers in every `pnpm test`. A test that fails
  under one driver is a seam bug — fix `client.ts` or the guard, never skip the test
- **Raw results go through `rows()` / `affected()`** (`@/db/client`, and `@/plugins/api` for a
  plugin). `db.execute(sql\`…\`)` is typed `unknown`: postgres.js returns the rows array (with
  `.count`), Neon `{ rows, rowCount }`. `rows<T>(await db.execute(…))` for the rows,
  `affected(await db.delete(…).where(…))` for an unreturned write's count. Never cast, index or read
  `.rows`/`.count` off a raw result — the guard fails it
- **Raw values read the same under both drivers**: a raw array parses to an array (`client.ts`
  applies Neon's own array parsers to postgres.js), bigint and numeric are strings, and a raw
  timestamp / date / interval is Postgres's TEXT under both (drizzle keeps them unparsed for its
  column mappers) — parse it where you read it (`asDate` in `sessions.ts` / `traces.ts`). The
  query builder returns `Date`s under both
- **Driver errors through `pgErrorCode()` / `isUniqueViolation()`** (`@/db/client`): never
  `err.code === '23505'` — drizzle wraps each driver's error differently. The guard fails it
- **A `LIKE`/`ILIKE` pattern from input goes through `containsPattern` / `prefixPattern`**
  (`api/utils/db/like.ts`), which escape `%`, `_` and `\`: never `%${q}%` by hand, where a typed
  `%` matches every row
- **Session state only inside a transaction**: neon-http runs each query on a fresh connection, so
  a statement `SET`, `set_config(…, false)`, `pg_advisory_lock` or `CREATE TEMP TABLE` outside
  `db.transaction(…)` / `withTenantScope(…)` works locally and is gone by the next query deployed.
  Use the transaction-scoped form (`SET LOCAL`, `set_config(…, true)`, `pg_advisory_xact_lock`).
  The guard fails it
- Scripts (`apps/web/scripts/lib/sql.ts` `openScriptSql`) and test fixtures (`getScriptDatabase(url,
  process.env)`) read `DATABASE_DRIVER` from the ENVIRONMENT only (`.dev.vars` via dotenv, never the
  toml); under `neon` they use the WebSocket pool for everything (`poolOnly`) — one held connection
  instead of an HTTP round trip per query. `db:migrate:ci` is `postgres` unless CI sets the var
- **The local Neon proxy** (compose profile `neon`, `pnpm dev:db:up --neon`, `pnpm web test:db:up:neon`)
  is OUR image `ghcr.io/rocketflare-dev/local-neon-proxy:rf-<n>` (`apps/web/docker/Dockerfile.neon-proxy`):
  our byte-identical mirror of the community `ghcr.io/timowilhelm/local-neon-http-proxy` (Neon's
  open-source proxy + Caddy, CC0) with `apps/web/docker/neon-proxy-start.sh` BAKED IN as the
  entrypoint (one SCRAM round for the local role, no endpoint rate limit, pooled HTTP: ~8 ms a
  query instead of ~70). **Pinned by digest** in BOTH compose files, bumped together, never to a
  tag. Editing the script = rebuild and push (command in the Dockerfile header), then re-pin. Never
  bind-mount it: Colima and remote Docker contexts cannot see a checkout outside `$HOME`, and a
  missing source mounts as an empty directory. Its auth backend opens a fresh TCP connection to
  Postgres per HTTP query, so both compose services set `net.ipv4.tcp_tw_reuse: 1`: without it
  the whole suite under `neon` runs the container out of ports in about a minute, and every query
  answers 500 "Control plane request failed" (a failed `neon` step in `pnpm test` prints the
  proxy's own errors). It creates a
  `neon_control_plane` schema, which nothing reads. If the image goes, build one from Neon's
  `proxy` crate; Neon's own "Neon Local" needs a cloud account

## Migrations

1. Edit `apps/web/src/db/schema/*` → 2. `pnpm db:generate` → 3. **read the SQL** → 4. `pnpm db:migrate`.

`pnpm db:generate` (`scripts/db-generate.ts`) runs `drizzle-kit generate` and, when that wrote a
migration, applies EVERY migration to a scratch database it creates beside the local dev one and
drops — never the dev data, never the test database, never a non-local URL (skipped with a note) —
and names, in plain words, the statement Postgres refused. Not part of the gate. After a hand fix,
`pnpm db:generate --check` runs the check alone.

**drizzle-kit gotcha:** in one migration it can emit a composite `FOREIGN KEY … REFERENCES
t(tenant_id, id)` BEFORE the `UNIQUE (tenant_id, id)` on `t` it depends on ("there is no unique
constraint matching given keys"); move the FK statement after the UNIQUE by hand, before the file
is applied (the scratch check is what catches it).

`db:migrate` = `db-roles --phase=role` → `migrate.ts` → `db-roles --phase=grants`. Role first
because a policy's `TO rocketflare_app` needs the role to exist; grants after because `REVOKE` can only name
tables that exist. Both halves are idempotent. `db:migrate:ci` is the same without dotenv (env from
the GitHub Environment). `apps/web/scripts/migrate.ts` rewrites a Neon `-pooler` host to the direct host so
DDL never hits a pooled backend.

Never hand-edit an applied migration or `apps/web/migrations/meta/`. Custom SQL (an extension, a fact table)
is a generated file edited before it is applied, journal intact.

**SQL supplements**: a constraint a table file cannot declare, because naming its target would
import a higher kit package's table, is kept as SQL beside that package's slice
(`db/schema/pkg/agents-supplements.ts`: the `ai_usage.agent_run_id` foreign key). drizzle-kit never
sees it, so it never generates it nor drops it again; the migration that removed it from the
snapshot runs the supplement instead of the `DROP`, and `tests/api/schema-supplements.test.ts`
proves each one is in the history and in the migrated database.

Tests migrate a throwaway database on 5433 — this checkout's own, `<.env.test db>_<hash>`, created
on first use — from `apps/web/tests/setup.ts` — never Neon (the
conformance pass under `neon` goes through the local proxy on :4433, still that database). The
one exception is `pnpm test` with `TEST_DATABASE_BRANCH` set: a throwaway Neon GATE branch a
sandbox orchestrator names and binds to the URL (`docs/CONCEPTS.md` §4, "Ephemeral test database").

## Plugins (D31) — a plugin's tables

An installed plugin owns tables exactly like the kit's, in `src/plugins/<id>/db/schema/*`:

- **Every table starts with a prefix derived from the plugin's id** — its first hyphen-separated
  segment (`example-feature` → `example_*`, `analytics` → `analytics_*`). A longer prefix is
  welcome, not required. **The prefix is a convention a human picks, not a string the tooling
  derives**: nothing anywhere turns an id into a table name or a table name into an id
  (`plugin remove` reads `schema.tables` verbatim, `archiveSql` quotes them, `rls-coverage` reads
  the catalog), so there is no key to check a shape against. What IS checked is the collision —
  **`pnpm plugin check` fails when two installed plugins declare the same table name**, because a
  table name is the one identifier nothing namespaces for you and nothing else in the kit can see
  it: TS2308 catches a duplicated EXPORT name, and two plugins spelling `pgTable('orders', …)`
  under different symbols compile cleanly, after which drizzle-kit emits DDL for one name twice and
  one `DROP TABLE` takes the other plugin's data
- **One `export * from './<id>/db/schema'` in `apps/web/src/plugins/schema.ts`**, which is
  re-exported by one `export *` line in `db/schema/index.ts` — the one surface `drizzle.config.ts`,
  `kit.database` (the schema the client is handed) and `rls-coverage.test.ts` read. So a plugin table is migrated,
  typed and RLS-checked like any other, and a duplicated export name is a TS2308 error rather than
  a silent shadow
- **`tenantIsolation('<table>')` is as mandatory here as anywhere**; a plugin table with no
  `tenant_id` goes in `ServerPlugin.rlsExcludedTables` with its reason, which `rls-coverage.test.ts`
  unions into `RLS_EXCLUDED_TABLES`. `tenantRef()` first, `(tenant_id, …)` indexes
- **A plugin ships NO migration.** The HOST generates it after the barrel line exists:
  `pnpm db:generate --name plugin-<id>-<version>`, read the SQL, `pnpm db:migrate` — so the DDL is
  numbered in the host's own journal and a plugin can never renumber somebody else's. A plugin's
  `migrations/` directory, if it has one, holds plain-SQL DATA fragments (backfills), never DDL
- **Never rename a plugin's column or table across releases** — expand/contract only. `drizzle-kit`'s
  rename prompt has no non-interactive answer, so a rename stops an unattended install dead
- **`relations()` for the plugin's OWN tables only.** Measured on drizzle-orm 0.45.2: a second
  `relations()` for a core table merges at runtime but not at the type level
  (`ExtractTableRelationsFromSchema` unions the two configs and `BuildRelationResult` keys over
  their intersection), so it silently strips `with:` from that table's query results app-wide. The
  `one()` side on the plugin's own table expresses the FK fully; only the `many()` back-reference
  cannot be contributed. The long form of the measurement is in `apps/web/src/plugins/schema.ts`
- Removing a plugin drops its tables: delete the files and the barrel line, then `pnpm db:generate`
  emits the `DROP TABLE`. Orphaned tables are not a stable state
