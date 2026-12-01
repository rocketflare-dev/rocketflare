---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit's tables now reach `db/schema` through one slice per kit area, and the AI, agent and MCP services import tables from their slice instead of the barrel, with the schema and every relation unchanged.

- New `apps/web/src/db/schema/pkg/{core,ai,agents,mcp}.ts`: each re-exports the table files of one area of the kit (core 24, AI 14, agents 10, MCP 2). `db/schema/index.ts` now re-exports these four, `app-schema`, `plugins/schema` and `relations` instead of every table file; it exports exactly the names it did.
- New `apps/web/src/db/schema/pkg/{ai,agents}-relations.ts`: the fields the AI and agent areas add to `users` and `tenants`, as functions over drizzle's relation helpers. `db/schema/relations.ts` spreads them into its `usersRelations` and `tenantsRelations`; the relations drizzle builds are identical.
- 61 files under `services/ai/`, `services/agents/`, `services/knowledge/`, `services/mcp/`, the AI queue handlers, `routes/agui.ts`, `services/{prompts,budgets,evals,feedback,traces}.ts` import their tables from `db/schema/pkg/<area>` rather than `db/schema`. Nothing else changed in them.
- The plugin API is unchanged: `@/db/schema/kit` exports the same names, and no plugin imports any other `db/schema` path.
- New tests: `tests/api/schema-relations.test.ts` (a `with:` across areas, type and row).

## How to apply

- Take the kit's new files `apps/web/src/db/schema/pkg/*.ts` and `apps/web/tests/api/schema-relations.test.ts`.
- Take the kit's `apps/web/src/db/schema/index.ts`. If the copy added a table file of its own directly to it (not through `app-schema.ts`), keep that `export *` line: a table the barrel does not reach is a table `pnpm db:generate` would drop.
- `apps/web/src/db/schema/relations.ts`, the app's own: replace the `conversations` and `documents` fields of `usersRelations` with `...aiUserRelations(helpers)`, its `agentRuns` with `...agentsUserRelations(helpers)`, and the `aiConfigs`, `aiUsage`, `promptOverrides`, `conversations`, `agentModels`, `documents`, `chunks`, `agentRuns`, `agentRunEvents`, `agentRunInterrupts` and `agentRunArtifacts` fields of `tenantsRelations` with `...aiTenantRelations(helpers)` and `...agentsTenantRelations(helpers)`, as in the kit's file (each call takes `helpers => ({ … })` instead of destructuring). Keep the copy's own fields.
- Take the kit's versions of the 61 service, handler and route files for their import lines only; where the copy edited one of them, change just its `db/schema` import to the slices, splitting the names by the slice that exports them.
- `pnpm db:generate` must report no schema changes.

## Conflicts to expect

- A copy that edited one of the 61 files conflicts on its import block only.
- A copy that removed a kit table: delete its `export *` line from the slice that holds it as well.

## Verify

- `pnpm db:generate` reports no schema changes, and `pnpm typecheck` passes.
- `pnpm test api apps/web/tests/api/schema-relations.test.ts` passes.
