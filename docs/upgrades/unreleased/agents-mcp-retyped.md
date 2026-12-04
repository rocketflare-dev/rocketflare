---
breaking: false
migrations: []
areas: [api, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Kit-agents' and kit-mcp's functions take their packages' views of the database and their config slices instead of the app's whole `Database` and `AppConfig`, and kit-ai's usage ledger no longer reads `agent_runs`.

- Every function in `services/agents/`, `services/budgets.ts`, `services/evals.ts`, `services/feedback.ts`, `services/traces.ts` and `workflows/agent-run-body.ts` that named `Database` or `AppConfig` now names `AgentsDatabase` (`db/schema/pkg/agents-database.ts`) and `AgentsConfig` (`services/agents/config.ts`); every one in `services/mcp/` names `McpDatabase` and `McpConfig`. A function that reads only lower tables takes the lower view: the asks' recipients, a run's audience and the tenant and unit checks take `KitDatabase`, the autonomy-limit reads kit-ai's `AiInferenceDatabase`, the tenant's daily check `AiSpendDatabase`. The packages' own input objects (`RunActionDeps`, `AskScope`, `RunMeterDeps`, the MCP scopes and contexts, `AgentRunDeps.config`) narrowed with them.
- The app's `Database` and a transaction on it pass in with no cast; kit-mcp's view passes into kit-agents. The five casts the two packages held are gone (two in `agents/replay.ts`, three in `mcp/authorization.ts`): a transaction on a view is that view.
- Where the packages hand their view to app or plugin code they widen with `asAppDatabase` / `asAppConfig`: an agent's `run(ctx)` context and the tool context `toolsFor` builds for it (`agents/runtime.ts`, and the same two in `agents/replay.ts`), and the MCP tool context (`mcp/tools.ts`, the settings listing in `mcp/admin.ts`).
- `withStepDatabase` is generic: it hands its callback the database `open()` returns, typed as it is.
- kit-ai's ledger sums the runs it is handed: `runSpend(db, tenantId, runs)` takes a run id or a subquery of run ids (its `{ descendants }` option is gone), and `agentSpendToday` moved to `services/agents/run-spend.ts` over kit-ai's new `runsSpendToday`. The run tree and an agent's runs are built there, beside `agent_runs`; the SQL sent is unchanged.
- Unchanged: `AgentContext`, `AgentToolContext`, `HomeContext`, the route, job and task contexts, every hook and plugin type, and the plugin API. Rationale: `.claude/rules/kit/database.md`, "Connection".

## How to apply

- A copy that calls kit-agents or kit-mcp functions from its own code needs nothing: its `Database`, `AppConfig` and transactions still fit every parameter.
- Take the kit's versions of the files under `services/agents/` and `services/mcp/` the release touches, `services/{budgets,evals,feedback,traces}.ts`, `services/ai/usage.ts`, `workflows/agent-run-body.ts`, and the new `services/agents/run-spend.ts`.
- A copy calling `runSpend(db, tenantId, runId, { descendants: true })` calls `runTreeSpend(db, tenantId, runId)` from `services/agents/run-spend.ts`; one importing `agentSpendToday` from `services/ai/usage.ts` imports it from there too.
- Take the kit's `packages/kit-core/tests/config/kit-database.test.ts`, `packages/kit-agents/tests/api/security/agent-run-tree-spend.test.ts` and `tests/driver/driver.test.ts`.
- Take the docs: `.claude/rules/kit/database.md` (the `Database` bullet under "Connection"), `apps/web/src/api/services/CLAUDE.md` (the first "Shape" bullet), `apps/web/src/api/services/agents/CLAUDE.md` (`budget.ts`, `run-spend.ts`, `runtime.ts`) and `apps/web/src/api/services/ai/CLAUDE.md` (`usage.ts`).
- A service of the copy's own keeps `Database`; type a new kit-agents or kit-mcp function the kit's way.

## Conflicts to expect

- A kit-agents or kit-mcp file the copy edited (recorded in its 0.x `localEdits`; a 1.0 app records such an edit as a patch, `pnpm kit:own <package> patch`) → conflicts on its signature and import lines → keep the copy's edit and take the kit's parameter types; where the copy's own code in that file passes the handle to a function of its own typed `Database`, wrap it in `asAppDatabase(...)`, never a cast.
- A copy's agent or tool reading `ctx.db` → nothing: the context it receives is still the app's `Database`.
- A copy that edited `runSpend`'s query in `services/ai/usage.ts` → conflicts there → move the edit to `runTreeIds` / `agentRunIds` in `services/agents/run-spend.ts`.

## Verify

- `pnpm --filter @rocketflare/web typecheck` passes.
- `pnpm test config packages/kit-core/tests/config/kit-database.test.ts` and `pnpm test api packages/kit-agents/tests/api/security/agent-run-tree-spend.test.ts` pass.
- `grep -rn "FROM agent_runs" packages/kit-ai/src` finds nothing.
- `pnpm gate` passes.
