---
breaking: false
migrations: []
areas: [api, agents, ai, plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Every server reader of the unit list now takes it as a required argument, nothing reads it at import, and an agent run settled on read or by the sweeper announces `kit.agent-run.settled`.

- The registries take the list: `visibilityResources(units)` / `visibilityResourceFor(units, kind)`, `setResourceGroups(db, units, …)`, `grantsForResources(db, units, …)`, `promptRegistry(units)` and the prompt readers (`promptKeys`, `promptOwner`, `promptDomain`, `listPrompts`, `resolvePrompt`), `budgetOverview` / `resolveBudgetChain` / `assertBudgetTarget`, `assertAutonomyTarget`, `buildInventory({ agents, units })`, `knowledgeEntityTypes(units)`, `apiPrefixes(units)` / `workerFirstPatternsOf(units)` (the `API_PREFIXES` const is gone), `runRequester(db, cfg, units, …)` / `authRequester(auth, units)`, `unitPlacement(db, units, …)` and `tenantFeatures(db, cfg, units, …)`. Routes pass `unitsOf(c)`; job, cron and email handlers `ctx.units`; `executeRun` and `runAgentRun` carry the list the Workflow step was handed.
- A kit unit (`kind: 'kit'`) that declares a slot a governed unit could (prompts, a budget, tools, knowledge entity types, a knowledge domain) is never an owner, a target, a grantable unit or a listed tool unit (`isGovernedUnit`).
- `apps/web/src/api/index.ts` exports `createApp(units)` and `theApp()`; its `app` export builds the app from `kit.units` on its first request, so importing it reads no list.
- The two doors are deleted: `installedUnits()` (`services/domain-settings.ts`) and `apps/web/src/units/plugin-doors.ts`. `PluginContext` gains `units: PluginUnits`; `@/plugins/api`'s `emit`, `memberCan`, `features`, `identityFor` and `publicCtx` read it, and the barrel fills it from `apps/web/src/units/app-units.ts` (`provideAppUnits`, called by `src/kit.ts`) when a plugin builds a context itself. No published signature changed.
- The testkit's builders (`@testkit/unit`) keep their signatures and carry `testHost.units`.
- A run settled outside a Workflow step — reconciled on read (`GET /api/agents/runs/:id`, its AG-UI reads), an expired park on read, or by the lost-run sweeper — announces `kit.agent-run.settled` once, idempotency key `run:<id>`, as the Workflow's `finish` does. The read path defers it; neither path throws. A forced cancel still announces nothing.
- kit-ai's contexts lose four crossings: `AgentToolContext` / `ToolSourceUnit` move to `services/ai/tools/context.ts` (re-exported by `search-knowledge.ts`), `CHARS_PER_TOKEN` / `estimateTokens` to `services/ai/tokens.ts` (re-exported by `chunking.ts`), `tapUsage` to `services/ai/usage-tap.ts`, and `installedToolUnits` / `pluginToolUnits` / `coreToolUnit` to `services/ai/tools/tool-units.ts`; `readToolEgress(units, ctx)` is handed its units.
- Rationale and gaps: `docs/CONCEPTS.md` §20 and §16.

## How to apply

- Take the kit's new files: `apps/web/src/units/app-units.ts`, `apps/web/src/api/services/ai/{tokens,usage-tap}.ts`, `apps/web/src/api/services/ai/tools/{context,tool-units}.ts`, `apps/web/tests/api/{kit-unit-deployment-features,agent-run-settled-off-step}.test.ts`, `packages/kit-core/tests/config/visibility-resources.test.ts`.
- Delete `apps/web/src/units/plugin-doors.ts`.
- Take the kit's versions of `apps/web/src/api/index.ts`, `apps/web/src/kit.ts`, `apps/web/src/units/server.ts`, `packages/kit-core/src/units/units.ts`, `packages/kit-core/src/http/api-prefixes.ts`, the services under `apps/web/src/api/services/` (`access`, `budgets`, `domain-settings`, `features`, `group-admin`, `member-ability`, `prompts`, and the `agents/`, `ai/`, `knowledge/` and `mcp/` files that call them), the queue handlers under `apps/web/src/api/queues/handlers/`, `packages/kit-core/src/jobs/internal/scheduled.ts`, `packages/kit-core/src/email/internal/inbound.ts`, the routes that call them (`agents`, `agents-autonomy`, `ai-agent-models`, `ai-documents`, `ai-prompts`, `budget-overrides`, `chat`, `groups`, `knowledge`, `mcp`, `mcp-settings`), `apps/web/src/plugins/api/*` and `apps/web/src/api/services/agents/{run-reads,sweeps,settled}.ts`.
- Take the kit's versions of `packages/kit-testkit/src/unit.ts`, `apps/web/tests/helpers/{request,server-plugins,agent-runs}.ts`, `apps/web/tests/ui/helpers/renderWithProviders.tsx`, `apps/web/scripts/{tool-egress,agent-replay}.ts` and the eval kit (`apps/evals/kit/*.ts`).
- Copy-owned code that calls a function listed under "What changed" adds the list: `unitsOf(c)` in a route, `ctx.units` in a job, cron or email handler, `kit.units` in a script, `testHost.units` (`packages/kit-testkit/src/fixtures/entry-points.ts`) in a test. Code that imported `API_PREFIXES` calls `apiPrefixes(units)`; code that imported `app` from `apps/web/src/api/index.ts` keeps working, and code building its own app calls `createApp(units)`.
- Copy-owned code that imported `AgentToolContext`, `estimateTokens`, `tapUsage` or the tool-unit functions from their old modules may keep the re-exports, or import from the new files.
- A copy that called `runSweepLostRuns` itself passes the settled-event dependencies (`{ jobs, units, logger }`) before `now`.

## Conflicts to expect

- `apps/web/src/api/index.ts` → the copy's own mounts or middleware → move them inside `createApp(units)`, which holds the old module body.
- `packages/kit-ai/src/prompts/internal/registry.ts`, `budgets.ts`, `access.ts` → the copy's own registry edits → keep them, over the `units` argument instead of the barrel.
- Copy-owned callers → a compile error naming the missing `units` → pass the list as above.

## Verify

- `pnpm test api packages/kit-core/tests/api/kit-units-governance.test.ts packages/kit-core/tests/api/kit-unit-deployment-features.test.ts packages/kit-agents/tests/api/agent-run-settled-off-step.test.ts` passes.
- `pnpm test config apps/web/tests/config/units-import-order.test.ts packages/kit-core/tests/config/visibility-resources.test.ts` passes.
- `pnpm plugin check` passes with your installed plugins.
- `pnpm gate` passes.
