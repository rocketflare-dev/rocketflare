---
breaking: true
migrations: []
areas: [api, docs]
touches_surfaces: [feature-agents, feature-chat, feature-evals, example-agent-research-topic]
requires_surfaces: []
manual: false
---

## What changed

The tool list, the tracing wrapper and the budget arithmetic moved under `services/ai/`, and every `runToolLoop` must now be handed `admission: ctx.admission`, so no agent's loop runs without the autonomy and trifecta checks.

- Moved, unchanged inside (the kit's own importers are repointed; there is no re-export at the old paths):

| Old | New |
|---|---|
| `apps/web/src/api/services/agents/tools/index.ts` | `packages/kit-ai/src/knowledge/tools/index.ts` |
| `apps/web/src/api/services/agents/tools/egress.ts` | `packages/kit-ai/src/tool-loop/internal/egress.ts` |
| `apps/web/src/api/services/agents/tools/egress-required.ts` | `packages/kit-ai/src/tool-loop/internal/egress-required.ts` |
| `apps/web/src/api/services/agents/tools/event-summary.ts` | `packages/kit-ai/src/knowledge/tools/internal/event-summary.ts` |
| `apps/web/src/api/services/agents/tools/get-document.ts` | `packages/kit-ai/src/knowledge/tools/get-document.ts` |
| `apps/web/src/api/services/agents/tools/governance.ts` | `packages/kit-ai/src/tool-loop/internal/governance.ts` |
| `apps/web/src/api/services/agents/tools/list-documents.ts` | `packages/kit-ai/src/knowledge/tools/list-documents.ts` |
| `apps/web/src/api/services/agents/tools/lookup-facts.ts` | `packages/kit-ai/src/knowledge/tools/lookup-facts.ts` |
| `apps/web/src/api/services/agents/tools/requester-urls.ts` | `packages/kit-ai/src/tool-loop/internal/requester-urls.ts` |
| `apps/web/src/api/services/agents/tools/search-knowledge.ts` | `packages/kit-ai/src/knowledge/tools/search-knowledge.ts` |
| `apps/web/src/api/services/agents/tools/surface-limits.ts` | `packages/kit-ai/src/tool-loop/surface-limits.ts` |
| `apps/web/src/api/services/agents/tools/surfaces.ts` | `packages/kit-ai/src/tool-loop/internal/surfaces.ts` |
| `traceChatClient`, `TraceClientMeta`, `generationInput` in `packages/kit-core/src/observability/internal/tracing.ts` | `packages/kit-ai/src/models/internal/tracing.ts` |
| `BudgetExceededError`, `usdOf`, `microcentsOf`, `moneyOf`, `spendCapMessage` in `packages/kit-agents/src/budgets/internal/meter.ts` | `packages/kit-ai/src/spend/internal/budgets.ts` |
| `assertChatBudget` in `packages/kit-agents/src/budgets/budgets.ts` | `packages/kit-ai/src/spend/internal/budgets.ts` |
| `ToolRequester` in `agents/tools/search-knowledge.ts` | `packages/kit-core/src/permissions/internal/member-ability.ts` |

- `runToolLoop`'s options require `admission: ToolLoopAdmission` (`services/ai/agent-loop.ts`). The runtime builds one per run and hands it to the agent as `ctx.admission`; a fan-out scope inherits it. It judges the loop's REAL tools (`ctx.tools` plus the agent's own) before the first turn against `meta.maxAutonomy`, the organisation's autonomy limit and the trifecta, and wraps every handler it runs for the audit record. Until now only a loop handed `journal: ctx.journal` was judged, so an agent that built its own loop without a journal ran a read-and-egress set unchecked.
- A loop without an admission does not compile. One that dodges the type (`as any`, or an object shaped like one) is refused before the model is called: the run settles `failed` with event code `tool_loop_unadmitted` (`ERROR_CODES.toolLoopUnadmitted`) and is never retried.
- `ToolLoopJournal` lost `admit` and `auditTools` (they are the admission's now); it keeps `open`, `onEvent` and `requesterUrls`.
- Plugins are unaffected: `ctx.toolLoop` (`agentCtx`) passes the run's admission, and judges the loop of a context a plugin's test built by hand itself (`plugin-compat`), and the plugin API keeps every member (`ToolRequester` and `traceChatClient` are still exported from `@/plugins/api`).

## How to apply

- Take the kit's `apps/web/src/api/services/ai/tools/` (and delete `apps/web/src/api/services/agents/tools/`), `services/ai/{tracing,budgets,agent-loop}.ts`, `services/member-ability.ts`, `services/budgets.ts`, `services/agents/{budget,definition,runtime,fanout,replay}.ts`, `api/observability/tracing.ts`, `packages/shared/src/errors.ts`, `packages/kit-testkit/src/fixtures/ai.ts`, and the kit's versions of the other changed files under `apps/web/src/`, `apps/web/scripts/tool-egress.ts`, `apps/evals/kit/`, `scripts/lib/{kit-packages,plugin-lib,surface}.mjs`.
- In the copy's own code, repoint imports: `…/services/agents/tools` → `…/services/ai/tools`; `traceChatClient` from `…/observability/tracing` → `…/services/ai/tracing` (or keep importing it from `@/plugins/api`); `assertChatBudget` from `…/services/budgets` and `BudgetExceededError` from `…/services/agents/budget` → `…/services/ai/budgets`; `ToolRequester` → `…/services/member-ability`. `pnpm typecheck` names every one left.
- Each of the copy's own agents that calls `runToolLoop` adds `admission: ctx.admission` beside `journal: ctx.journal` (or alone, if it had no journal). An agent whose own loop holds a reader and an egress tool will now be refused with `trifecta_refused` as the kit's agents are: answer the egress tool (`egressGuard`, `egressAccepted` or `requiresApproval`, `.claude/rules/kit/tools.md`).
- Code that called `journal.admit(...)` or `journal.auditTools(...)` itself (a hand-built journal) builds a `new ToolLoopAdmission({ admit, auditTools? })` and passes it as `admission`.
- A test that runs `runToolLoop` directly, outside an agent, passes `admission: ADMIT_ALL` (`packages/kit-testkit/src/fixtures/ai.ts`); one that runs an agent passes `ctx.admission`.
- A copy that removed `feature-agents` still takes `services/ai/tools/`: chat and the MCP server read it.

## Conflicts to expect

- `packages/kit-ai/src/knowledge/tools/index.ts` → the copy's own tools appended in `buildAgentTools` at the OLD path → keep the kit's file and put the copy's appended tools back in it.
- `packages/kit-agents/src/runtime/internal/runtime.ts` → the journal object lost `admit`/`auditTools` and `ctx.admission` was added → take the kit's, then reapply the copy's own edits there.
- The copy's own agent files → a `runToolLoop` call gains `admission: ctx.admission` → add the line.

## Verify

- `pnpm typecheck` passes: a `runToolLoop` call without `admission`, or an import of a moved path, fails to compile.
- `pnpm test api packages/kit-agents/tests/api/agent-loop-admission.test.ts` passes.
- `pnpm gate` passes.
