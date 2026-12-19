# kit-agents: the runtime (`runtime/`)

Part of `@rocketflare/kit-agents` (the package guide is `packages/kit-agents/README.md`). Executing
a run: the durable body the Workflow runs, the step bodies, and the primitives an agent's `run()`
is handed (`ctx.once`, `ctx.decide`, `ctx.spawn`, `ctx.map`, the journal, cancellation, version
checks), plus replay, which drives those primitives over a past run. How runs are started, read,
streamed and settled is `src/runs/README.md`. How it works and its known gaps:
`docs/CONCEPTS.md` §9.

## The modules

| File | What |
|---|---|
| `internal/agent-run-body.ts` | `runAgentRun(params, step, { env, openDatabase, config, platform, units, agents?, maxInterruptRounds })`: the run's durable body, written against the neutral `Step` in `packages/kit-core/src/platform/types.ts`, so it ports to another workflow engine unchanged. `openDatabase` is REQUIRED (the host's `database(env, config)`, called once per step). `units` is REQUIRED (`host.units`, who hears the run's settle: `finish`, and `claim` for a run already settled, call `announceRunSettled` inside the step, so a replay announces nothing new). `platform` is REQUIRED: `realtime` takes the nudges, `ai` the hosted models, `runs` starts and wakes other runs, `versionId` is recorded. `agents` defaults to the directory the agents unit in `units` carries (`agentDirectoryOf(units)`, which throws `AgentDirectoryMissingError` for a list without it); nothing here imports the app's registry. `withStepDatabase` opens and closes one database client per step. The Cloudflare class that runs it is kit-platform-cloudflare's `agent-run.ts` |
| `internal/runtime.ts` | the step bodies as plain functions: `claimStep(db, platform, …)`, `executeRun(db, cfg, env, …)`, `finishStep(db, platform, …)` (below) |
| `internal/decisions.ts` | `ctx.decide`: `createDecide(deps)` → `(key, { state, questions })`, plus `.sift(key, …)` (one request, the same `noul` per item, kept at `threshold`) and `.pick(key, …)` (one `choice` over the items and `none`). **Recorded once per `(run_id, key)`** in `agent_run_decisions`: a re-entered `run()` gets the stored answers (`replayed: true`); the same key with a different `questions_hash` throws `DecisionKeyConflictError`. The engine resolves LAZILY (`resolveDecisions`). A fresh call writes the `decide <key>` span, the row, the usage (`agent:<key>:decide`: once per ask for TypeSafe; per model call, from the metered client, for the `llm_self_report` fallback), then a `decision` event with answers in QUESTION order (jsonb reorders keys, so the row cannot be the source) |
| `fanout.ts` | `withFanout(base)` attaches `scope` and `map`. A scope prefixes every keyed primitive (`once`, `decide` and `sift`/`pick` through `decideWithShapes`, `interrupt`, `artifact`, `step`, and the journal's loop keys) with `<prefix>/` and has NO checkpoint: a loop inside one resumes through its journal. `map` runs item `i` as `once('key[i]', () => fn(item, scope('key[i]')), { replay: 'inner' })`, at most `min(concurrency ?? 4, AGENT_MAP_MAX_CONCURRENCY = 6)` at once; the first real error stops scheduling and is thrown after in-flight items settle; `InterruptRequested` does NOT stop scheduling: every ask merges into one `InterruptRequested`, in item order (one park) |
| `children.ts` | `ctx.spawn`: `createSpawn({ db, cfg, runs, run, meter })` → `{ spawn, settled }`. A child's id comes from `spawn:<parent>:<key>`; a new child is enqueued only after `meter.check()`, with `budget: remainingBudget(...)` and `parentRunId`. `succeeded` → the output through `runOnce('spawn:<key>')`; `failed` or `cancelled` → `ChildRunFailedError` (code `agent_child_failed`); else `ChildRunPending`. `settled()` is awaited before the park, so every spawn of a `Promise.all` exists. `wakeParent` (in `runs/internal/runs.ts`, re-exported) resumes a parent `awaiting_input` with children, none active and no pending ask; `cancelChildren` |
| `cancel.ts` | cancel in flight: `watchCancel(isRequested, { intervalMs })` → `{ signal, stop }` (a failed poll is logged, never read as a cancel; always `stop()` in `finally`); `abortableChatClient(client, signal)` passes the signal and races every `complete` / `stream` step against it, rejecting with `AgentCancelledError` |
| `keys.ts` | key safety. `effectKey(label, inputs?)`: the label, or `label#<12 hex>` over the inputs as jsonb stores them (`stableStringify`); `attemptKeys(primitive).claim(key)` throws `EffectKeyConflictError` (`agent_effect_key_conflict`, `primitive`, `key`) on a key's SECOND use in one attempt. The runtime claims every `ctx.once` key and every journal loop key; replay claims the same ones. `executeRun` fails the run on it with that event code, never retried |
| `recording.ts` | the runtime's own timeline rows: `recordingChatClient(client, emit, { invocation })` wraps `ctx.chat.client`, each call a `tool.start` / `tool.end` pair, `kind: 'model'`, id `model:<invocation>:<n>`, the end in a `finally`; `modelCallSummary` / `answerShape` (counts, never text); `loopEventSink(emit)` is `ctx.journal.onEvent`, a loop's default rows (input clipped at `RECORDED_INPUT_CHARS`, results through `summariseToolResult`). Replay passes the same sink |
| `turns.ts` | the journal over `agent_run_turns` (`createTurnJournal(db, tenantId, runId)` → `ctx.journal`): `open(loopKey)` claims the key and loads the loop's rows in ONE query (`loopRowsOf`, shared with replay; a row that does not parse is "not recorded"); model turns upsert on `(run, loop, turn)`; tool rows go `started` → `settled` on `(run, loop, toolCallId)`; `forgetToolCall` deletes a `started` marker whose handler asked a person. `reemitServed: false`. `loadRunTurns` reads every loop of a run, for replay. What is SERVED is the loop's decision (kit-ai's `tool-loop/agent-loop.ts`), never this file's |
| `versions.ts` | version pinning: `checkRunVersion` at the top of every attempt (after the cancel check). The same `meta.version` records `worker_version_id` if it moved. A different one follows `versionPolicyOf(meta)` (`pinned` means `fail`): `continue` moves the row forward with a `status` event `reason: 'version_changed'`; `fail` settles `failed`, code `agent_version_changed`; `rerun` calls `cancelRun` FIRST (it frees an exclusive slot), then `enqueueRun({ idempotencyKey: 'rerun:<id>' })` carrying `parentRunId` and `budget`, with an event `reason: 'version_rerun', rerunRunId`. `assertVersionMeta` refuses a pinned agent with another policy and a non-integer version; a test runs it over every registered agent |
| `internal/replay.ts` | `replayRun(db, cfg, env, run, agent, { mode, logger })` (`recordingRunRow(agents, recording, tenantId, userId)`) runs an agent's CURRENT code over one settled run → a `ReplayResult` (`verdict`, `outputDiff`, per-decision status, `misses`, refused `writes`, `reran`). The context answers from the record: a tool loop's turns and results from its journal (`replayJournal`: the same `request_hash` and `system_hash` are `served`; a changed one is served as `drift` in strict mode and asked in live mode; `reemitServed: true`; a strict miss is keyed `<loop> turn <n>`); other chat calls and tool handlers are misses in `strict` and real in `live`. `orderDriftOf(recorded, asked)` compares the top-level `once:` / `decide:` keys both sides asked (`steering:`, `notify:` and `tool:` effects and `ctx.map` items excluded); a drifted turn or an `orderDrift` makes the verdict `differs`. **Read-only twice over:** a READ ONLY transaction, and `ctx.db` refuses `insert`, `update` and `delete` before the SQL is sent. Driven only by `pnpm web agent:replay` (`apps/web/scripts/agent-replay.ts`, over `packages/kit-tools/src/dev/agent-replay.ts`) |
| `tables/` | `agent_run_decisions`, `agent_run_effects` (unique `(run_id, key)`: the `ctx.once` guarantee), `agent_run_turns` (the journal) |

## The durable body

The shape: `step.do('claim')` → a LOOP of `step.do('execute#N', { retries: { limit: 2, delay:
'10 seconds', backoff: 'exponential' }, timeout: '10 minutes' })` and, whenever that returns
`awaiting_input`, `step.waitForEvent('resume#N', { type: AGENT_RESUME_EVENT, timeout:
cfg.AGENT_INTERRUPT_TIMEOUT })` → `step.do('finish')`. The bodies are the plain functions of
`internal/runtime.ts` (tests call them with `db` and a test platform); the body only wires steps and
opens and closes ONE database client per step (`withStepDatabase`, an awaited `close()` in
`finally`). A step's return value is a small serialisable object, never a row, and holds no
text: the platform stores it outside the database's region. `ExecuteOutcome` is `{ runId, status,
interruptIds?, errorCode? }`, `errorCode` one of `RUN_ERROR_CODES`; the failure's sentence is
written to the `agent_runs` row's `error` (`tests/api/agent-run-outcome.test.ts`).
Tracing: `execute#N` passes `{ round }` so the attempt's span is named for its step, and only
`finish` passes `{ cfg }` to `finishStep`, which records the run's root span: one root per run, so
the `expire#N` call must not.

**A step name is its IDENTITY to the platform**, so every name inside the loop carries its round.
A fixed `'execute'` called a second time replays the first call's cached result: the run re-asks
the question it already had answered, and the bug reads as "the agent ignored my approval".
`apps/web/tests/api/agent-run-workflow.test.ts` asserts the recorded names are distinct per round,
and `packages/kit-agents/tests/api/agent-run-engine.test.ts` runs the body on an engine that replays it
(`RecordingRunEngine.serve`), where a repeated name answers its recorded result exactly as on
Workflows.

Three more things the loop holds:

- **The resume payload is ignored on purpose.** The answer is already an `agent_run_interrupts`
  row, written by the resolve path, which also flips `awaiting_input → running` BEFORE it wakes the
  instance. `execute#N+1` re-enters `run()` from the top and reads it. That is what lets
  `nudgeOrRestartInstance` create a fresh instance when the old one is gone: a new instance has no
  event to replay and needs none. `AGENT_RESUME_EVENT` is a constant because a `.` in the type is
  `workflow.invalid_event_type`.
- **The `try/catch` around `execute` lives inside the loop and clears `outcome`:** a previous
  round's `awaiting_input` falling through to `finish` would say the run is parked when it is not.
- **`MAX_INTERRUPT_ROUNDS` (32)** ends a runaway agent `failed`. A correctness guard, not a capacity
  one: the step budget is 10,000 and a round costs two steps.

**The whole tool loop lives in the ONE `execute` step by decision, not by omission.** One
`step.do` per model turn was investigated and rejected (`docs/CONCEPTS.md` §9, Known gaps). Steps do
not nest, so it would need `run()` outside a step, and Workflows replays everything outside a step.
Wall-clock time per step is unlimited, so a long run is a bigger `timeout`, not more steps; split
it per turn only on a profile showing CPU, not I/O, is the limit. What a retry of that one step
does NOT redo is the turn journal's job (`agent_run_turns`, `ctx.journal`, `docs/CONCEPTS.md` §9
"Durable loop"): each model turn and tool result is recorded as it settles, so a retry inside the
step is billed only for what it still owes.

Rules of the body: idempotent steps (the `agent_runs` row is the claim); cooperative cancel (poll
the row between turns); CPU is bounded PER STEP by `[limits] cpu_ms`; no `waitUntil`: await
everything, including nudges (`createStepRealtime(platform.realtime, logger).settle()`; the
platform is built once per `run()` by the class and passed in as `deps.platform`, then to each
step). **Never import `cloudflare:workers` in the body:** a rule about the run goes in the body, a
fact about Workflows in the adapter.

## The step bodies (`internal/runtime.ts`)

- `platform` is the run's (`RunPlatform`: `ai`, `realtime`, `runs`, `versionId`; `claimStep` reads
  `realtime`, `finishStep` `realtime` and `runs`); `env` is only what the agent is handed as
  `ctx.env`. `executeRun(…, { agents, platform, round })` takes the run's definition and its
  children's (`AgentDirectory<AnyAgentDefinition>`) and the platform from `runAgentRun`'s deps: its
  nudges, its hosted models (`ctx.platform` for the agent and its tools), the engine `ctx.spawn` and
  a version `rerun` start on, and the version id `checkRunVersion` records.
- `executeRun` reads the run's row, then its gates together (the event sequence, the tenant, the
  unit, the cancel poll), then, once they pass, the rest of its prelude together with the version
  check (the model, the requester, the asks, the budget chain, the run tree's spend, the autonomy
  limit; `startRunReads`), each judged in the order below: three round trips before the agent runs
  (`tests/api/agent-run-invocation-cache.test.ts` counts them), and a suspended organisation's or
  a turned-off unit's run resolves no model.
- `executeRun` settles a run of a suspended tenant `cancelled` (`reason: 'tenant_suspended'`)
  before any model call.
- **No chat provider is not a failure:** `resolveChat`'s `AiNotConfiguredError` is caught and
  `ctx.chat` becomes `unconfiguredChat(err, …)`. Reading `model` or `client.provider`, or calling the
  client, throws that error (the run settles `failed` with its sentence); `maxOutputTokens` reads
  normally, nothing is metered or traced, and the step span names no model; a model-free agent
  runs. Any other resolver error still fails the attempt up front.
- Tracing: the attempt is `execute#N` in the run's ONE trace (`traceIdForRun`, parent
  `rootSpanIdForRun`), flushed in `finally` while the step client is open; only the final `finish`
  passes `{ cfg }`, which records the root through `recordRunRoot`; the workflow's claim passes
  `{ cfg }` too, and the FIRST claim exports `run started` (`recordRunStarted`, a child of the root
  id, never an early copy of the root). Every run span carries `gen_ai.conversation.id` = the run
  id (an attribute only). `executeRun(…, { cancelPollMs })` is the test seam for `watchCancel`.
- `isRetryableRunError`: only `AiError` unavailable or rate_limit and an unavailable database,
  while `attempt <= EXECUTE_RETRIES` (2); **`false` for both interrupt types and
  `ToolLoopExhaustedError`**.
- The catch arms: `ChildRunPending` → await every spawn, `parkRun` (NO ask), a `status` event
  `reason: 'child'`, then `wakeParent` (for a child that settled before the park);
  `ChildRunFailedError` uncaught → `failed`, code `agent_child_failed`; `InterruptRequested` → the
  rows (with `askTiming` and the spec's assignees), then `parkRun`, then an `interrupt` event and
  `notifyApprovers` behind `claimEffect('notify:<id>')`; `InterruptDeclinedError` → `cancelRun`,
  `expireInterrupts` and a `status` event `reason: 'rejected'` (`error` NULL);
  `ToolLoopExhaustedError` → `failed`, event code `agent_policy_exhausted`.
- **`finishStep` has TWO arms:** the failure backstop (inline `queued|running`), and an expiry arm
  for a row still `awaiting_input` as the workflow ends (expire the asks, settle `cancelled`,
  `reason: 'expired'`), except a park abandoned at `MAX_INTERRUPT_ROUNDS`, which arrives with
  `outcome.status === 'failed'`: **the outcome decides, never the row**. After either arm a settled
  run that did not succeed cancels its active children, and a child wakes its parent.
- The meter's budget is `budgetFor(cfg, meta.budget, run.budget)` (a child's carve is the lower
  cap), and it counts the descendants (`runTreeSpend`).

## Rules for an agent's `run()`

- **A step retry OR a resume re-enters `run()` from the top.** Side effects (an ingest, a ledger
  write, an outbound call) go through `ctx.once(key, fn)`: `agent_run_effects_run_key_idx` is the
  guarantee, and the result is jsonb, so **return ids, not rows**. At-least-once with a recorded
  result, not exactly-once. **A key is one call:** the same key twice in one attempt throws
  `EffectKeyConflictError`; a `once` in a loop passes what differs as `{ inputs }` (`label#hash`),
  never a counter (order moves across a deploy).
- **The runtime records what a step did; don't.** Every `ctx.chat.client` call already writes a
  model row inside the open step, and a loop with `journal: ctx.journal` and no `onEvent` already
  writes its tool rows, so never wrap a model call in your own `tool.start` / `tool.end` (two rows
  for one call). Still open a `ctx.step` around the work, and emit your own pair for a tool handler
  you call DIRECTLY (the triage example's search). A loop that needs `onEvent` (state from results,
  as the research example has) writes its own tool rows, with the model's `toolCallId` on both.
- **Every loop passes `admission: ctx.admission`** (required: without it the loop does not compile,
  and it is refused at run time with `tool_loop_unadmitted`). **A resumable loop passes
  `journal: ctx.journal`**, plus `resume: await ctx.checkpoint.load()` and `onCheckpoint:
  ctx.checkpoint.save` at the top level (a scope has no checkpoint; the journal alone resumes it).
  The journal is what spares a retry the turns and tools that already settled, mid-turn included,
  and what makes the run strictly replayable after it settles. State derived from tool results
  DURING the loop must be rebuilt from `loop.messages` (`rehydrateSeen` in the research example): a
  served result emits no event. An unparseable checkpoint or journal row is "not recorded": start
  fresh, never fail. Two loops in one scope name themselves (`key`).
- **A tool that writes says so:** `sideEffects: true` (a send, a charge, an outbound write), and
  `durable: true` too if its handler passes `call.idempotencyKey` to a system that deduplicates on
  it. Without `durable`, a retry that cannot know whether the call ran settles it as an unknown
  outcome the model sees, never a silent second write. Reads set neither.
- **A loop's limits are `policy: meta.policy`**, never a hand-rolled turn counter or salvage.
  `AGENT_MAX_TURNS` stays the ceiling; every limit counts across attempts; `onExhaustion:
  'final-answer'` (the default) forces one call to the single terminal tool, `'fail'` throws
  `ToolLoopExhaustedError`.
- **`ctx.interrupt({ key, spec })` parks the run.** `key` is MANDATORY and stable across attempts:
  `UNIQUE (run_id, key)` is what makes the re-entered `run()` find the ANSWER instead of asking
  forever; derive it from an entity id, a step name or the question, never a counter or a clock.
  What follows it runs after a park that may span days and a deploy: put it behind `ctx.once`. A
  rejection is `status: 'cancelled'`, never an `approved` boolean; its meaning is
  `rejectionFor(spec)`: a declined `approval` throws `InterruptDeclinedError`, while `choice`,
  `input` and `form` hand the refusal to the model. The catch arm writes **the rows first and parks
  second**: a row with no park re-asks, a park with no row hangs.
- **A gated tool is gated by the LOOP, never its handler.** Pass `approvals: ctx.approvals` and
  `runApproved: ctx.once`, or the gate is asked again and the approved call runs twice.
  `ctx.steering()` delivers notes exactly once; fold them in through `beforeTurn`.
- **Fan out with `ctx.map`, never `Promise.all` over `ctx` calls:** two items calling
  `ctx.decide('relevant', …)` collide on `(run_id, key)`. Freeze the item list (`once`) first,
  return jsonb from `fn`, keep `keyOf` stable. A tool loop inside an item restarts on a retry.
  Running another agent's body inline stays a plain spread through `withFanout`, NOT a scope,
  because that body resumes from the run's checkpoint.
- **Usage is the meter's, never the agent's:** no `recordUsage` and no `onUsage` ledger write in an
  agent; `ctx.chat.client` and `ctx.decide` already write one row per call, and a second
  double-counts. `ctx.recordUsage(call)` is for a client the agent built itself.
- **Cancellation reaches the call, then is forced.** `checkCancelled()` polls between turns (and
  between tool results), and `watchCancel` polls the row every `CANCEL_POLL_MS` (3 s) during the
  attempt and aborts `ctx.signal`; every `ctx.chat.client` call is raced against it
  (`abortableChatClient`), so a hung call stops being waited for. `AgentCancelledError` OR an
  aborted signal maps to `cancelled`, never a retryable error. Pass `ctx.signal` to `runToolLoop`
  and to your own `fetch` calls. **The second cancel still forces it** (`instance.terminate()`): a
  step stuck outside any call (a handler's own loop) polls nothing. `reconcileRun` reads
  `terminated` as `cancelled`.
- **Knowledge:** pass `[...ctx.tools, ...ownTools, terminalTool]` to `runToolLoop`. The tools read
  what the run's REQUESTER may read (the scope is built at EXECUTE time from `requestedByUserId`;
  no requester means tenant-visible only). Never build a query from a model-supplied tenant id. A
  tool answer must be actionable: never a bare "nothing found", but an `error`, a `hint` and what
  does exist.
- **A decision is a question, its consequence is code:** `ctx.decide` for "what IS this?", then
  branch in TypeScript on the answer and its `confidence`; never a hand-rolled classifier call and
  never TypeSafe's API from feature code. Keys follow `ctx.once`'s rule; freeze a decision's ITEMS
  behind `ctx.once` first. Tune a production threshold on the `llm_self_report` fallback only with
  an eval.
- **An agent must stay replayable:** everything it learns from outside comes through `ctx`
  (`once`, `decide`, `interrupt`, `tools`, `chat`); a query on `ctx.db` replays against TODAY's
  data. A `once` whose `fn` is a pure model call is `{ replay: 'rerun' }`; side effects keep the
  default.
- **Per-agent model:** `resolveChat(..., { promptKey: meta.promptKey })` consults `agent_models`.
  Never read `ctx.chat.model` or `client.provider` before the agent needs the model (a context
  adapter makes them getters, as kit-sdk's `agentCtx` does): that read is what fails a run with no
  provider, so an eager one fails a model-free agent too.

## When to bump `meta.version`

Bump it (an integer, default 1) when a change would hand a run that is **in flight across the
deploy** the wrong record: a top-level `ctx.once` or `ctx.decide` key renamed, removed or moved; a
decision asked about different state; a `ctx.spawn` key changed. Not for a prompt edit, a new tool
or a bug fix with unchanged keys (`continue` is sound). The recordings check
(the agent-recordings kit check, `packages/kit-testkit/checks/api/agent-recordings.test.ts`, over
`apps/web/tests/agent-recordings/*.json`; other folders: `agentRecordings` in
`apps/web/src/kit-checks.ts`) fails
with "bump `meta.version`" when a key-moving change arrives at the same version; record a run with
`pnpm web agent:replay <agent> --tenant <slug> --run <id> --record tests/agent-recordings` (dev or
seeded tenants only: it holds the input and the model turns). Then choose `onVersionChange`:
`continue` (the default), `fail`, or `rerun`; `pinned: true` (order-derived keys) forces `fail`.

## Tests

Under `packages/kit-agents/tests/api/`: `agent-run-engine.test.ts`, `agent-run-runtime.test.ts`,
`agent-durable-loop.test.ts`, `agent-decisions.test.ts`, `agent-children.test.ts`,
`agent-versions.test.ts` and `agent-run-no-provider.test.ts`. Under
`packages/kit-agents/tests/config/`: `agent-recording.test.ts` and `agent-loop-journal.test.ts`. In
an app the gate never runs them; run them over an app with
`pnpm test --kit kit-agents api packages/kit-agents/tests/api/agent-run-engine.test.ts`.
The app's own, under `apps/web/tests/api/`: `agent-run-workflow.test.ts` and `agent-replay.test.ts`
(with their example agents); the recordings check is a kit check every app runs.
