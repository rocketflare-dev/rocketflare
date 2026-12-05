---
breaking: false
migrations: ["ai_usage.unit_call (0049_kit-ai-usage-unit-call)"]
areas: [api, db, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./http#RequestCtx
    change: compatible
  - row: kit-sdk/./jobs#JobCtx
    change: compatible
  - row: kit-sdk/./emit#EventCtx
    change: compatible
  - row: kit-sdk/./ai#UsageInput
    change: compatible
  - row: kit-ai/./spend/usage#UsageInput
    change: compatible
  - row: kit-ai/./spend/tables/ai-usage#aiUsage
    change: compatible
  - row: kit-ai/./schema#aiUsage
    change: compatible
  - row: kit-ai/./models/schema#aiUsage
    change: compatible
  - row: kit-testkit/./unit#RequestCtxOptions
    change: compatible
  - row: kit-testkit/./unit#BackgroundCtxOptions
    change: compatible
  - row: kit-testkit/./unit#ToolCtxOptions
    change: compatible
  - row: kit-testkit/./unit#WorkflowCtxOptions
    change: compatible
---

## What changed

A route, an event handler and a job get `ctx.ai.structured({ promptKey, vars?, input, schema, feature, model?, maxTokens?, ...ModelCallOptions })`: one structured model call on the unit's own prompt, budgeted, ledgered and traced like an agent run's.

- `RequestCtx.ai` and `EventCtx.ai` (`UnitAi`) call in the context's organisation; `JobCtx.ai` (`JobAi`) takes a `tenantId` per call. A public mount has no `ai`.
- The prompt must be one an installed unit registered; that unit is charged, and on a route it must be the answering unit. `feature` is `<unit>`, `<unit>:…` or `<unit>.…`.
- Before any model request: the unit is on (404 `domain_unavailable`), the organisation active (403 `tenant_suspended`), a person actor belongs to it (403), the unit's daily cap and `AGENT_TENANT_DAILY_COST_USD` unspent (429 `ai_budget_exceeded`), a model resolved under the call's options (503 `ai_not_configured`).
- Each model request writes one `ai_usage` row: `domain` the unit, `user_id` the actor's person, new column `unit_call = true`. `tenantAgentSpendToday` now sums run rows and `unit_call` rows, so these calls count toward the organisation's agent cap; chat and `streamChat` rows stay out as before.
- Traced as `structured <feature>` with the `chat <model>` generation under it: a child of the active span, else a trace of its own on the context's tracer. `privacy: 'strict'` records neither with content.
- `@testkit/unit`: `makeRequestCtx` carries the real `ai`; every builder takes a `tracer` option.
- New public members in `@rocketflare/kit-sdk/ai`: `UnitAi`, `JobAi`, `StructuredCallOptions`, `UnitAiDeps`, `unitAi`, `jobAi`, and re-exports `StructuredOutputError`, `ModelCallOptions`, `ModelPrivacy`.

| Row | Change |
|---|---|
| `kit-sdk/./ai#UnitAi`, `#JobAi`, `#StructuredCallOptions`, `#UnitAiDeps`, `#unitAi`, `#jobAi` | added |
| `kit-sdk/./ai#StructuredOutputError`, `#ModelCallOptions`, `#ModelPrivacy` | added (re-export) |
| `kit-sdk/./http#RequestCtx`, `./emit#EventCtx`, `./jobs#JobCtx` | compatible (`ai`) |
| `kit-ai/./spend/usage#UsageInput` (and its kit-sdk re-export), `aiUsage` | compatible (`unitCall`) |
| `kit-testkit/./unit#…Options` | compatible (`tracer`) |

## How to apply

- Run `pnpm db:migrate`: migration `0049_kit-ai-usage-unit-call` adds `ai_usage.unit_call boolean NOT NULL DEFAULT false`. Existing rows read as before.
- Nothing else is required. An app or plugin that resolved a model and called `callStructuredTool` by hand from a route, a job or an event handler (with its own `recordUsage`) may replace that with `ctx.ai.structured`, which adds the unit's and the organisation's caps, the door check and the trace.
- A context an app builds by hand to satisfy `RequestCtx`, `JobCtx` or `EventCtx` (outside the kit's adapters and the `@testkit/unit` builders) now needs `ai`: build it with `unitAi(deps, tenantId)` or `jobAi(deps)`.

## Conflicts to expect

- An app's own migration numbered `0049` conflicts with the kit's: regenerate the app's after taking this one (`pnpm db:generate`).

## Verify

- `pnpm db:migrate` applies `0049_kit-ai-usage-unit-call`.
- `pnpm test api packages/kit-sdk/tests/api/unit-ai-structured.test.ts` passes.
- `pnpm gate` passes.
