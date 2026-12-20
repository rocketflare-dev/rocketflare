# kit-agents: the runtime (`runtime/`)

Executing a run: the durable body the Workflow runs, the step bodies, the primitives an agent's
`run()` is handed, and replay over a past run. Starting, reading, streaming and settling:
`packages/kit-agents/src/runs/README.md`. How it works and its known gaps: `docs/CONCEPTS.md` §9.

## The durable body (`internal/agent-run-body.ts`)

`claim`, then `execute#N` and, while a person owes an answer, `resume#N`, then `finish`. The body only
wires steps; their work is in `internal/runtime.ts`.

- **The body is neutral: never import `cloudflare:workers` here.** A rule about a run goes in the body,
  a fact about Workflows in kit-platform-cloudflare's adapter
- **A step name is its identity, so every name in the loop carries its round.** A repeated name replays
  the first result, and the run asks again a question already answered
- **The whole tool loop stays in the one `execute` step, never a step per model turn.** Steps do not
  nest, and everything outside a step is replayed. A longer run is a larger `timeout`
- **A step returns ids, statuses and codes, never text**: the platform stores the result outside the
  database's region. The failure's sentence goes on the `agent_runs` row
- **The resume payload is ignored.** The answer is already a row, and the row is already `running`
  before the instance is woken, so a fresh instance can replace a lost one
- The `catch` around `execute` stays inside the loop and clears `outcome`, or a failed round reports
  the previous round's `awaiting_input`
- `MAX_INTERRUPT_ROUNDS` ends a runaway agent `failed`. It guards correctness, not capacity
- Only the final `finish` passes `cfg` to `finishStep`, which records the run's root span; `expire#N`
  must not, or the run has two roots

## The step bodies (`internal/runtime.ts`)

- **`finishStep`'s backstop covers `queued | running` only.** Widening it to `ACTIVE_RUN_STATUSES` turns
  every parked run into a failure. For a row still `awaiting_input`, the outcome decides between
  expiry and failure, never the row
- A retry is only for an unavailable or rate-limited model and an unavailable database.
  `InterruptRequested`, `InterruptDeclinedError` and `ToolLoopExhaustedError` are never retryable
- Parking writes the ask's rows first and parks second: a row with no park asks again, a park with no
  row hangs. A run waiting on a child parks with no ask and wakes itself if the child already settled
- A suspended organisation's or a turned-off unit's run settles `cancelled` before any model resolves.
  Start the prelude's reads together and judge them in their gates' order
- **No chat provider is not a failure.** `ctx.chat` throws only when it is read, so a model-free agent
  runs: never read `ctx.chat.model` or `client.provider` early
- One database client per step, closed in `finally`. No `waitUntil`: await everything, nudges included
- A failed cancel poll is logged, never read as a cancel. Always `stop()` the watcher in `finally`
- A version check runs at the top of every attempt. For `rerun`, cancel first: it frees the exclusive
  slot
- `ctx.decide` stores its answer once per `(run_id, key)`. The row cannot give question order (`jsonb`
  reorders keys)
- An unreadable checkpoint, journal row or turn means "not recorded": start fresh, never fail
- A `strict`-privacy agent's journal is deleted at settle and its spans carry no content
- **Replay is read-only twice**: a READ ONLY transaction, and a `ctx.db` that refuses writes. Keep both

## Writing an agent's `run()`

**A step retry or a resume re-enters `run()` from the top.** Everything below follows from that.

- **A side effect goes through `ctx.once(key, fn)`.** It is at-least-once with a recorded result; return
  ids, not rows. A key is used once per attempt: in a loop, pass what differs as `{ inputs }`, never a
  counter. A pure model call inside one is `{ replay: 'rerun' }`
- **`ctx.interrupt({ key, spec })` parks the run**, perhaps for days and across a deploy. Derive `key`
  from an entity id, a step name or the question, never from a counter or a clock, or the run asks
  forever. Put what follows it behind `ctx.once`
- **A declined `approval` stops the run**; a declined `choice`, `input` or `form` is an answer the model is
  told (`rejectionFor`)
- **A loop passes `admission: ctx.admission`** (required) and `journal: ctx.journal`. At the top level it
  also passes `resume: await ctx.checkpoint.load()` and `onCheckpoint: ctx.checkpoint.save`; a scope
  has no checkpoint. Two loops in one scope each pass a `key`
- A recorded result served on a retry emits no event: rebuild state derived from tool results out of
  `loop.messages`
- **An approval gate is the loop's, never the handler's.** Pass `approvals: ctx.approvals` and
  `runApproved: ctx.once`, or the approved call runs twice. Deliver `ctx.steering()` notes through
  `beforeTurn`
- A loop's limits are `policy: meta.policy`, never a turn counter of your own
- **Fan out with `ctx.map`, never `Promise.all` over `ctx` calls**, whose keys collide. Freeze the item
  list with `once` first and return JSON. To run another agent's body inline use `withFanout`, not a
  scope: that body resumes from the run's checkpoint
- A child run is `ctx.spawn(key, …)`; a follow-up after the run settles is a trigger
  (`packages/kit-agents/src/runs/README.md`)
- **Never record usage or a model call yourself**: the runtime writes both, and a second row double-counts.
  `ctx.recordUsage` is only for a client the agent built. Wrap work in `ctx.step`, and write your own
  `tool.start` / `tool.end` only for a handler you call directly or a loop given its own `onEvent`
- Pass `ctx.signal` to `runToolLoop` and to every `fetch`, and call `checkCancelled()` in a long loop of
  your own: nothing else stops it
- `ctx.decide` answers "what is this?"; the consequence is code branching on the answer and its
  `confidence`. Freeze the items it judges first
- Tools are `[...ctx.tools, ...ownTools, terminalTool]`. Never query from a tenant id the model
  supplied. Declare a tool's effects: `.claude/rules/kit/tools.md`
- **Everything learned from outside comes through `ctx`**, or the run cannot be replayed. A query on
  `ctx.db` replays against today's data

## When to bump `meta.version`

Bump it when a run in flight across the deploy would read the wrong record: a top-level `ctx.once`,
`ctx.decide` or `ctx.spawn` key renamed, removed or moved, or a decision asked about different state.
Not for a prompt edit, a new tool, or a fix that keeps the keys.

Then choose `onVersionChange`: `continue` (the default), `fail` or `rerun`. Keys that depend on order need
`pinned: true`, which forces `fail`. The recordings check
(`packages/kit-testkit/checks/api/agent-recordings.test.ts`) fails on a moved key at the same version.
Record a run with
`pnpm web agent:replay <agent> --tenant <slug> --run <id> --record tests/agent-recordings`, from a
development or seeded organisation only: **the file holds the input and the model's turns.**
