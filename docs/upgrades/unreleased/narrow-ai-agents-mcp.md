---
breaking: true
migrations: []
areas: [api, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Kit-ai, kit-agents and kit-mcp stop exporting 186 names their public modules exported but nothing outside the package imported, before the 1.0 ledger makes every public export a promise.

- Measured over the shell, both example domains, the vendored plugin, every other kit package and the seven published plugins' `uses`. No route, page, domain, example, plugin or plugin API entry changes; the Worker, UI and CLI builds do the same work. No signature changed: a type that is no longer exported is still the parameter's type, written out where the function is.
- kit-agents (61): the actor-less old forms the `…As` functions wrap (`setAutonomyLimit`, `removeAutonomyLimit`, `removeBudgetOverride`, `countActiveRunsWhere`, `exportEvalCase`, `recordFeedback`, `withdrawFeedback`, `myFeedback`, `listFeedback`, `getTrace`, `listTraces`, `resolveTraceId`), the scope and dependency types of the route-facing functions (`AskScope`, `RunReadScope`, `RunStreamParams`, `FeedbackScope`, `TraceReader`, `BudgetAdminScope`…), `LevelRunsLimitError`, the agents unit's cron tasks, and constants.
- kit-ai (121): the same kind of types and helpers in `agent-loop.ts` (`ToolCallInfo`, `InterruptRequest`, `ToolLoopExhaustion`, `toolLoopRequestHash`, `SALVAGE_TURN`…), `configs.ts`, `conversations.ts`, `documents.ts` (`findVisibleDocument`), `files.ts`, `ingest.ts`, `usage.ts`, `knowledge/{facts-admin,resolve}.ts`. The `services/ai/tools` barrel's eight `export *` are written out as `AgentToolContext`, `ToolSourceUnit` and `summariseToolResult`; the built-in tools' modules (`getDocumentTool`, `SEARCH_KNOWLEDGE_TOOL`, the limits, `offeredOn`…) are no longer re-exported from it. `services/ai/types.ts` no longer re-exports `MarkdownDocumentInput` / `MarkdownConversion` (they are `packages/kit-core/src/platform/types.ts`'s).
- kit-mcp (4): `McpAdminScope`, `McpOwnScope`, `pruneMcp`, `TOKEN_CALLS_PER_GRANT_PER_MINUTE`.
- No deprecated export was removed: none of the three packages had one.

## How to apply

- Take the kit's versions of the files this release touches under `services/ai/`, `services/knowledge/`, `services/agents/`, `services/mcp/`, `services/{budgets,evals,feedback,traces}.ts`, `routes/oauth.ts`, and the tests `tests/api/{agent-tools,chat-tools,platform-knowledge}.test.ts` and `tests/config/tool-egress.test.ts`.
- Run `pnpm --filter @rocketflare/web typecheck`. A copy's own file that imported one of these names fails there with "has no exported member" (TS2305 / TS2614), naming it. Replace it:
  - an old form with no actor → its `…As` form beside it (`setAutonomyLimitAs`, `removeBudgetOverrideAs`, `exportEvalCaseAs`, `recordFeedbackAs`, `listFeedbackAs`, `getTraceAs`, `listTracesAs`…), passing the route's `auth`;
  - a built-in tool or its constant from `services/ai/tools` → the tool's own module (`services/ai/tools/get-document.ts`, `search-knowledge.ts`, `list-documents.ts`, `egress-required.ts`, `surfaces.ts`); app code that only needs the tools calls `toolsFor(surface, ctx)` or `buildAgentTools(ctx)`;
  - `MarkdownDocumentInput` / `MarkdownConversion` → `packages/kit-core/src/platform/types.ts`;
  - any other name, the first answer that fits: a re-export → import it from the module that declares it; a type alias of a zod schema or a route contract → `z.infer<typeof schema>`, or the contract's `RouteResponse<typeof route>` / `RouteBody<typeof route>`; any other type → type the value where it is used (never `Parameters<typeof fn>`, which moves when the function does); a module's own helper → copy it into the copy's own code, or keep `export` on it in the kit file as a recorded patch (`pnpm kit:own <package> patch`; `localEdits` on 0.x).

## Conflicts to expect

- A copy that edited one of these files (recorded in its 0.x `localEdits`; a 1.0 app records such an edit as a patch, `pnpm kit:own <package> patch`) → conflicts on `export` keywords and import lines → keep the copy's edit and take the dropped `export` unless the copy's own code imports that name; then keep it exported and say so in the entry.
- A copy whose code imported a removed name → no patch conflict, a typecheck error → the replacements above.

## Verify

- `pnpm --filter @rocketflare/web typecheck` passes.
- `pnpm test api packages/kit-ai/tests/api/agent-tools.test.ts` and `pnpm test config apps/web/tests/config/tool-egress.test.ts` pass.
- `grep -n "export \*" packages/kit-ai/src/knowledge/tools/index.ts` finds nothing.
- `pnpm gate` passes.
