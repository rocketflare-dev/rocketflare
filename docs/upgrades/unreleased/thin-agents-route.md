---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: [feature-agents]
requires_surfaces: [feature-agents]
manual: false
---

## What changed

The agents route is now thin: its CASL checks, run visibility, who may start, cancel, steer or answer, answer validation, the queries and the stream cursor moved into `services/agents/`, with behaviour unchanged.

- New `packages/kit-agents/src/runs/run-reads.ts` (`requireRun`, `settleOnRead`, `loadRun`, `listRuns`, `getRunRow`, `getRunDetail`, `getRunAgui`, `getRunTimeline`), `run-actions.ts` (`assertMayStart`, `agentsOpenTo`, `bindableAgentsOpenTo`, `startRun`, `startRunBatch`, `cancelRunAs`, `steerRun`) and `asks.ts` (`answerInterrupt`, `listInterruptInbox`, `addressedToSql`).
- `visibility.ts` gains `AgentDirectory`, `approversFor` and `canAnswerRun`; `registry.ts` exports `agentDirectory`, the registry as those services take it; `interrupts.ts` gains `validateAnswer`; `run-stream.ts` gains `resolveStreamCursor`; `inventory.ts` gains `tenantInventory`.
- Each of those services asserts its own CASL action from `auth.ability` first (`assertCan` in the new `packages/kit-core/src/permissions/internal/assert-can.ts`, the same 403 `guardPermission` now throws through), then takes the RAW path id and checks it with `requireUuid` (which `uuidParam` now calls), so the 403-before-404 order is unchanged.
- `agentStats(db, { tenantId, auth }, days)` replaces `agentStats(db, { tenantId, visible }, days)` and applies `visibleRunsSql(auth)` itself; `tenantInventory` takes `ability`.
- `apps/web/src/api/routes/agents.ts` keeps every path, status code, error code, message and body; each handler is now validate, one service call with `auth`, respond — no `guardPermission`.
- New `packages/kit-agents/tests/api/agent-run-rules.test.ts` tests those rules at the service layer, without HTTP.

## How to apply

- Take the kit's new `packages/kit-core/src/permissions/internal/assert-can.ts`, and the kit's `guardPermission` in `packages/kit-core/src/http/middleware/internal/permissions.ts` and `uuidParam` in `packages/kit-core/src/http/route-helpers.ts`, both of which now call it.
- Take the kit's `packages/kit-agents/src/runs/run-reads.ts`, `run-actions.ts` and `asks.ts`, and the kit's additions to `visibility.ts`, `interrupts.ts`, `run-stream.ts`, `inventory.ts`, `stats.ts`, `hitl.ts` (a comment) and `registry.ts` (`agentDirectory`, plus the `import type { AgentDirectory } from './visibility'` line).
- If the copy has not edited `apps/web/src/api/routes/agents.ts`, take the kit's file unchanged.
- If the copy has edited `apps/web/src/api/routes/agents.ts`, keep the copy's edits and replace the logic in each kit handler with the service the kit's handler now calls: `GET /` → `agentsOpenTo(auth, agentDirectory, listAgentInfo())`; `GET /bindable` → `bindableAgentsOpenTo`; `GET /inventory` → `tenantInventory`; `GET /runs` → `listRuns` then `paginated(items, total, query)`; `POST /runs` → `startRun`; `POST /runs/batch` → `startRunBatch`; `GET /runs/:id` → `getRunRow` (`?events=0`) or `getRunDetail`; `GET /runs/:id/timeline` → `getRunTimeline`; `GET /runs/:id/agui` → `getRunAgui`; `GET /runs/:id/agui/stream` → `loadRun`, then `resolveStreamCursor`, then `streamRunAgui`; `POST /runs/:id/cancel` → `cancelRunAs`; `POST /runs/:id/interrupts/:interruptId` → `answerInterrupt`; `POST /runs/:id/steering` → `steerRun`; `GET /interrupts` → `listInterruptInbox` then `paginated`. Pass `auth` from `withAuthAndDb(c)` (it carries `ability`), pass a path id as `c.req.param('id')` rather than `uuidParam(c, 'id')`, and delete the handler's `guardPermission` call: the service makes that check now. Delete the route's local `visible`, `approversFor`, `canAnswer`, `loadRun`, `requireRun`, `settleOnRead`, `assertMayStart`, `resolveStreamCursor`, `validateAnswer` and `addressedTo` functions once nothing in the route calls them.
- If the copy's own code calls `agentStats`, pass `{ tenantId, auth }` instead of `{ tenantId, visible: visibleRunsSql(auth) }`.
- If the copy's own code imported one of those route-local functions, import its service replacement from `apps/web/src/api/services/agents/` instead: `canAnswer(auth, run)` is now `canAnswerRun(auth, agentDirectory, run)` and `addressedTo(db, auth, tenantId, userId)` is now `addressedToSql({ db, tenantId, auth, agents: agentDirectory })`.
- Take the kit's `packages/kit-agents/tests/api/agent-run-rules.test.ts` unchanged.

## Conflicts to expect

- `apps/web/src/api/routes/agents.ts` → nearly every handler body was replaced by a service call → keep the copy's own handlers and extra checks, and call the kit's service for each rule instead of the copy's copy of it.
- `apps/web/src/api/services/agents/registry.ts` → `agentDirectory` was added after `isAgentKey` → keep it beside any agents the copy registered.

## Verify

- `pnpm test api packages/kit-agents/tests/api/agent-run-rules.test.ts packages/kit-agents/tests/api/agent-run-routes.test.ts packages/kit-agents/tests/api/agent-interrupt-routes.test.ts apps/web/tests/api/agent-runs.test.ts` passes.
- `grep -nE "db\.select|drizzle-orm|canSeeRun|isRunAdmin|guardPermission" apps/web/src/api/routes/agents.ts` prints nothing.
- `pnpm gate` passes.
