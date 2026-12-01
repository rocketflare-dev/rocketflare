---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The usage, traces, evals and feedback routes are now thin: each CASL check, the rater rules and the response parsing moved into services, with behaviour unchanged.

- `apps/web/src/api/services/ai/usage.ts` gains `usageSummaryAs` (`manage AiConfig`, then 400 `invalid_range`); `services/traces.ts` gains `listTracesAs` / `getTraceAs` (`read Trace`); `services/evals.ts` gains `exportEvalCaseAs` (`read Feedback`, answers `{ case, containsTenantData: true }`); `services/feedback.ts` gains `feedbackActorOf`, `recordFeedbackAs`, `withdrawFeedbackAs`, `myFeedbackAs` (`create Feedback`) and `listFeedbackAs` (`read Feedback`).
- Each entry point asserts its CASL action from `auth.ability` first (`assertCan`), before any query; the rater is derived from `auth`, never the request.
- `routes/ai-usage.ts`, `traces.ts`, `evals.ts` and `feedback.ts` keep every path, status code, error code and body; each handler is validate, one service call with `auth`, respond.
- New tests: `apps/web/tests/api/ai-routes-guards.test.ts` (every endpoint of the AI, budget and MCP routes × every role, the 403-before-404 order, other-tenant ids, the dark features) and `apps/web/tests/api/ai-reads-rules.test.ts`.

## How to apply

- Take the kit's versions of `apps/web/src/api/services/ai/usage.ts`, `apps/web/src/api/services/traces.ts`, `apps/web/src/api/services/evals.ts` and `apps/web/src/api/services/feedback.ts`, and the kit's new `apps/web/tests/api/ai-routes-guards.test.ts` and `apps/web/tests/api/ai-reads-rules.test.ts`.
- If the copy has not edited `apps/web/src/api/routes/ai-usage.ts`, `traces.ts`, `evals.ts` or `feedback.ts`, take the kit's version of each unedited file unchanged.
- If the copy has edited one of them, keep the copy's edits and replace each kit handler's logic with the service call the kit's handler now makes: `GET /api/ai/usage/summary` → `usageSummaryAs({ db, tenantId, auth }, query)`; `GET /api/traces` → `listTracesAs({ db, cfg, tenantId, auth }, query)`; `GET /api/traces/:id` → `getTraceAs(…, id)`; `GET /api/evals/export` → `exportEvalCaseAs({ db, tenantId, auth }, query)`; `POST /api/feedback` → `recordFeedbackAs({ db, tenantId, auth, tracer }, body)` (201); `DELETE /api/feedback/:target/:targetId` → `withdrawFeedbackAs`; `GET /api/feedback/mine` → `myFeedbackAs`; `GET /api/feedback` → `listFeedbackAs`. Delete each handler's `guardPermission` call and the route's local `actorOf`.
- If the copy removed a route the matrix test probes, delete that route's rows from `MATRIX` in `ai-routes-guards.test.ts`.

## Conflicts to expect

- `apps/web/src/api/routes/ai-usage.ts`, `traces.ts`, `evals.ts`, `feedback.ts` → handler bodies were replaced by service calls → keep the copy's own handlers and extra checks, and call the kit's service for each rule instead of the copy's copy of it.

## Verify

- `pnpm test api apps/web/tests/api/ai-routes-guards.test.ts apps/web/tests/api/ai-reads-rules.test.ts apps/web/tests/api/feedback.test.ts apps/web/tests/api/traces.test.ts apps/web/tests/api/ai-usage.test.ts` passes.
- `grep -nE "drizzle-orm|guardPermission|can\(c|isAdminLevel" apps/web/src/api/routes/ai-usage.ts apps/web/src/api/routes/traces.ts apps/web/src/api/routes/evals.ts apps/web/src/api/routes/feedback.ts` prints nothing.
- `pnpm gate` passes.
