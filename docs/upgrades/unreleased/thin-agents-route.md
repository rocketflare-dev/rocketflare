---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: [feature-agents]
requires_surfaces: [feature-agents]
manual: false
---

## What changed

The agents route is now thin: who sees a run, who may start, cancel, steer or answer, answer validation, the run and inbox queries and the stream cursor moved into `services/agents/`, with behaviour unchanged.

- New `apps/web/src/api/services/agents/run-reads.ts` (`requireRun`, `settleOnRead`, `loadRun`, `listRuns`, `getRunRow`, `getRunDetail`, `getRunAgui`, `getRunTimeline`), `run-actions.ts` (`assertMayStart`, `agentsOpenTo`, `bindableAgentsOpenTo`, `startRun`, `startRunBatch`, `cancelRunAs`, `steerRun`) and `asks.ts` (`answerInterrupt`, `listInterruptInbox`, `addressedToSql`).
- `visibility.ts` gains `AgentDirectory`, `approversFor` and `canAnswerRun`; `registry.ts` exports `agentDirectory`, the registry as those services take it; `interrupts.ts` gains `validateAnswer`; `run-stream.ts` gains `resolveStreamCursor`; `inventory.ts` gains `tenantInventory`.
- `apps/web/src/api/routes/agents.ts` keeps every path, status code, error code, message and body; each handler is now validate, `guardPermission`, one service call, respond.
- New `apps/web/tests/api/agent-run-rules.test.ts` tests those rules at the service layer, without HTTP.

## How to apply

- Take the kit's `apps/web/src/api/services/agents/run-reads.ts`, `run-actions.ts` and `asks.ts`, and the kit's additions to `visibility.ts`, `interrupts.ts`, `run-stream.ts`, `inventory.ts`, `hitl.ts` (a comment) and `registry.ts` (`agentDirectory`, plus the `import type { AgentDirectory } from './visibility'` line).
- If the copy has not edited `apps/web/src/api/routes/agents.ts`, take the kit's file unchanged.
- If the copy has edited `apps/web/src/api/routes/agents.ts`, keep the copy's edits and replace the logic in each kit handler with the service the kit's handler now calls: `GET /` → `agentsOpenTo(auth, agentDirectory, listAgentInfo())`; `GET /bindable` → `bindableAgentsOpenTo`; `GET /inventory` → `tenantInventory`; `GET /runs` → `listRuns` then `paginated(items, total, query)`; `POST /runs` → `startRun`; `POST /runs/batch` → `startRunBatch`; `GET /runs/:id` → `getRunRow` (`?events=0`) or `getRunDetail`; `GET /runs/:id/timeline` → `getRunTimeline`; `GET /runs/:id/agui` → `getRunAgui`; `GET /runs/:id/agui/stream` → `loadRun`, then `resolveStreamCursor`, then `streamRunAgui`; `POST /runs/:id/cancel` → `cancelRunAs`; `POST /runs/:id/interrupts/:interruptId` → `answerInterrupt`; `POST /runs/:id/steering` → `steerRun`; `GET /interrupts` → `listInterruptInbox` then `paginated`. Delete the route's local `visible`, `approversFor`, `canAnswer`, `loadRun`, `requireRun`, `settleOnRead`, `assertMayStart`, `resolveStreamCursor`, `validateAnswer` and `addressedTo` functions once nothing in the route calls them; keep each handler's `guardPermission` call.
- If the copy's own code imported one of those route-local functions, import its service replacement from `apps/web/src/api/services/agents/` instead: `canAnswer(auth, run)` is now `canAnswerRun(auth, agentDirectory, run)` and `addressedTo(db, auth, tenantId, userId)` is now `addressedToSql({ db, tenantId, auth, agents: agentDirectory })`.
- Take the kit's `apps/web/tests/api/agent-run-rules.test.ts` unchanged.

## Conflicts to expect

- `apps/web/src/api/routes/agents.ts` → nearly every handler body was replaced by a service call → keep the copy's own handlers and extra checks, and call the kit's service for each rule instead of the copy's copy of it.
- `apps/web/src/api/services/agents/registry.ts` → `agentDirectory` was added after `isAgentKey` → keep it beside any agents the copy registered.

## Verify

- `pnpm test api apps/web/tests/api/agent-run-rules.test.ts apps/web/tests/api/agent-run-routes.test.ts apps/web/tests/api/agent-interrupt-routes.test.ts apps/web/tests/api/agent-runs.test.ts` passes.
- `grep -nE "db\.select|drizzle-orm|canSeeRun|isRunAdmin" apps/web/src/api/routes/agents.ts` prints nothing.
- `pnpm gate` passes.
