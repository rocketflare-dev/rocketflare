---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Kit code now starts, wakes and cancels agent runs through the platform's `runs` member instead of the `AGENT_RUN_WORKFLOW` binding, and `worker.ts` declares the Workflow class from `createAgentRunWorkflow(kit)`.

- `cloudflarePlatform(env, config).runs` is the `AGENT_RUN_WORKFLOW` binding itself and `.versionId` is `CF_VERSION_METADATA.id` (`packages/kit-platform-cloudflare/src/runs.ts`). Both are `null` without the binding. Every member of the platform is now built; nothing falls back to `EMPTY_PLATFORM` there.
- Behaviour is unchanged: no engine is still 503 `agent_runs_not_configured` before any row is written, the 429 active-run cap is still checked before an instance is created, a wake with no engine is a no-op, and a gone instance is restarted as `<runId>-r1`.
- Every function that took `env: AgentRunsEnv` takes `runs: AgentRunEngine | null` in the same position: `enqueueRun`, `enqueueRunBatch`, `requestCancel` (now `(db, tenantId, runId, realtime, runs)`, both required), `requestCancelOne`, `terminateInstance`, `sendResumeEvent`, `nudgeOrRestartInstance`, `wakeParent`, `rejectExpiredAsks`, `reconcileRun`, `sweepRun`, `cancelChildren`, and `runSweepLostRuns` (the lost-run cron task passes `ctx.platform.runs`). Service deps that held `env` for this (`RunStartDeps`, `RunSettleDeps`, `AnswerDeps`, `SpawnDeps`, the cancel deps, `StartContext`, `setTenantSuspendedAs`) hold `runs` instead. `AgentRunsEnv` and `AgentRunWorkflowBinding` are deleted; `AgentRunEnv` is `{ JOBS_QUEUE? }`.
- The step bodies take the run's platform: `claimStep(db, platform, …)`, `finishStep(db, platform, …)`, and `executeRun`'s `options.platform` is `RunPlatform` (`ai`, `realtime`, `runs`, `versionId`); the `hub` options are gone. `checkRunVersion` takes `platform` in place of `env`.
- `runAgentRun(params, step, deps)` requires `deps.config` and `deps.platform`; it no longer defaults to `EMPTY_PLATFORM`. `packages/kit-platform-cloudflare/src/agent-run.ts` exports `createAgentRunWorkflow(kit)`, a class factory that builds `kit.config(env)` and `kit.platform(env, config)` once per `run()`.
- `kit.platform` carries an explicit `Platform` return type: inferred, it would be circular through the generated `AGENT_RUN_WORKFLOW` type.
- The plugin API's signatures are unchanged (`ctx.startAgentRun`, `agentRunStarter`). `@testkit/unit` adds `RecordingRunEngine`, a neutral fake of `platform.runs`; `RecordingWorkflow` in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts` is now that class under its old name.

## How to apply

- Take the kit's `apps/web/src/platform/cloudflare/{runs,platform}.ts`, `apps/web/src/api/workflows/{agent-run,agent-run-body}.ts`, `apps/web/src/api/services/agents/{runs,runtime,children,versions,definition,asks,run-reads,run-actions,triggers}.ts`, `apps/web/src/api/services/{admin,admin-console}.ts`, `apps/web/src/api/routes/{agents,admin}.ts`, `packages/kit-core/src/jobs/internal/scheduled.ts`, `packages/kit-sdk/src/agent-runs.ts`, `apps/web/tests/mocks/{runs,bindings}.ts` and `packages/kit-testkit/src/unit.ts`.
- In `apps/web/src/worker.ts`, replace the `AgentRunWorkflow` class with `export class AgentRunWorkflow extends createAgentRunWorkflow(kit) {}` (import it from `./api/workflows/agent-run`). Keep it a class: an `export const` makes the generated binding `any`.
- In `apps/web/src/kit.ts`, give `platform` the return type `Platform` (`import type { Platform } from './platform/types'`).
- Wherever the copy's own code passes `c.env` (or `env`) to one of the functions above, pass `platformOf(c).runs`; in a job handler, `ctx.platform.runs`. A copy's own call to `requestCancel` passes both `realtime` and `runs` explicitly.
- A test of the copy's own that calls them with an env wraps it: `testRuns(env)` for `runs`, `testPlatform(env)` for a step body's `platform` (`packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`). A test that instantiated `AgentRunWorkflow` declares `class AgentRunWorkflow extends createAgentRunWorkflow(kit) {}` with `kit` from `@/kit`.

## Conflicts to expect

- `apps/web/src/worker.ts` or `apps/web/src/kit.ts` edited by the copy → the Workflow lines changed → keep the copy's lines and take the kit's `AgentRunWorkflow` and `platform` lines.
- A route or service the copy edited among those listed above → an `env` argument became `runs` → keep the copy's edits and pass `platformOf(c).runs`.
- A copy test that calls `claimStep` / `finishStep` with `env` or passes `hub` → fails to compile → pass `testPlatform(env)` and drop `hub`.

## Verify

- `pnpm typecheck` passes and leaves `apps/web/worker-configuration.d.ts` unchanged (`AGENT_RUN_WORKFLOW` is still a typed `Workflow`).
- `pnpm test config packages/kit-platform-cloudflare/tests/config/platform-runs.test.ts` and `pnpm test api packages/kit-agents/tests/api/agent-run-engine.test.ts apps/web/tests/api/agent-run-workflow.test.ts` pass.
- Under `pnpm dev`, starting an agent from the Agents page creates a run that reaches `succeeded` (or parks on its ask and resumes when answered).
- `pnpm gate` passes.
