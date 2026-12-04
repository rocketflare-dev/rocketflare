---
breaking: false
migrations:
  - "ai_usage.agent_run_id keeps its foreign key to agent_runs: the generated DROP CONSTRAINT is replaced by kit-agents' supplement, which creates it only where missing"
areas: [db, api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit's tables reach `db/schema` through one slice per kit area, every kit file imports tables from its slice, the database client takes the schema it opens, and the `ai_usage` → `agent_runs` key is a supplement; the database is unchanged.

- New `apps/web/src/db/schema/pkg/{core,ai,agents,mcp}.ts`: each re-exports the table files of one area of the kit (core 25, AI 13, agents 10, MCP 2). `files.ts` is core's: avatars and uploads are core, and a knowledge document's original is a `files` row too. `db/schema/index.ts` now re-exports these four, `app-schema`, `plugins/schema` and `relations` instead of every table file; it exports exactly the names it did.
- New `apps/web/src/db/schema/pkg/{core,ai,agents}-relations.ts`: the fields core, AI and agents put on `users` and `tenants`, as functions over drizzle's relation helpers. `db/schema/relations.ts` only spreads them into its `usersRelations` and `tenantsRelations` (and holds any field the app adds); the relations drizzle builds are identical.
- 104 files import their tables from `db/schema/pkg/<area>` rather than `db/schema`: under `services/ai/`, `services/agents/`, `services/knowledge/`, `services/mcp/`, the AI queue handlers, `routes/agui.ts`, `services/{prompts,budgets,evals,feedback,traces}.ts`; the core services, auth, middleware and utils (`api/auth/*`, `routes/ws.ts`, `services/{access,admin,auth,domain-grants,domain-settings,features,groups,home,idp-tenancy,invitations,member-ability,storage,tenants}.ts`, `services/uploads/*`, `api/types.ts`, `middleware/auth.ts`, `utils/db/tenant-helpers.ts`, `utils/routes/route-helpers.ts`); the plugin API's `plugins/api/{auth,db,identity}.ts` and `plugins/types.ts`; the test helpers `tests/helpers/{auth,knowledge-facts,mcp,oauth}.ts` and `packages/kit-testkit/src/unit.ts`; the eval kit `apps/evals/kit/*`; and the scripts `scripts/{seed,agent-replay}.ts`, `packages/kit-tools/src/seed/seed-features.ts`. Nothing else changed in them. `services/ai/ingest.ts` now takes `files` from `pkg/core`.
- `ai_usage.agent_run_id` no longer declares `.references(() => agentRuns.id)`, and `aiUsageRelations` moved from `ai-usage.ts` to `relations.ts`, composed from `aiUsageOwnRelations` (`tenant`, `user`) and kit-agents' `agentsAiUsageRelations` (`agentRun`). The foreign key itself stays, same name and `ON DELETE SET NULL`: it is now kit-agents' SQL supplement, `AGENTS_SQL_SUPPLEMENTS` in the new `packages/kit-agents/src/supplements.ts`, which the kit's migration `0046_kit-ai-usage-run-fk.sql` runs in place of the `DROP CONSTRAINT` drizzle-kit generates. It creates the constraint only where it is missing, so an existing database is not touched.
- The plugin API is unchanged: `@/db/schema/kit` exports the same names, and no plugin imports any other `db/schema` path.
- `db/client.ts` imports no table: `openDatabase(env, schema, options?)`, `createDatabase(url, schema, options?)`, `createNeonDatabase(url, schema, options?)`, `getScriptDatabase(url, env, schema, max?)` and `cloudflareDatabase(env, config, schema)` take the schema, and the app's `kit.database` passes its barrel. `Database` is still drizzle's database over the app's whole schema; the app registers that type in `src/env.ts` (`DatabaseRegistry`). New `KitDatabase<S>` and `CoreSchema` in `db/client.ts`, and `AiDatabase`, `AgentsDatabase`, `McpDatabase` in `db/schema/pkg/*-database.ts`: a package's view, to which a `Database` or a `tx` passes with no cast. The agent-run Workflow opens each step's database through `kit.database` (`runAgentRun` takes `openDatabase`; `withStepDatabase(open, fn)`), no longer from `HYPERDRIVE` itself.
- New tests: `tests/api/schema-relations.test.ts` (a `with:` across areas, type and row, `documents` → `files` among them) and `packages/kit-core/tests/api/schema-supplements.test.ts` (each supplement is in a migration verbatim, the migrated database holds the foreign key, a deleted run clears its usage rows' run id).

## How to apply

- Take the kit's new files `apps/web/src/db/schema/pkg/*.ts`, `apps/web/tests/api/schema-relations.test.ts` and `packages/kit-core/tests/api/schema-supplements.test.ts`, and the kit's `packages/kit-ai/src/spend/tables/ai-usage.ts`.
- Take the kit's `apps/web/src/db/schema/index.ts`. If the copy added a table file of its own directly to it (not through `app-schema.ts`), keep that `export *` line: a table the barrel does not reach is a table `pnpm db:generate` would drop.
- `apps/web/src/db/schema/relations.ts`, the app's own: add `export const aiUsageRelations = relations(aiUsage, helpers => ({ ...aiUsageOwnRelations(helpers), ...agentsAiUsageRelations(helpers) }))`, and replace the `memberships`, `sessions`, `oauthProviders`, `apiKeys`, `notifications`, `accessRequests`, `tenantUserSettings` and `files` fields of `usersRelations` with `...coreUserRelations(helpers)`, its `conversations` and `documents` with `...aiUserRelations(helpers)`, its `agentRuns` with `...agentsUserRelations(helpers)`; the `members`, `invitations`, `apiKeys`, `settings`, `notifications`, `activityEvents` and `files` fields of `tenantsRelations` with `...coreTenantRelations(helpers)`, and its `aiConfigs`, `aiUsage`, `promptOverrides`, `conversations`, `agentModels`, `documents`, `chunks`, `agentRuns`, `agentRunEvents`, `agentRunInterrupts` and `agentRunArtifacts` fields of `tenantsRelations` with `...aiTenantRelations(helpers)` and `...agentsTenantRelations(helpers)`, as in the kit's file (each call takes `helpers => ({ … })` instead of destructuring). Keep the copy's own fields.
- Take the kit's versions of the 104 files for their import lines only; where the copy edited one of them, change just its `db/schema` import to the slices, splitting the names by the slice that exports them.
- Take the kit's `packages/kit-core/src/db/client.ts`, `platform/cloudflare/database.ts`, `api/workflows/agent-run-body.ts`, `api/workflows/agent-run.ts`, `packages/kit-testkit/src/fixtures/db.ts`, `packages/kit-testkit/src/unit.ts`, `packages/kit-testkit/src/fixtures/entry-points.ts`, `scripts/seed.ts` and `scripts/agent-replay.ts`, and the new `packages/kit-core/tests/config/kit-database.test.ts`. In the copy's `src/kit.ts`, add `import * as schema from './db/schema'` and make `database` return `cloudflareDatabase(env, config, schema)`. Append the kit's `declare module './db/client'` block to the copy's `src/env.ts`. Any call of the copy's own to `openDatabase`, `getScriptDatabase` or `cloudflareDatabase` gains the schema argument (`import * as schema from '@/db/schema'`); `pnpm typecheck` names each one.
- Run `pnpm db:generate --name kit-ai-usage-run-fk`. It writes one statement, `ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_agent_run_id_agent_runs_id_fk";`. Before applying it, replace that statement with the `sql` of the `ai-usage-agent-run-fk` entry in `pkg/agents-supplements.ts`, verbatim (the kit's `migrations/0046_kit-ai-usage-run-fk.sql` shows the result), then `pnpm db:generate --check` and `pnpm db:migrate`. Never edit the snapshot drizzle-kit wrote beside it.

## Conflicts to expect

- Applying the generated `DROP CONSTRAINT` unedited loses the foreign key without an error; `packages/kit-core/tests/api/schema-supplements.test.ts` then fails on a fresh test database. Add a `pnpm db:generate --custom --name kit-ai-usage-run-fk-restore` migration holding the supplement's `sql`.
- A copy that edited one of the 104 files conflicts on its import block only.
- A copy whose `src/kit.ts` or `src/env.ts` differs from the kit's: apply the two additions by hand. Without the `env.ts` block, `Database` falls back to kit-core's tables only and `pnpm typecheck` fails wherever the app queries another table through `db.query`.
- A copy that removed a kit table: delete its `export *` line from the slice that holds it as well.

## Verify

- After the migration, `pnpm db:generate` reports no schema changes, and `pnpm typecheck` passes.
- `pnpm test api apps/web/tests/api/schema-relations.test.ts packages/kit-core/tests/api/schema-supplements.test.ts` passes.
