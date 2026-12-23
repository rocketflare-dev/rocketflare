# kit-agents: the runtime (`runtime/`)

Executing a run: the durable body the Workflow runs, the step bodies, the primitives an agent's
`run()` is handed, and replay over a past run. Starting, reading, streaming and settling:
`packages/kit-agents/src/runs/README.md`. Rules for an agent's own code: `.claude/rules/kit/agents.md`.
Known gaps: `docs/CONCEPTS.md` §9.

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
- A suspended organisation's or a turned-off unit's run settles `cancelled` before any model resolves,
  and so does a run whose requester was removed or blocked (`requester_lost_access`), before any model
  call or tool. Start the prelude's reads together and judge them in their gates' order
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
