---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The usage, traces, evals, feedback, prompts, agent-models, budget-override and knowledge-facts routes are now thin: each CASL check, key and tenant check, write and activity row moved into services, with behaviour unchanged.

- `apps/web/src/api/services/ai/usage.ts` gains `usageSummaryAs` (`manage AiConfig`, then 400 `invalid_range`); `services/traces.ts` gains `listTracesAs` / `getTraceAs` (`read Trace`); `services/evals.ts` gains `exportEvalCaseAs` (`read Feedback`, answers `{ case, containsTenantData: true }`); `services/feedback.ts` gains `feedbackActorOf`, `recordFeedbackAs`, `withdrawFeedbackAs`, `myFeedbackAs` (`create Feedback`) and `listFeedbackAs` (`read Feedback`).
- `apps/web/src/api/services/budgets.ts` gains `budgetOverviewAs`, `setBudgetOverrideAs` and `removeBudgetOverrideAs` (`manage AiConfig`; the audit row in the change's transaction, the activity row through `defer`), handed the app's `agents`.
- New `apps/web/src/api/services/knowledge/facts-admin.ts` (`reviewReaderOf`, `listReviewItemsAs`, `mentionedFactsAs`, `documentFactsAs`, `listKnowledgeEntitiesAs`, `entityCardAs`, `promoteCandidatesAs`, `reviewFactAs`, `mergeEntityAs`, `promoteEntityAs`, `keepEntitySeparateAs`): each checks the tenant's `knowledge-facts` flag first (404 `feature_disabled`, as the mount gate answers), so a router mounted without `requireFeature` still exposes nothing; then the action, then the raw path id.
- New `apps/web/src/api/services/ai/prompt-admin.ts` (`requirePromptKey`, `listPromptsAs`, `getPromptAs`, `overridePromptAs`, `revertPromptAs`) and `apps/web/src/api/services/ai/agent-models.ts` (`toAssignment`, `listAgentModelsAs`, `assignAgentModelAs`, `revertAgentModelAs`); `toAssignment` is no longer exported from `routes/ai-agent-models.ts`.
- Each entry point asserts its CASL action from `auth.ability` first (`assertCan`), before any query; the rater is derived from `auth`, never the request.
- `routes/ai-usage.ts`, `traces.ts`, `evals.ts`, `feedback.ts`, `ai-prompts.ts`, `ai-agent-models.ts`, `budget-overrides.ts` and `knowledge.ts` keep every path, status code, error code and body; each handler is validate, one service call with `auth`, respond.
- New tests: `apps/web/tests/api/ai-routes-guards.test.ts` (every endpoint of the AI, budget and MCP routes × every role, the 403-before-404 order, other-tenant ids, the dark features) and `apps/web/tests/api/ai-reads-rules.test.ts` `apps/web/tests/api/ai-prompt-models-rules.test.ts` `apps/web/tests/api/budget-overrides-rules.test.ts` and `apps/web/tests/api/knowledge-facts-rules.test.ts`.

## How to apply

- Take the kit's new `apps/web/src/api/services/knowledge/facts-admin.ts`, `apps/web/tests/api/knowledge-facts-rules.test.ts`, `apps/web/src/api/services/ai/prompt-admin.ts`, `apps/web/src/api/services/ai/agent-models.ts` and `apps/web/tests/api/ai-prompt-models-rules.test.ts` unchanged.
- Take the kit's versions of `apps/web/src/api/services/ai/usage.ts`, `apps/web/src/api/services/traces.ts`, `apps/web/src/api/services/evals.ts`, `apps/web/src/api/services/feedback.ts` and `apps/web/src/api/services/budgets.ts`, and the kit's new `apps/web/tests/api/budget-overrides-rules.test.ts`, `apps/web/tests/api/ai-routes-guards.test.ts` and `apps/web/tests/api/ai-reads-rules.test.ts`.
- If the copy has not edited `apps/web/src/api/routes/ai-usage.ts`, `traces.ts`, `evals.ts`, `feedback.ts`, `ai-prompts.ts`, `ai-agent-models.ts`, `budget-overrides.ts` or `knowledge.ts`, take the kit's version of each unedited file unchanged.
- If the copy has edited one of them, keep the copy's edits and replace each kit handler's logic with the service call the kit's handler now makes: `GET /api/ai/usage/summary` → `usageSummaryAs({ db, tenantId, auth }, query)`; `GET /api/traces` → `listTracesAs({ db, cfg, tenantId, auth }, query)`; `GET /api/traces/:id` → `getTraceAs(…, id)`; `GET /api/evals/export` → `exportEvalCaseAs({ db, tenantId, auth }, query)`; `POST /api/feedback` → `recordFeedbackAs({ db, tenantId, auth, tracer }, body)` (201); `DELETE /api/feedback/:target/:targetId` → `withdrawFeedbackAs`; `GET /api/feedback/mine` → `myFeedbackAs`; `GET /api/feedback` → `listFeedbackAs`. `GET /api/ai/prompts` → `listPromptsAs({ db, tenantId, auth })`; `GET /api/ai/prompts/:key` → `getPromptAs(…, c.req.param('key'))`; `PUT` → `overridePromptAs({ …, defer }, key, body)`; `DELETE` → `revertPromptAs`; `GET /api/ai/agent-models` → `listAgentModelsAs({ db, tenantId, auth, cfg, platform: platformOf(c) })`; `PUT /:promptKey` → `assignAgentModelAs({ …, defer }, c.req.param('promptKey'), body)`; `DELETE /:promptKey` → `revertAgentModelAs` (204); `GET /api/budget-overrides` → `budgetOverviewAs({ db, cfg, tenantId, auth, agents: agentDirectory })`; `PUT /:scope/:key` → `setBudgetOverrideAs({ …, defer }, params, body)`; `DELETE /:scope/:key` → `removeBudgetOverrideAs({ db, tenantId, auth, defer }, params)` (204), deleting the route's own transaction and `recordAudit` / `recordActivity` calls; in `routes/knowledge.ts` each handler calls the `services/knowledge/facts-admin.ts` entry named for it with `{ db, tenantId, auth }` (plus `defer` and `realtime` for an action) and `c.req.param('id')`, and the route's `readerOf`, `uuidParam` and activity calls go. Pass the RAW key, not the route's old `keyParam(c)`. Delete each handler's `guardPermission` call and the routes' local `actorOf`, `keyParam` and `toAssignment`.
- If the copy's own code imported `toAssignment` from `apps/web/src/api/routes/ai-agent-models.ts`, import it from `apps/web/src/api/services/ai/agent-models.ts` instead.
- If the copy removed a route the matrix test probes, delete that route's rows from `MATRIX` in `ai-routes-guards.test.ts`.

## Conflicts to expect

- `apps/web/src/api/routes/ai-usage.ts`, `traces.ts`, `evals.ts`, `feedback.ts`, `ai-prompts.ts`, `ai-agent-models.ts`, `budget-overrides.ts`, `knowledge.ts` → handler bodies were replaced by service calls → keep the copy's own handlers and extra checks, and call the kit's service for each rule instead of the copy's copy of it.

## Verify

- `pnpm test api apps/web/tests/api/ai-routes-guards.test.ts apps/web/tests/api/ai-reads-rules.test.ts apps/web/tests/api/feedback.test.ts apps/web/tests/api/traces.test.ts apps/web/tests/api/ai-usage.test.ts apps/web/tests/api/ai-prompt-models-rules.test.ts apps/web/tests/api/ai-prompts.test.ts apps/web/tests/api/agent-models.test.ts apps/web/tests/api/budget-overrides-rules.test.ts apps/web/tests/api/domain-budgets.test.ts apps/web/tests/api/knowledge-facts-rules.test.ts apps/web/tests/api/knowledge-review.test.ts apps/web/tests/api/knowledge-promote.test.ts` passes.
- `grep -nE "drizzle-orm|guardPermission|can\(c|isAdminLevel" apps/web/src/api/routes/ai-usage.ts apps/web/src/api/routes/traces.ts apps/web/src/api/routes/evals.ts apps/web/src/api/routes/feedback.ts apps/web/src/api/routes/ai-prompts.ts apps/web/src/api/routes/ai-agent-models.ts apps/web/src/api/routes/budget-overrides.ts apps/web/src/api/routes/knowledge.ts` prints nothing.
- `pnpm gate` passes.
