---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./http#RequestCtx
    change: compatible
---

## What changed

A unit's route can answer an ask on, and cancel, a run of its own agents with `ctx.answerAgentRun` and `ctx.cancelAgentRun`, under the unit's own route guard rather than the run's visibility.

- `RequestCtx.answerAgentRun(runId, { interruptId, status, payload? })` and `RequestCtx.cancelAgentRun(runId)` act on a run whose `agent_runs.domain` is the answering unit, as the signed-in person. The unit's route guard is the permission: run visibility, `approvers` and assignees are not asked, so a member who did not start the run may answer or cancel it.
- Another unit's run (a `dependsOn` edge included), another organisation's run and no run are the same 404; a core route is 403 `agent_outside_unit`. The answer keeps the kit route's validation (400), one-answer-wins (409 `interrupt_not_pending`), resume and activity row; the cancel keeps `cancelRunAs`'s transitions and activity row.
- The door is kit-internal: `answerUnitInterrupt`, `cancelUnitRun` and `UnitRunDeps` live in kit-agents `runs/internal/unit-door.ts` (a kit-internal entry kit-sdk and the test kit import), with the tails the kit routes share with it, `settleAnswer` and `cancelAndRecord`. kit-agents' public modules gain nothing; `answerInterrupt` and `cancelRunAs` behave as before.
- `@testkit/unit`'s `makeRequestCtx({ unitId })` carries the same door; without a `unitId` it is the core route's 403.
- CONCEPTS §16, `.claude/rules/kit/plugin-server.md` and the kit-agents and kit-sdk READMEs say so.

## How to apply

- Nothing to do for the kit's part: the changes are in `packages/kit-agents`, `packages/kit-sdk` and `packages/kit-testkit`, which the upgrade merges.
- A domain that answered or cancelled its own agent's runs through kit-agents internals (`getInterrupt`, `resolveInterrupt`, `resumeRun`, `requestCancel`…) guards its route with `ctx.guard(...)` and calls `ctx.answerAgentRun(runId, answer)` / `ctx.cancelAgentRun(runId)` instead, then deletes its copy.

## Conflicts to expect

- `packages/kit-agents/src/interrupts/asks.ts` and `packages/kit-agents/src/runs/run-actions.ts`, if the app edited `answerInterrupt` or `cancelRunAs`: their tails moved into `settleAnswer` / `cancelAndRecord` in `packages/kit-agents/src/runs/internal/unit-door.ts`; carry the app's edit into those.

## Verify

- `pnpm test api packages/kit-sdk/tests/api/route-agent-run-door.test.ts` passes.
- `pnpm gate` passes.
