# Workflows

Two files, one seam. `agent-run-body.ts` — `runAgentRun(params, step, { env, openDatabase, config,
platform, units, agents?, maxInterruptRounds })` (`openDatabase` REQUIRED — the host's
`database(env, config)`, called once per step; `units` REQUIRED — `host.units`, who hears the run's
settle: `finish`, and `claim` for a run already settled, call `announceRunSettled` inside the
step, so a replay announces nothing new; `platform` REQUIRED: `realtime` takes the nudges, `ai` the hosted
models, `runs` starts and wakes other runs, `versionId` is recorded; `agents` defaults to the directory the
agents unit in `units` carries — `agentDirectoryOf(units)`, which throws `AgentDirectoryMissingError`
for a list without it; nothing here imports `services/agents/registry.ts`),
the run's durable body, written against the neutral `Step` in `src/platform/types.ts` (Rocketpod's
types, kept identical so the body ports to its OpenWorkflow adapter unchanged). `agent-run.ts` —
the Cloudflare adapter: `cloudflareStep(step)` (a `WorkflowStep` as a `Step`, `src/platform/cloudflare/step.ts`) and the class factory
`createAgentRunWorkflow(host)` (an `EnvHost & CoreHost`) → `class extends
WorkflowEntrypoint<E, AgentRunParams>`, whose `run()` builds `host.config(env)` and
`host.platform(env, config)` ONCE and hands both, with `host.units` and an opener over
`host.database`, to the body.
`src/worker.ts` declares `export class AgentRunWorkflow extends createAgentRunWorkflow(host) {}` — a
class, never `export const` (the generated binding type would become `any`) — bound as
`AGENT_RUN_WORKFLOW` in BOTH tomls (`name` is account-scoped: `rocketflare-agent-run` /
`-staging`; `binding` + `class_name` identical — the parity test enforces). The starting side
(`create`, `get` → `status` / `terminate` / `sendEvent`) is `platform.runs`
(`src/platform/cloudflare/runs.ts`); kit code never reads the binding. **Never import `cloudflare:workers` in the body**; a rule about the run goes
in the body, a fact about Workflows in the adapter.

Shape: `step.do('claim')` → a LOOP of `step.do('execute#N', { retries: { limit: 2, delay:
'10 seconds', backoff: 'exponential' }, timeout: '10 minutes' })` and, whenever that returns
`awaiting_input`, `step.waitForEvent('resume#N', { type: AGENT_RESUME_EVENT, timeout:
cfg.AGENT_INTERRUPT_TIMEOUT })` → `step.do('finish')`. The bodies are plain functions in
`../services/agents/runtime.ts` (tests call them with `db` and `testPlatform(env)`); the body only wires steps and
opens/closes ONE DB client per step (`withStepDatabase`, awaited `close()` in `finally`). Step return
values are small serialisable objects (ids + status), never rows. Tracing: `execute#N`
passes `{ round }` so the attempt's span is named for its step, and only `finish` passes `{ cfg }`
to `finishStep`, which records the run's root span — one root per run, so the `expire#N` call
must not.

**A step name is its IDENTITY to the platform**, so every name inside the loop carries its round.
A fixed `'execute'` called a second time replays the first call's cached result — the run re-asks
the question it already had answered, and the bug reads as "the agent ignored my approval". `tests/api/agent-run-workflow.test.ts` asserts
the recorded names are distinct per round, and `tests/api/agent-run-engine.test.ts` runs the body
on an engine that replays it (`RecordingRunEngine.serve`), where a repeated name answers its
recorded result exactly as on Workflows.

Three more things the loop holds:

- **The resume payload is ignored on purpose.** The answer is already an `agent_run_interrupts` row,
  written by the resolve route, which also flips `awaiting_input → running` BEFORE it wakes the
  instance. `execute#N+1` re-enters `run()` from the top and reads it. That is what
  lets `nudgeOrRestartInstance` create a fresh instance when the old one is gone — a new instance
  has no event to replay and needs none. `AGENT_RESUME_EVENT` is a constant because a `.` in the
  type is `workflow.invalid_event_type`.
- **The `try/catch` around `execute` lives inside the loop and clears `outcome`** — a previous
  round's `awaiting_input` falling through to `finish` would say the run is parked when it is not.
- **`MAX_INTERRUPT_ROUNDS` (32)** ends a runaway agent `failed`. A correctness guard, not a capacity
  one: the step budget is 10,000 and a round costs two steps.

**The whole tool loop lives in the ONE `execute` step by decision, not by omission** — one `step.do`
per model turn was investigated and rejected (`docs/CONCEPTS.md` §9 Known gaps). Steps do not nest,
so it needs `run()` outside a step, and Workflows replays everything outside a step. Wall clock per
step is unlimited, so a long run is a bigger `timeout`, not more steps. What a retry of that one step
does NOT redo is the turn journal's job (`agent_run_turns`, `ctx.journal`, `docs/CONCEPTS.md` §9
"Durable loop"): each model turn and tool result is recorded as it settles, so a retry inside the
step is billed only for what it still owes.

Rules: idempotent steps (the `agent_runs` row is the claim); cooperative cancel (poll the row between
turns); CPU is bounded PER STEP by `[limits] cpu_ms`; no `waitUntil` — await everything, including
nudges (`createStepRealtime(platform.realtime, logger).settle()`; the platform is built once per `run()` by the class and passed to `runAgentRun` as `deps.platform`, then to each step). `wrangler dev` runs instances locally; inspect deployed ones
with `wrangler workflows instances describe rocketflare-agent-run <runId>`.

Testing: `tests/api/agent-run-workflow.test.ts` declares the class over the app's `kit` (as
`worker.ts` does), instantiates it with `createTestEnv()` and
`createFakeWorkflowStep(options)` (`tests/mocks/cloudflare-workers.ts`) and asserts on the rows.
The fake's `waitForEvent` is a recorder: `{ events?, onWait? }` in, `{ step, calls, waits, names,
queueEvent }` out. `onWait` is the test's stand-in for the resolve route (write the answer, flip the
row, return a payload); an empty queue with no `onWait` rejects the way the platform's timeout does,
which is how the expiry path is driven. `names` is every step name in call order.
`tests/api/agent-run-engine.test.ts` drives the body through the seam itself: a neutral
`RecordingRunEngine` as `platform.runs` that SERVES the body (`serve(body)`: each wake, or an
`evict(id)`, runs it again from the top and a completed step answers its record, as Workflows
replays), an env with no Workflow binding — start, park, the answer's wake, finish; an eviction
while parked; cancel; the 429 and 503 gates; the factory's once-per-`run()` platform, and the class
over Workflows' replaying step (`workflowStepOf`). What every engine and step promise is the
conformance suite's (`tests/config/platform-runs-conformance.test.ts`). `tests/config/platform-runs.test.ts` guards that the neutral files never name the binding.
