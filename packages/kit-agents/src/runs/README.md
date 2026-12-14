# kit-agents: runs (`runs/`)

Part of `@rocketflare/kit-agents` (the package guide is `packages/kit-agents/README.md`). Runs as
people and the kit read and act on them: the run store (enqueue, claim, settle, cancel), reading a
run, starting and cancelling one as a person, the live stream and its AG-UI projection, who may see
a run, what a run is about, the settled event and follow-ups, the timeline, stats, Home and the
sweeps. How a run executes is `src/runtime/README.md`. How it works: `docs/CONCEPTS.md` §9.

## The modules

| File | What |
|---|---|
| `internal/runs.ts` | the run store (below): `enqueueRun`, `enqueueRunBatch`, `claimRun`, the settles, `parkRun` / `resumeRun`, `nudgeOrRestartInstance`, `expireParkedRun`, `appendEventAtomic`, `runOnce` / `claimEffect`, the checkpoint, `requestCancel`, `sweepRun`, `reconcileRun`, `assertCapacity`, `wakeParent` |
| `internal/unit-door.ts` | a unit's own door to the runs of its own agents, kit-internal (kit-sdk's `RequestCtx.answerAgentRun` / `cancelAgentRun` and `@testkit/unit`'s `makeRequestCtx` call it): `answerUnitInterrupt(deps, answer)` and `cancelUnitRun(deps, runId)` over `UnitRunDeps` (`db`, `tenantId`, `unitId`, `user`, `actor`, `runs`, `realtime`, `defer`). The run must be the unit's (`agent_runs.domain`) and the tenant's, else 404; no ability, visibility, `approvers` or assignee is asked: the unit's route guard decided. Also the tails the kit routes share with it: `settleAnswer` (steps 4–8 of `answerInterrupt`) and `cancelAndRecord` (`cancelRunAs`'s `requestCancel` and activity row) |
| `internal/feature-gate.ts` | an agent's flag (`meta.feature`) on the doors with no person in hand: `assertAgentFeatureOnForTenant(db, cfg, host, agents, tenantId, key)` reads the organisation's features (`tenantFeatures`, no user) only for an agent that names a flag, and throws `agentFeatureDisabled(key)` (404 `feature_disabled`, also what `assertMayStart` throws). Called by the sdk's background `startAgentRun`, `startForEvent` (triggers, follow-ups, `startBoundAgent`) and `ctx.spawn` before a child exists |
| `internal/settled.ts` | a run's settle as the kit's event `kit.agent-run.settled`: `announceRunSettled(db, { jobs, units, logger }, params)`, called by the Workflow body inside `finish` (and inside `claim` when the run was settled before it ran), by `settleOnRead` (deferred, after the response) and by the lost-runs sweep when they settle a run, once per run (`run:<id>`), never throws; `runSettledAudience(units, domain)` (the kit's subscribers, the run's unit, a unit that `dependsOn` it); `runFollowUpDepth` (a child's is its parent's, a run triggered by a settle is one more than the settled run's; a missing event reads as the cap); `settledPayload` (identifiers only) |
| `internal/triggers.ts` | agents started by events: an agent's `triggers` (automatic) and `bindable` (opt-in, started only when a subject names the agent), and `startFollowUp`, a follow-up to a settled run. Both end in `enqueueRun`, so everything a start enforces applies; the idempotency key is `event:<event id>`, so an event starts an agent at most once however often delivery is retried. The run has no requester and carries the event as `trigger_event` / `trigger_event_id` |
| `internal/visibility.ts` | who sees a run, the one rule every run read shares: `canSeeRun` (the requester, or `isRunAdmin`: `seesAllRows` and an unconditional `update AgentRun` in the run's unit), `visibleRunsSql` (the same as SQL; `undefined` for tenant admin and above, else own OR `domain IN adminUnitsOf(auth)`), `adminUnitsOf` (the units a grant makes the viewer admin of; `[]` with no grants). Also who may ANSWER: `approversFor(agents, key)` (default `'requester'`) and `canAnswerRun(auth, agents, run)` (`'admin'` means `isRunAdmin`, else `canSeeRun`). `agents.unitOf(key)` is what `enqueueRun` stamps on `agent_runs.domain`. The registry arrives as an `AgentDirectory`, never imported here |
| `internal/subject.ts` | a run's subject (`{ type, id }` on `subject_type` / `subject_id`): `subjectOf(row)`, `subjectColumns(subject)`, `runAudience(db, run, matrix)` (who `canSeeRun` admits, read without a session: the run's admins, the roles reading every run (not a `groups` run), the requester while a member and, for a `groups` run, those granted in the unit; `matrix` is `roleMatrixOf(units)`), `nudgeSubject(db, realtime, run, matrix)`: ONE `entity.changed { entity: type, id }` to that audience per state change, a no-op without a subject. Called at `enqueueRun`, `claimStep`, each exit of `executeRun`, `finishStep`, `expireParkedRun`, every `requestCancelOne` branch, and `settleOnRead` / `sweepRun` when the reconcile moved the status. A subject is a label: no lock (one run per record is `concurrencyKey`), no grant (listing by it goes through `visibleRunsSql`), and `ctx.spawn` children inherit it |
| `run-reads.ts` | reading runs as a person, the visibility rule applied inside: `requireRun(scope, id)` (the tenant and `canSeeRun`, or an assignee of one of its asks; else the same 404 as none), `settleOnRead({ db, runs, agents, realtime, settled, defer }, row, { lastEventAt? })` (`reconcileRun`, then `expireParkedRun`; a run it settles is announced through `defer`), `loadRun` (both), `listRuns(scope, query)` → `{ items, total }` (top-level unless `parentRunId`; `requestedBy` joined through the tenant-filtered row), `getRunRow` (`?events=0`), `getRunDetail`, `getRunAgui`, `getRunTimeline`. `scope = { db, tenantId, auth: RunCaller }`; every entry point asserts `read AgentRun` first, `requireRun`, then `requireUuid` on the raw id |
| `run-actions.ts` | acting on runs as a person: `assertMayStart(auth, agents, key)` (404 `domain_unavailable` when the unit is closed, then 404 `feature_disabled` when the agent's `meta.feature` is not in `auth.features`), `agentsOpenTo` (which omits both, and an agent whose `meta.startedBy` is `'unit'` to anyone but a run admin of its unit), `bindableAgentsOpenTo(auth, agents, units, event)` (400 `event_unknown` for a name no unit in `units` declares), `startRun` (a deduplicated run the caller cannot see is a bare 409; `strict` gives 409 with `runId`; a `startedBy: 'unit'` agent is 403 `agent_unit_only` to a non-admin of its unit unless unit code starts it, `door: 'unit'`), `startRunBatch` (the same 403), `cancelRunAs`, `steerRun` (both 404 unless `canSeeRun`). Deps `{ db, tenantId, auth, realtime, defer }` (plus `cfg`, `runs`, `agents` to start); activity rows go through `defer`. Asserts `read` (the lists), `create` (start) or `update AgentRun` (cancel, steer) from `auth.ability` first. The cancel's tail (`requestCancel` and the activity row) is `cancelAndRecord` in `internal/unit-door.ts`, shared with a unit's own door. |
| `run-stream.ts` | `GET /runs/:id/agui/stream`: `runStreamBody` tails `agent_run_events` on ONE connection (`tailRunEvents`, bounded by `RUN_STREAM_TAIL_LIMIT`) through `createRunProjector`. `{ now, sleep, recheckMs }` are injected; every `RUN_STREAM_RECHECK_MS` it asks `viewerMayRead` (the credential resolved again, the tenant, `requireRun`) and closes on a no (`access_lost`). A parked run needs no branch: `finish` answers `awaiting_input` with the interrupt outcome and the connection closes. `resolveStreamCursor({ afterSeq, lastEventId })` is the resume cursor the route resolves before the first frame |
| `agui-projection.ts` | `projectRunToAgui(run, events, { interrupts, artifacts })`: a FOLD over `createRunProjector(run) → { head, push, finish }`; `finish` takes the run as an ARGUMENT (in a stream the row changes underneath). PURE: event row ids ARE the AG-UI message and tool-call ids; `threadId = runId`. Tool calls pair on `data.toolCallId ?? name` while the EMITTED id stays `event.id`. The log says WHERE an ask or artifact appeared, the table what became of it; a row whose entry is absent is skipped, never invented. `awaiting_input` with pending asks ends `RUN_FINISHED { outcome: { type: 'interrupt' } }` (`'interrupt'`, not `'interrupted'`); with NO pending ask, no terminal event (the window before `resumeRun`). A settled `cancelled` run is `RUN_FINISHED { outcome: { type: 'cancelled' } }` (AG-UI's own outcome; never a `RUN_ERROR`: a cancel is a status) |
| `timeline.ts` | the inspector: `runTimeline(db, cfg, agents, run)` → `AgentRunTimeline`: events (minus `text`), model turns (usage and stop reason, never the transcript), tool rows, effects (`spawn:` ones as `child`), decisions, asks and answers, children, by time; versions; spend, own and with descendants, against `budgetFor(cfg, meta.budget, run.budget)`. Read-only: it never settles |
| `internal/artifacts.ts` | `upsertArtifact`: **`key` is the upsert key** (a redraft replaces itself, safe on a retry); validated against the shared contract HERE, since the size caps keep a jsonb column bounded |
| `stats.ts` | per-agent stats for the agents page: runs, outcomes, tokens, cost and mean duration over a window, in three grouped queries whatever the number of agents; scoped by `visibleRunsSql` exactly as the runs list |
| `home.ts` | the agents part of Home: top-level runs per day by outcome and agent, and the newest runs; scoped exactly as the runs list |
| `sweeps.ts` | the runs' cron work, run by the package's unit: the nightly retention of the tool-loop journal (`AGENT_TRANSCRIPT_RETENTION_DAYS`), and the hourly sweep of lost runs (`sweepRun` per row) and the ask reminders. The audit record's retention is governance's (`../governance/audit-retention.ts`) |
| `run-actor.ts` | who a run acts as, and so what its own rows are written as: a system actor standing in for whoever asked for the run |
| `tables/` | `agent_runs`, `agent_run_events`, `agent_run_artifacts` |

## The run store (`internal/runs.ts`)

- `enqueueRun(db, cfg, runs, { agents, … })` (`runs` is `platform.runs`, an `AgentRunEngine | null`;
  every engine-touching function takes it in that position): validate → the tenant is active
  (`assertTenantActive`, 403 `tenant_suspended`; `enqueueRunBatch` too) → `idempotencyKey` (the run
  id is `idempotentRunId(tenant, agent, key)`; an existing row is the answer, `deduplicated`,
  settled or not; a `queued` hit with no instance gets one through `ensureInstance`; a failed
  `create()` DELETES the idempotent row so the retry starts afresh) → the slot's active run →
  `{ deduplicated: true }` → capacity (`assertCapacity`: kit-agents' `budgets/budgets.ts`
  `resolveBudgetChain` and `assertChainCapacity`, the tenant's own `AGENT_MAX_ACTIVE_RUNS_PER_TENANT`
  last, 429 `agent_runs_limit`) and the daily spend (429 `ai_budget_exceeded`) → insert `queued`
  (with `trace_id`) → `runs.create({ id: runId })`. No engine is a 503
  `agent_runs_not_configured`.
- `enqueueRunBatch`: non-exclusive agents only (else 400 `agent_exclusive`); ONE insert under a
  `batch_id`; ONE `createBatch()`, all or nothing, so on a throw each instance is created alone
  (`already exists` counts as started) and only a real failure settles its row `failed`.
- `claimRun` (`UPDATE … WHERE status IN (queued, running) RETURNING`, `attempt + 1`);
  `finishRun` / `failRun` / `cancelRun` settle only an ACTIVE row; `parkRun` (`running →
  awaiting_input`, **not** a settle: `finishedAt` stays NULL, the checkpoint is kept); `resumeRun`
  (`awaiting_input → running`); `nudgeOrRestartInstance` (`sendEvent`; on `instance.not_found` a
  NEW instance `<runId>-r1`, `-r2`…).
- `expireParkedRun(db, run, roles, realtime?, now?, wake?)`: with `wake = { runs, agents }` and
  `meta.hitl.onTimeout: 'reject'`, `rejectExpiredAsks` answers every expired ask `cancelled` by
  nobody, appends `interrupt.resolved` with `reason: 'timeout'`, then `resumeRun` and
  `nudgeOrRestartInstance`; otherwise it expires and cancels.
- `appendEventAtomic` (`seq` computed in SQL, one retry on `23505`); `runOnce` / `claimEffect`
  (`agent_run_effects`, unique `(run_id, key)`); `loadCheckpoint` / `saveCheckpoint` (cleared by
  every settle).
- `requestCancel(db, tenantId, runId, realtime, runs, settledBy, roles)` (all required, `null` when
  absent; `roles` is the app's matrix) cascades to every active child (and so down the tree) and,
  for a child it settled, wakes the parent. Per run: queued → cancelled; running →
  `cancelRequestedAt`; already cancel-requested → FORCE (`instance.terminate()` best-effort, settle
  `cancelled`). A route passes its platform's `runs`.
- `sweepRun` (the lost-runs cron's per-row repair: `ensureInstance` for a `queued` row with none,
  else `reconcileRun` then `expireParkedRun`; returns `none | dispatched | settled`).
  `reconcileRun`: `instance.status()`; `not_found` → failed; no engine → no-op; **a
  `{ lastEventAt }` inside `RECONCILE_LIVENESS_MS` (30 s) returns the row without touching the
  binding**, opted into per call site, never defaulted.

## Rules

- **Claim is the row, not the queue.** A retried step re-claims; a settled row is never rewritten.
  **Three status lists diverge on purpose:** `ACTIVE_RUN_STATUSES` (`queued|running|awaiting_input`)
  for the exclusive index, `findActiveRun`, `settle()`, `saveCheckpoint` and every terminal write;
  `CLAIMABLE_RUN_STATUSES` (`queued|running`) for `claimRun` ONLY; `finishStep`'s backstop keeps its
  own inline `queued|running`: widening it turns every parked run into a `failed` row.
- **Exclusive is the partial unique index** `agent_runs_active_exclusive_idx` on `(tenant_id,
  agent_key, concurrency_key)` over active rows with a key. The slot: `input.concurrencyKey` when
  given (one active run per key, whatever `meta.exclusive` says), else `''` for an exclusive agent,
  else NULL (no slot, never `deduplicated`). A non-exclusive agent is the one to batch, and its
  per-run budget is what bounds a bad day.
- **An access rule lives in a service, never in the app's route** (`apps/web/src/api/routes/agents.ts`
  is scaffold an app may rewrite). Visibility, who may start, cancel, steer or answer, answer
  validation, list queries and the stream cursor are applied by `run-reads.ts`, `run-actions.ts`,
  kit-agents' `interrupts/` and `run-stream.ts`, and tested there
  (`packages/kit-agents/tests/api/agent-run-rules.test.ts`). **The ability check too:** a service a route calls
  asserts its own action from the `ability` it is passed; the route passes it and guards nothing.
  Every entry point takes `auth: RunCaller` (`internal/visibility.ts`: the viewer and `ability`; an
  `AuthContext` satisfies it) and opens with `assertCan(auth.ability, …)`
  (`packages/kit-core/src/permissions/internal/assert-can.ts`): `read AgentRun` for reads, the
  inbox, stats and `agentsOpenTo` / `bindableAgentsOpenTo`; `create` to start; `update` to cancel,
  steer and answer; `manage Group` for the inventory. Then `requireUuid` on a RAW path id, so a
  caller without the permission sees the 403 before a malformed id's 404. `streamRunAgui` asserts
  again on its own. No caller without a person reaches these entry points; a job or the runtime
  uses `internal/runs.ts` directly.
- **A new route that lists or reads runs calls `run-reads.ts`** (`@rocketflare/kit-agents/runs/run-reads`),
  which applies the visibility rule inside; never a role check alone. Kit code that reads runs
  another way uses `internal/visibility.ts`.
- **Reads:** `GET /runs/:id` reads the log, THEN settles (`settleOnRead`: `reconcileRun` with the
  log's newest `at` as `lastEventAt`, then `expireParkedRun`), THEN reads the asks. Asks read
  before the settle return a `pending` ask beside a `cancelled` run.
- **A READ stream inverts the terminal convention.** It owns nothing, so **no `RUN_ERROR` for its
  own failure**: it logs and closes, and closing with no terminal event means *reconnect*. The SSE
  **`id:` goes on the LAST frame of a row's group and on no other** (a mid-group drop must resume
  at the previous row). **`reconcileRun` exactly once, before the first frame, never in the loop**
  (nor any other Workflow or Durable Object subrequest). **Never a `: ping` frame in binary mode**
  (it is not valid protobuf). `?afterSeq=` beats `Last-Event-ID`; a garbage explicit cursor is a
  400, a garbage header is ignored.
- **The answer is the transition.** Answering an ask flips the interrupt row, then `resumeRun`,
  and only THEN `nudgeOrRestartInstance`; `sendEvent` carries `{ interruptId }` only: a payload on
  the wire would be a second source of truth. `instance.not_found` is recovered (`<runId>-r1`).
- **"After A, run B" is a trigger on `kit.agent-run.settled`, never code in A** (`internal/settled.ts`,
  `internal/triggers.ts`): the follow-up starts as A's requester, about A's subject, refused as their own
  start would be, once per settle, and stops at `RUN_FOLLOW_UP_MAX_DEPTH`. Never start it from A's
  `run()`: that neither happens once across a retry nor carries the depth.
- **The database is the truth, the WebSocket a nudge:** `agent_run_events` first, then
  `entity.changed { entity: 'agent-run', id }`.
- **Routes enqueue, never run:** a route calls `enqueueRun` (through `run-actions.ts`), never an
  agent's `run()`.

## Tests

Under `packages/kit-agents/tests/api/`: `agent-run-rules.test.ts`,
`agent-runs-non-exclusive.test.ts`, `agent-run-access.test.ts`, `agent-run-routes.test.ts`,
`agent-run-stream.test.ts`, `agent-run-subject.test.ts`, `agent-run-settled.test.ts`,
`agent-run-settled-off-step.test.ts`, `agent-run-domains.test.ts`, `agent-sweeper.test.ts` and
`agent-stats.test.ts`. In an app the gate never runs them; run them over an app with
`pnpm test --kit kit-agents api packages/kit-agents/tests/api/agent-run-rules.test.ts`.
The example agent's: `apps/web/tests/api/agent-runs.test.ts`; the timeline model's:
`packages/kit-ui/tests/config/run-timeline.test.ts`.
