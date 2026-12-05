---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin's test that builds an agent or tool context by hand works again: `agentCtx` judges such a context's tool loop with the runtime's own check, and `toolCtx` supplies a missing platform.

- `agentCtx` from `@/plugins/api` hands a context that carries no admission (an object literal in a plugin's test) the same judgement a run gets, never an open loop: the trifecta is refused (`trifecta_refused`), the organisation's autonomy limit applies (`agent_autonomy_exceeded`), and every call is audited. When `ctx.runId` names a run in `ctx.tenantId`, that run's agent, its `maxAutonomy` and its limit are used; otherwise the strictest limit the organisation set on any agent or unit, with audit rows under agent key `unknown`. An object shaped like an admission is judged the same way. A context without `platform` gets the app's.
- New `packages/kit-agents/src/governance/loop-admission.ts`: `runLoopAdmission(meta, tenantLimit, toolAudit, logger)` is how the runtime builds `ctx.admission` (it was inline in `runtime.ts`), and `admissionOutsideRuntime(ctx, agents)` is the hand-built case. `agentCtx` in `plugins/api/ai.ts` takes an optional second argument, `{ admitOutsideRuntime }`; without it, a context with no admission is still refused (`tool_loop_unadmitted`).
- The `AgentToolContext` a unit's `tools(ctx)` builder receives (`ServerPlugin.tools`, `plugins/api/ai.ts`) has `platform` optional and deprecated: a hand-written `{ db, cfg, env, scope }` compiles again, and `toolCtx` from `@/plugins/api` fills in the app's platform. The kit's own `AgentToolContext` (`services/ai/tools`) still requires it, as do `toolsFor` and `buildAgentTools`.

## How to apply

- Take the kit's `packages/kit-agents/src/governance/loop-admission.ts` (new), `packages/kit-agents/src/runtime/internal/runtime.ts`, `packages/kit-sdk/src/ai.ts`, `apps/web/src/plugins/api/index.ts` and `apps/web/src/plugins/types.ts`.
- Take the kit's `packages/kit-sdk/tests/api/plugin-hand-built-contexts.test.ts` (new).
- A domain or plugin of the copy's own whose `tools(ctx)` builder passes `ctx` to a kit function that needs the platform calls `toolCtx(ctx)` from `@/plugins/api` first, or passes `ctx.platform` on with a fallback; `pnpm typecheck` names any such call.
- Take the kit's `apps/web/src/plugins/CLAUDE.md`, `apps/web/src/api/services/agents/CLAUDE.md` and `.claude/rules/kit/tools.md`.

## Conflicts to expect

- `packages/kit-agents/src/runtime/internal/runtime.ts` → the inline `new ToolLoopAdmission({ … })` became `runLoopAdmission(…)` and three imports moved → take the kit's, then reapply the copy's own edits there.
- `apps/web/src/plugins/api/index.ts` → `agentCtx` and `toolCtx` left the re-export list from `./ai` and are declared in the file → take the kit's, then re-add any member the copy added there.

## Verify

- `pnpm test api packages/kit-sdk/tests/api/plugin-hand-built-contexts.test.ts packages/kit-agents/tests/api/agent-loop-admission.test.ts` passes.
- `pnpm typecheck` passes.
- `pnpm gate` passes.
