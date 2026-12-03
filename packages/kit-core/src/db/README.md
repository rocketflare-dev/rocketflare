# kit-core: db

The area guide for `db/`: how the kit opens a database, the driver seam, row-level security, and
the registry of every kit table. The package's own guide is `../../README.md`. The rules for
queries and migrations, which apply to an app's own tables too: `.claude/rules/kit/database.md`.
The tenant-scope mode and the RLS runbook: `docs/RLS.md`. The two drivers: `docs/NEON-DRIVER.md`. A path starting with `src/` is from kit-core's root; any other path is relative to this folder unless another package is named.

| File | What |
|---|---|
| `client.ts` | `openDatabase(env, schema)`: one client per request or invocation. The app's `kit.database` hands in the schema, so the client imports no table. `Database`, `KitDatabase`, `asAppDatabase`, `rows()`, `affected()`, `pgErrorCode()`, `isUniqueViolation()`, `getScriptDatabase` |
| `internal/tenant-scope.ts` | `withTenantScope(db, tenantId, fn)`: tenant-scoped work under `TENANT_SCOPE_MODE` (`docs/RLS.md`) |
| `internal/rls.ts` | `tenantIsolation()`, `membershipIsolation()`, `platformReadable()`, `RLS_REVOKED_TABLES`, `RLS_EXCLUDED_TABLES` |
| `internal/columns.ts` | the column helpers every table uses: `tenantRef()`, `platformTenantRef()`, `timestamps()`, `RESOURCE_VISIBILITY_VALUES` |
| `internal/like.ts` | `containsPattern` / `prefixPattern` / `escapeLike`: a `LIKE` pattern from input, escaped. An app or a plugin imports them from `@rocketflare/kit-sdk/db` |
| `internal/text.ts` | text helpers for SQL |

An app or a plugin reaches the table helpers through `@rocketflare/kit-sdk/schema-symbols` (the
old path `@/db/schema/kit` re-exports it), never through these kit-internal modules.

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
(`apps/web/tests/api/schema-relations.test.ts`).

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
only the app's `Database` (`apps/web/tests/config/kit-with.test.ts`).

## The driver seam

The app runs on two drivers (`docs/NEON-DRIVER.md`): `postgres` (postgres.js: local, CI,
Hyperdrive) and `neon` (the Neon serverless driver: HTTP per query, a WebSocket pool per
transaction, the deployed default). **App code is driver-agnostic by construction.** `client.ts`
is the only place the drivers differ. Every divergence is either normalised there or banned
everywhere else, and three things hold it:

- **`client.ts` normalises**: a raw result's shape (`rows()`, `affected()`), a raw array's value
  (`ARRAY_PARSERS`, Neon's own parsers applied to postgres.js), a driver error's SQLSTATE
  (`pgErrorCode()`, `isUniqueViolation()`).
- **`apps/web/tests/config/driver-results.test.ts` bans** (a syntax-tree scan over the app's and
  the packages' source, installed plugins included):

  | Banned outside `client.ts` | Use instead |
  |---|---|
  | a cast, index or `.rows`/`.rowCount`/`.count`/`.length` on an `execute()` result | `rows(result)`, `affected(result)` |
  | a driver import (`postgres`, `@neondatabase/serverless`, `drizzle-orm/postgres-js`, `drizzle-orm/neon-*`) | `openDatabase(env)` |
  | a SQLSTATE read by hand (`err.code === '23505'`, `case '40001':`) | `isUniqueViolation(err)`, `pgErrorCode(err) === '40001'` |
  | session state outside a transaction: a statement `SET`, `set_config(…, false)`, `pg_advisory_lock`, `CREATE TEMP TABLE` | run it inside `db.transaction(…)` / `withTenantScope(…)`, or use the transaction-scoped form (`SET LOCAL`, `set_config(…, true)`, `pg_advisory_xact_lock`) |
  | `LISTEN` / `UNLISTEN` anywhere | a queue job or the `NotificationsHub` Durable Object |

- **`apps/web/tests/driver/` proves it**: the conformance suite, run by `pnpm test` under both
  drivers on a local target (postgres, then neon through the local proxy) and under neon on a
  remote Neon branch. Each test states one equivalence and passes unchanged under both.

**A test that fails under one driver is a seam bug. Fix `client.ts` or the guard, never the
test.** Never skip it, `skipIf` it, or branch its expectation on the driver.
`apps/web/tests/config/driver-conformance.test.ts` fails all three.

When you find a new divergence:

1. Reproduce it in the driver's conformance suite (`apps/web/tests/kit/conformance/database.ts`,
   run by `apps/web/tests/driver/`) as an equivalence that fails under one driver.
2. Normalise it in `client.ts` so both drivers give the same answer. If it cannot be normalised (a
   capability one driver lacks), add a rule to `driver-results.test.ts` that bans the pattern, with
   the replacement in its message and a row in the table above.
3. Record it in `docs/NEON-DRIVER.md` §5 and in the release's upgrade notes, because a copy's own
   code may already contain the pattern.

Raw date and time values are Postgres's text under both drivers: drizzle keeps them unparsed so
its column mappers can. Code reading a timestamp from raw SQL parses it itself (`new Date(value)`).
The query builder returns `Date`s under both.

## Row-level security

RLS ships inert (`TENANT_SCOPE_MODE=off`; the `rocketflare_app` role is `NOLOGIN`). The policies
still exist in every environment, so enabling enforcement later is a config change, not a
migration. `apps/web/tests/api/rls-coverage.test.ts` reads the live catalogue, so every table does
one of:

1. **Has `tenant_id`**: `tenantIsolation('<table_name>')` in its `extraConfig` array. `tenants`
   itself uses `tenantIsolation('tenants', sql\`id\`)`; `users` uses `membershipIsolation()`.
2. **No `tenant_id`**: listed in `RLS_EXCLUDED_TABLES` (`internal/rls.ts`) with a reason.
   Pre-tenant infrastructure tables (`user_sessions`, `magic_link_tokens`, `oauth_providers`,
   `access_requests`, and kit-mcp's `oauth_clients` and `oauth_requests`) are in
   `RLS_REVOKED_TABLES` as well: `apps/web/scripts/db-roles.ts` revokes them from the app role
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
2. Re-export it from the package's `schema.ts`, and add its row to the registry below.
3. `pnpm db:generate`, read the SQL in `apps/web/migrations/` (policies included), then
   `pnpm db:migrate` (role, then migrate, then grants). Tests run migrations automatically.
4. A zod contract in `@rocketflare/kit-contracts` if the API exposes it.

An app's own table follows the checklist in `.claude/rules/kit/database.md` instead.

## The table registry

Every kit table, by the package that owns it. jsonb columns are
`$type<>()`d from `@rocketflare/kit-contracts` (type-only imports). "RLS ✓" means
`tenantIsolation()`; "revoked" means `RLS_REVOKED_TABLES`; "excluded" means `RLS_EXCLUDED_TABLES`
only.

### kit-core

| Table | File | Tenant key | RLS | Notes |
|---|---|---|---|---|
| `users` | `packages/kit-core/src/identity/tables/users.ts` | none (membership) | `membershipIsolation()` | a global person; unique `lower(email)`; `isGlobalAdmin`, `blockedAt`, `emailVerifiedAt` |
| `user_sessions` | `packages/kit-core/src/identity/tables/user-sessions.ts` | none | revoked | `tokenHash` (SHA-256 of the cookie), `selectedTenantId` = the current tenant |
| `oauth_providers` | `packages/kit-core/src/identity/tables/oauth-providers.ts` | none | revoked | unique `(provider, provider_user_id)`; `*Enc` tokens |
| `magic_link_tokens` | `packages/kit-core/src/identity/tables/magic-link-tokens.ts` | none | revoked | keyed by email; `consumedAt` makes it single-use |
| `access_requests` | `packages/kit-core/src/identity/tables/access-requests.ts` | none | revoked | the gated sign-up queue; `status` enum |
| `api_keys` | `packages/kit-core/src/identity/tables/api-keys.ts` | `tenant_id` | ✓ | `keyHash` unique, `keyPrefix`, `scopes[]`, soft `revokedAt` |
| `tenants` | `packages/kit-core/src/org/tables/tenants.ts` | `id` | `tenantIsolation('tenants', sql\`id\`)` | `status` enum, `seedDataCreated`, `lastAccessedAt` |
| `tenant_users` | `packages/kit-core/src/org/internal/tables/tenant-users.ts` | `tenant_id` | ✓ | primary key `(tenant_id, user_id)`; `role` plain text: the app's roles (`contracts.roles.keys`) |
| `team_invitations` | `packages/kit-core/src/org/tables/team-invitations.ts` | `tenant_id` | ✓ | `tokenHash`; partial unique pending `(tenant_id, lower(email))` |
| `tenant_settings` | `packages/kit-core/src/org/tables/tenant-settings.ts` | `tenant_id` (primary key) | ✓ | `timezone`, `notificationsEnabled`, `settings` jsonb |
| `tenant_user_settings` | `packages/kit-core/src/org/tables/tenant-user-settings.ts` | `tenant_id` | ✓ | primary key `(tenant_id, user_id)`; `preferences` jsonb |
| `group_types` | `packages/kit-core/src/org/internal/tables/groups.ts` | `tenant_id` | ✓ | group types ("Department"); unique `(tenant_id, name)` |
| `groups` | `packages/kit-core/src/org/internal/tables/groups.ts` | `tenant_id` | ✓ | `groupTypeId` cascade; unique `(tenant_id, group_type_id, name)`. No `parentId`: a hierarchy without inheritance is a column nothing reads |
| `group_members` | `packages/kit-core/src/org/internal/tables/groups.ts` | `tenant_id` | ✓ | primary key `(group_id, user_id)`, so an add is `onConflictDoNothing`; **composite foreign key `(tenant_id, user_id)` → `tenant_users` cascade**, so losing a membership loses the group memberships in the database, not in service code; index `(tenant_id, user_id)` is the auth context's read |
| `domain_grants` | `packages/kit-core/src/org/tables/domain-grants.ts` | `tenant_id` | ✓ | "group X holds role R in unit D": primary key `(tenant_id, domain, group_id)`, `domain` a unit id with **no foreign key** (units are code; a grant naming an uninstalled unit is inert), `group_id` → `groups` **cascade** (the grant goes with its group, fail-closed), `role` text (`member\|admin`, plain text so widening is no migration), `grantedByUserId` set null. Index `(tenant_id, group_id)` serves the session query's lateral read. Raises a role inside one unit only (`docs/CONCEPTS.md` §1) |
| `domain_settings` | `packages/kit-core/src/org/tables/domain-settings.ts` | `tenant_id` | ✓ | per organisation and unit: primary key `(tenant_id, domain)`, `domain` a unit id with no foreign key, `access` text nullable (`tenant\|groups`; NULL = the unit's declared default), `enabled` boolean NOT NULL default true (the kill switch), `updatedByUserId` set null. No row means open and on. Read in the session query's lateral beside the grants; `auth.domains` comes from it |
| `invitation_send_counters` | `packages/kit-core/src/org/tables/invitation-send-counters.ts` | none | excluded | invitation emails queued per scope (`user:<id>` or `tenant:<id>`) and UTC day, bumped atomically by an upsert; a person's count has no tenant in it, so a new tenant does not reset it. Pruned nightly |
| `tenant_creation_counters` | `packages/kit-core/src/org/tables/tenant-creation-counters.ts` | none | excluded | organisations a person created per UTC day, bumped in the creating transaction; no foreign key to `tenants`, so deleting one does not hand back the allowance. Pruned nightly |
| `notifications` | `packages/kit-core/src/notifications/tables/notifications.ts` | `tenant_id` | ✓ | per user; `readAt`; `data` jsonb |
| `activity_events` | `packages/kit-core/src/activity/internal/tables/activity-events.ts` | `tenant_id` | ✓ | the activity log, and the source the analytics plugin's cubes and fact table read; `(tenant_id, created_at DESC)` |
| `plugin_events` | `packages/kit-core/src/events/internal/tables/plugin-events.ts` | `tenant_id` | ✓ | one row per `ctx.emit`: `name` (`<plugin id>.<name>`), `source` plugin id, `payload` jsonb (validated, may hold personal data, never logged), `idempotencyKey` (partial unique `(tenant_id, name, idempotency_key)`, the dedupe), `dispatchedAt` (every delivery queued), `createdAt`. Index `(tenant_id, created_at)` serves the nightly prune past `EVENTS_RETENTION_DAYS` (7), one `DELETE` across every tenant. Deliveries (`event.deliver` jobs) carry its id only |
| `feature_flags` | `packages/kit-core/src/features/tables/feature-flags.ts` | none | excluded | platform state: `key` is the primary key, a check keeps `rollout_percent` in 0..100. Read the file's header before touching it |
| `tenant_feature_overrides` | `packages/kit-core/src/features/tables/feature-flags.ts` | `tenant_id` | ✓ | ordinary tenant data; deliberately no composite foreign key to `tenant_users`, and its `flag_key` index is not led by `tenant_id` (`.claude/rules/kit/database.md`) |
| `files` | `packages/kit-core/src/files/internal/tables/files.ts` | `tenant_id` | ✓ | the R2 object index: `key` unique (`tenants/<tenant>/<scope>/<uuid>-<name>`), `scope` enum (`avatars`, `uploads`, `documents`, mirroring `FILE_SCOPES` in the contracts), `ownerUserId`, immutable (no `updated_at`) |
| `pending_uploads` | `packages/kit-core/src/files/tables/pending-uploads.ts` | `tenant_id` | ✓ | one direct upload between presign and confirm (`src/files/uploads.ts`): `userId` set null (the row outlives a deleted person, so the prune still deletes the object; a null-user row is neither PUT nor confirmed), `target`, `bucket` (the binding name), `key` unique, `filename`, `contentType`, `sizeBytes` (what the signature promised), `state` jsonb (the target's `prepare` output), `tokenHash` (only for an upload through the Worker's own URL), `confirmedAt` (the compare-and-set claim; a failed confirm clears it), `expiresAt`. Index `(tenant_id, expires_at)`; the nightly `prunePendingUploads` deletes unconfirmed rows with their objects, confirmed ones row only, except a core target's whose key no `files` row records, whose object goes too |
| `ai_spans` | `packages/kit-core/src/observability/tables/ai-spans.ts` | `tenant_id` | ✓ | the local AI trace store, one row per recorded span: `traceId` (32 hex), `spanId` (16 hex), `parentSpanId`, `name`, `kind` (`agent\|llm\|tool\|retrieval\|embedding\|job\|span`), `status` `ok\|error`, `statusMessage`, `startedAt`/`endedAt`/`durationMs`, `runId`/`conversationId`/`userId` **plain uuids, no foreign key** (a deleted run or thread never rewrites its trace; the tenant foreign key is the one cascade), `model`/`provider`/`inputTokens`/`outputTokens`/`toolName`, `attributes` jsonb (never content), `content` jsonb nullable (null unless `OBSERVABILITY_CAPTURE_CONTENT=true`). Unique `(tenant_id, trace_id, span_id)` for `onConflictDoNothing`; indexes `(tenant_id, started_at DESC)` (also the nightly prune), `(tenant_id, run_id)`, `(tenant_id, conversation_id)`. Append-only, written by background flushes: the read (kit-agents' `evals/traces.ts`) is where tenancy is proven |

### kit-ai

| Table | File | Tenant key | RLS | Notes |
|---|---|---|---|---|
| `ai_configs` | `packages/kit-ai/src/models/tables/ai-configs.ts` | `tenant_id` | ✓ | a tenant's AI providers: `scope` chat\|embeddings, `provider` text enum, `label` (unique per tenant and scope, the upsert key), `apiKeyEnc` (AES-GCM, never returned), `thinking` jsonb, partial unique **one default per (tenant, scope)**; only `models/internal/resolve.ts` reads it |
| `agent_models` | `packages/kit-ai/src/models/tables/agent-models.ts` | `tenant_id` | ✓ | a per-agent model assignment: primary key `(tenant_id, prompt_key)`; `aiConfigId` nullable foreign key → `ai_configs` **cascade** (deleting a provider reverts its agents), `model` nullable; a row exists only when overridden (revert = delete); only `models/internal/resolve.ts` reads it |
| `prompt_overrides` | `packages/kit-ai/src/prompts/tables/prompt-overrides.ts` | `tenant_id` | ✓ | primary key `(tenant_id, key)`; a row exists only when a registry prompt is overridden (revert = delete); `updatedByUserId` |
| `ai_usage` | `packages/kit-ai/src/spend/tables/ai-usage.ts` | `tenant_id` | ✓ | one row per generation: `feature`, `provider`, `model`, four token counters, `costMicrocents` nullable bigint, `agentRunId` nullable foreign key → `agent_runs` **set null** (a kit-agents SQL supplement, `kit-agents/src/supplements.ts`, not declared on the table), written on every row of an agent run by the run's meter (one row per call or decision), `domain` text NOT NULL default `core` (the run's unit, or a unit's own `streamChat`; what a domain's daily cap sums), `at`; append-only; indexes `(tenant_id, at DESC)` and partial `(tenant_id, agent_run_id)` (a run's spend, read before every metered call) |
| `conversations` | `packages/kit-ai/src/chat/tables/conversations.ts` | `tenant_id` | ✓ | chat threads: `userId` is ownership (every read filters tenant and user: another's thread is 404), `provider`/`model` frozen at creation, `lastMessageAt`, `domain` text NOT NULL default `core` (the unit whose chat opened it; narrows nothing), `visibility` text NOT NULL default `tenant` (stamped at creation); index `(tenant_id, user_id, last_message_at DESC)` |
| `messages` | `packages/kit-ai/src/chat/tables/messages.ts` | `tenant_id` | ✓ | chat turns: `role` text enum, `content`, `toolCalls` jsonb, `usage` jsonb, `traceId` (the turn's trace, on the assistant row; `traces show <messageId>` resolves through it); immutable. Index `(conversation_id, created_at)`: a deliberate exception to tenant-first (fetched by thread id after the ownership check) |
| `documents` | `packages/kit-ai/src/knowledge/tables/documents.ts` | `tenant_id` (nullable: platform rows) | ✓ + `platformReadable` | text a tenant indexed for retrieval: `ownerUserId`, `title`, `source`, `contentType` (the original media type), `sizeBytes`, `content` (the indexed text, invisible to the API: the `document.index` job re-reads it; null for an upload until `document.convert` ran), `fileId` → `files` (set null; the uploaded original, scope `documents`), `chunkCount`, `embeddingModel`, `contentHash` (SHA-256 of the normalised text; index `(tenant_id, source, content_hash)`, the unchanged-upsert skip and the plain-ingest dedupe), `status` `pending\|indexed\|failed`, `error`, `origin` `upload\|integration` (a plugin's `ingestDocument` writes `integration`: the fact trust it carries) and `reviewerUserId` set null (who reviews its facts) |
| `document_groups` | `packages/kit-ai/src/knowledge/tables/document-groups.ts` | `tenant_id` | ✓ | which groups a `visibility: 'groups'` document is shared with. Primary key on the pair, both foreign keys cascade. **Grants, never the decision**: `documents.visibility` is |
| `chunks` | `packages/kit-ai/src/knowledge/tables/chunks.ts` | `tenant_id` (nullable: platform rows) | ✓ + `platformReadable` | retrieval units: `documentId` cascade, `seq` (unique per document), `text`, `tokenCount` (a character estimate), `embedding vector(1024)` (`EMBEDDING_DIM`; a new dimension is a new table) and `embeddingModel` (every dense leg filters on it: a row written without one is invisible to dense search); `charStart`/`charEnd` (the exact slice of `documents.content`), `headingPath`, `tableHeader`, `page` (always null today), `context` and `contextModel` (the model-written situating line, `knowledge-context` flag: embedded and indexed, never shown); an **HNSW `vector_cosine_ops`** index; `searchVector`, a generated tsvector (`'english'` = `SEARCH_TEXT_CONFIG`, over context, heading path, table header and text) with a GIN index, never written by the app |
| `knowledge_entities` | `packages/kit-ai/src/knowledge/tables/knowledge-entities.ts` | `tenant_id` | ✓ | staging entities: `type` (a registered entity type), `name`, `aliases text[]`, `promotedType`/`promotedId` (set together on promotion), `mergedInto` self foreign key **set null**, `embedding vector(1024)` nullable and `embeddingModel` (of name and aliases), `possibleMatches` jsonb (non-null = an open "same as …?" item) and `reviewerUserId` set null. Indexes `(tenant_id, type, lower(name))` (not unique: duplicates wait for a merge), GIN `name gin_trgm_ops` (`pg_trgm`), HNSW cosine, partial `(tenant_id, reviewer_user_id) WHERE possible_matches IS NOT NULL`. No trigger: losing its last fact leaves it |
| `knowledge_facts` | `packages/kit-ai/src/knowledge/tables/knowledge-facts.ts` | `tenant_id` | ✓ | one fact from one source: `entityKind` `domain\|staging`, `entityType` and `entityId` text (**no foreign key**: many target tables), `key`, `value` jsonb, `valueText`, `valueRef` text nullable (`<kind>:<type>:<id>` of the entity a `refs` key names: the comparison key), `documentId` **cascade**, `chunkId` **set null** (survives a re-index; `charStart`/`charEnd`/`quote` keep the span), `sourceKind` (`SOURCE_TRUST`), `confidence` real CHECK 0..1, `state` (`FACT_STATES`), `supersededById` self foreign key set null, `conflictsWith uuid[]`, `validFrom`/`validTo`/`observedAt`, `confirmedBy` and `reviewerUserId` → users set null, `visibility` `tenant\|groups\|private` (private reserved). No grants table: read through the document's. Indexes `(tenant_id, entity_kind, entity_type, entity_id)`, `(tenant_id, document_id)`, partial `(tenant_id, reviewer_user_id)` over `OPEN_REVIEW_FACT_STATES` (rendered from the shared list) |
| `knowledge_value_judgements` | `packages/kit-ai/src/knowledge/tables/knowledge-value-judgements.ts` | `tenant_id` | ✓ | a decision model's answer to "do these two values of one entity and key say the same thing?": the entity (`entityKind`/`entityType`/`entityId`, no foreign key), `key`, `valueA` < `valueB` (two `valueKey`s, CHECK), `verdict` `same\|compatible\|different`, `confidence` CHECK 0..1, `method` (`DECISION_METHODS`), `model`. Unique over `(tenant_id, entity_kind, entity_type, entity_id, key, value_a, value_b)`. Read by `decideFactState`'s callers; moved with the facts on merge and promote |

### kit-agents

| Table | File | Tenant key | RLS | Notes |
|---|---|---|---|---|
| `agent_runs` | `packages/kit-agents/src/runs/tables/agent-runs.ts` | `tenant_id` | ✓ | one row per agent run: `agentKey`, `status` text enum `queued\|running\|succeeded\|failed\|cancelled\|awaiting_input`, `input`/`output` jsonb, `error`, `requestedByUserId`, `instanceId` unique (the Workflow instance: it starts as the run id and becomes `<runId>-rN` when a parked run has to be restarted, so it is the latest instance, not the run id), `attempt`, `startedAt`/`finishedAt`, `cancelRequestedAt` (the cooperative cancel flag). `concurrencyKey` = the exclusive slot the run holds (`''` an exclusive agent's tenant-wide one, a caller's `enqueueRun({ concurrencyKey })` key, NULL none: a non-exclusive agent runs freely). **The partial unique `agent_runs_active_exclusive_idx` on `(tenant_id, agent_key, concurrency_key) WHERE status IN ('queued','running','awaiting_input') AND concurrency_key IS NOT NULL` is the exclusive guarantee**; the predicate is `ACTIVE_RUN_STATUSES` rendered from the shared list, because a run parked on a person is still the active run for that agent. `batchId` = the `POST /runs/batch` call (partial index `(tenant_id, batch_id)`); `(tenant_id, status)` serves the active-run cap. The claim is `UPDATE … WHERE status IN (queued, running) RETURNING` (`CLAIMABLE_RUN_STATUSES`, deliberately narrower). `checkpoint` jsonb = the tool loop's resume point for a retried step, cleared by every terminal settle and untyped on purpose; `traceId` = `traceIdForRun(id)`, written at enqueue (which is why `enqueueRun` mints the id instead of the column default). `triggerEvent`/`triggerEventId` = the plugin event that started the run, a plain uuid with no foreign key (the event row is pruned first). `inputFromRequester` boolean = a person submitted `input` through the API, so its URLs are `ToolCtx.requesterUrls`. `agentVersion` (the `meta.version` the run last ran under), `workerVersionId` (the deployment id), `parentRunId` self foreign key **cascade** (a `ctx.spawn` child; partial index), `budget` jsonb `{ maxTokens?, maxCostUsd? }` (a child's share of its parent's remainder; NULL = the agent's own). `domain` NOT NULL default `core` = the unit that owns the agent, stamped at enqueue; an admin of that unit sees the run (`runs/visibility.ts`); `visibility` NOT NULL default `tenant` = `groups` when the unit was restricted to groups at enqueue, never re-derived |
| `agent_run_turns` | `packages/kit-agents/src/runtime/tables/agent-run-turns.ts` | `tenant_id` | ✓ | the tool loop's journal (`ctx.journal`): `runId` cascade, `loop_key`, `turn`, `role` (`model`\|`tool`), `tool_call_id`/`tool_name`, `status` (`started`\|`settled`; `started` only for a `sideEffects` handler in flight), `content` jsonb, `request_hash`/`system_hash` (model rows). Partial unique `(run_id, loop_key, turn) WHERE role='model'` (upserted: a re-asked turn replaces itself) and `(run_id, loop_key, tool_call_id) WHERE role='tool'`. Outlives the settle; pruned nightly `AGENT_TRANSCRIPT_RETENTION_DAYS` after the run settled. Internal: no route reads it, replay does |
| `agent_run_effects` | `packages/kit-agents/src/runtime/tables/agent-run-effects.ts` | `tenant_id` | ✓ | the durable-effect ledger: `runId` cascade, `key`, `result` jsonb, `at`. **Unique `(run_id, key)` is the once-per-run guarantee** behind `ctx.once`: a database constraint, not a memory map |
| `agent_run_decisions` | `packages/kit-agents/src/runtime/tables/agent-run-decisions.ts` | `tenant_id` | ✓ | every `ctx.decide` call: `runId` cascade, `key` (**the idempotency key: a re-entered `run()` replays the recorded answer**), `provider`, `method` (`typesafe\|llm_self_report`), `model`, `request` jsonb, `answers` jsonb, `usage` jsonb, `questions_hash` (the policy fingerprint), `latency_ms`. Unique `(run_id, key)`; indexes `(tenant_id, created_at DESC)`, `(tenant_id, questions_hash)` |
| `agent_run_events` | `packages/kit-agents/src/runs/tables/agent-run-events.ts` | `tenant_id` | ✓ | the append-only progress log: `runId` cascade, per-run `seq` (unique `(run_id, seq)`), `type` `step\|tool.start\|tool.end\|text\|status\|error`, `data` jsonb, `at`. The database is the truth; the hub carries an `entity.changed {entity:'agent-run'}` nudge |
| `agent_run_artifacts` | `packages/kit-agents/src/runs/tables/agent-run-artifacts.ts` | `tenant_id` | ✓ | what a run produced: `runId` cascade, `key` (**the upsert key: a redraft replaces itself**), `kind` (`document\|file\|markdown\|table\|json`, a real column so `(tenant_id, kind)` can index it), `title`, `description`, `data` jsonb (`document`/`file` carry ids, never content). Unique `(run_id, key)`. A table and not an event type because an artifact is mutable, queryable across runs and outlives the run |
| `agent_run_interrupts` | `packages/kit-agents/src/interrupts/tables/agent-run-interrupts.ts` | `tenant_id` | ✓ | asks: `id` **is the AG-UI `Interrupt.id`**, `runId` cascade, `key`, `kind` (`approval\|choice\|input\|form`), `reason`, `message`, `toolCallId`, `responseSchema` jsonb, `spec` jsonb, `status` (`pending\|resolved\|cancelled\|expired`), `payload` jsonb (validated by `interruptPayloadSchema(spec)`), `expiresAt`, `resolvedAt`, `resolvedByUserId` set null; `assigneeUserIds`/`assigneeGroupIds` uuid[] (denormalised from `spec.assignees`, no foreign key), `remindAt`/`remindedAt` (a partial index serves the reminder sweep). **Unique `(run_id, key)` is the idempotency**: a re-entered `execute` finds the first ask's answer, never a second question. Indexes `(tenant_id, status, created_at DESC)` (the inbox) and `(tenant_id, run_id)` |
| `audit_events` | `packages/kit-agents/src/governance/tables/audit-events.ts` | `tenant_id` | ✓ | the agent audit record: `type` (`AUDIT_EVENT_TYPES`), `actorUserId`/`runId` **plain uuids, no foreign key** (it outlives the transcript, the run and the account; the tenant cascade is the one way out), `agentKey`, `domain`, `data` jsonb (digests of tool arguments and results unless `AGENT_AUDIT_FULL_ARGS`; never a credential), `dedupeKey` (unique `(tenant_id, dedupe_key)`: a retried write is a no-op), `at`. Indexes `(tenant_id, at, id)` (the export's keyset and the nightly prune past `AGENT_AUDIT_RETENTION_DAYS`) and `(tenant_id, run_id)`. Written by `governance/audit.ts` only |
| `budget_overrides` | `packages/kit-agents/src/budgets/tables/budget-overrides.ts` | `tenant_id` | ✓ | a tenant admin lowering one agent's or one unit's caps: primary key `(tenant_id, scope, key)`, `scope` `agent\|domain`, `key` the agent key or unit id with no foreign key, `dailyCostMicrocents` and `maxActiveRuns`, each nullable, `updatedByUserId` set null. The chain takes the lower of code and override (`budgets/budgets.ts`) |
| `ai_feedback` | `packages/kit-agents/src/evals/tables/ai-feedback.ts` | `tenant_id` | ✓ | thumbs on AI answers: `target` `message\|agent_run`, `targetId` **plain uuid, no foreign key** (it points at one of two tables, and deleting a thread must not rewrite the promotion queue), `rating` `1\|-1`, `comment`, `userId` → `users` set null, `traceId` copied from the rated row. Unique `(tenant_id, target, target_id, user_id)`: voting again is an upsert, withdrawing a delete. Written by `evals/feedback.ts`, which proves the rater can read the target |

### kit-mcp

| Table | File | Tenant key | RLS | Notes |
|---|---|---|---|---|
| `mcp_settings` | `packages/kit-mcp/src/tables/mcp.ts` | `tenant_id` (primary key) | ✓ | one row per organisation, absent = the defaults (off, `read_only`, `everyone`): `enabled`, `exposure`, `exposedTools text[]`, `connectPolicy`, `connectGroupIds uuid[]` (no foreign key: checked in the service), `updatedByUserId` set null |
| `mcp_grants` | `packages/kit-mcp/src/tables/mcp.ts` | `tenant_id` | ✓ | one MCP client connection: `userId` cascade, `clientId` (the client's metadata document URL), `scopes text[]` (`mcp:read`/`mcp:write`), `resource` (the exact `/mcp` or `/mcp/t/<slug>` URL it is for), `lastUsedAt` (idle lapse, `MCP_GRANT_IDLE_DAYS`), `expiresAt` (absolute, `MCP_GRANT_MAX_DAYS`), `revokedAt`/`revokedByUserId`/`revokeReason`. Kept after expiry (the call log names it) |
| `mcp_tokens` | `packages/kit-mcp/src/tables/mcp.ts` | `tenant_id` | ✓ | an access (`mcpat_`, 1 h) or refresh (`mcprt_`) token of a grant (cascade): `kind`, `tokenHash` unique (SHA-256, plaintext never stored), `expiresAt`, `rotatedFrom`, `usedAt`, `successorSealed` (a spent refresh token's successor pair, sealed under a key derived from the spent token's plaintext: the 30 s retry grace; cleared after it). Expired rows dropped by the nightly `runPruneMcp` |
| `mcp_tool_calls` | `packages/kit-mcp/src/tables/mcp.ts` | `tenant_id` | ✓ | the MCP call log: `userId`/`grantId` set null, `clientId`, `tool`, `outcome` (`ok\|error\|rate_limited\|denied`), `code`, `durationMs`, `costMicrocents` (null for now). **Never arguments or results.** Kept `MCP_CALL_RETENTION_DAYS` |
| `oauth_clients` | `packages/kit-mcp/src/tables/oauth.ts` | none | revoked | a cache of each MCP client's metadata document, keyed by `client_id` (its https URL): name, `redirect_uris`, logo, `fetched_at` (refetched after 24 h) |
| `oauth_requests` | `packages/kit-mcp/src/tables/oauth.ts` | none | revoked | one authorisation request: pending 10 minutes, then the code (`codeHash` unique, 60 s, single-use through `consumedAt`), bound to the client, redirect, PKCE challenge, resource, `userId` and `grantId` (cascade). Swept nightly by `runPruneMcp` |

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
