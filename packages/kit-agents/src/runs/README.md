# kit-agents: runs (`runs/`)

Runs as people and the kit read and act on them. Executing one:
`packages/kit-agents/src/runtime/README.md`. Known gaps: `docs/CONCEPTS.md` §9.

## Which module to use

| To | Use |
|---|---|
| read or list runs as a person | `run-reads.ts`, which applies the visibility rule |
| start, batch, cancel or steer as a person | `run-actions.ts` |
| answer an ask as a person | `packages/kit-agents/src/interrupts/asks.ts` |
| let a unit answer or cancel its own agents' runs | `internal/unit-door.ts`: the run must be the unit's and the tenant's, and the unit's route guard is the only permission asked |
| act with no person (a job, the runtime) | `internal/runs.ts` |
| start an agent from an event or after another run | `internal/triggers.ts` |

## Who may see and act

- **Every entry point for a person asserts its ability first, then checks the raw id (`requireUuid`),
  then applies visibility.** The app's route guards nothing. A hidden run is the same 404 as an absent
  one
- **`internal/visibility.ts` is the one rule.** Never a role check alone. A run's domain and visibility
  are read from its row, stamped at enqueue, never derived again from today's registry
- A run is seen by its requester and the admins of its unit
- A run's `subject` is a label: it locks nothing (`concurrencyKey` does) and grants nothing. Listing by
  subject still goes through `visibleRunsSql`
- A deduplicated start whose run the caller cannot see is a bare 409, without the run's id
- `meta.startedBy: 'unit'` refuses everyone but the unit's code and its admins. An agent's `meta.feature`
  is checked at every door, those with no person included (`internal/feature-gate.ts`)

## The run store (`internal/runs.ts`)

- **Claim is the row, not the queue.** A retried step claims again; a settled row is never rewritten
- **Never unify the status lists.** `ACTIVE_RUN_STATUSES` (the exclusive index, every settle) includes a
  parked run; `CLAIMABLE_RUN_STATUSES` (`claimRun` only) does not; `finishStep` keeps its own
  `queued | running`
- **One active run per slot is the partial unique index** `agent_runs_active_exclusive_idx`. The slot is
  the caller's `concurrencyKey`, else `''` for an exclusive agent, else none. Only a non-exclusive agent
  may be batched
- Parking is not a settle: `finishedAt` stays null and the checkpoint is kept
- An idempotent start whose engine instance could not be created deletes its row, so a retry starts
  afresh
- A cancel reaches every active child. The second cancel forces the instance down: a step stuck outside
  any call polls nothing
- `reconcileRun` costs a subrequest. Pass `lastEventAt` where the log is at hand, and never default it

## Reading and answering

- `GET /runs/:id` reads the log, then settles, then reads the asks. Asks read before the settle show
  one still `pending` beside a cancelled run
- **Answering flips the ask's row, then `resumeRun`, then wakes the instance.** The wake carries only the
  ask's id. `instance.not_found` is recovered with a new instance: never treat it as a failure
- Write the event row first, then nudge

## The live stream (`run-stream.ts`, `agui-projection.ts`)

- **No `RUN_ERROR` for the stream's own failure**: it logs and closes. A close with no terminal event means
  reconnect
- **The SSE `id:` goes on the last frame of a row's group only**, so a drop in the middle resumes at the
  row before
- `reconcileRun` runs once, before the first frame. Nothing in the loop may cost a subrequest
- Never send a `: ping` comment in protobuf mode
- The viewer's right to read is asked again while the stream is open: never remove that check
- The projection is pure: ids come from the event rows, and an ask or artifact with no row is skipped,
  never invented. A cancelled run ends `RUN_FINISHED` with outcome `cancelled`, never `RUN_ERROR`. A
  parked run whose asks are all answered has no terminal event

## Follow-ups

**"After A, run B" is a trigger on `kit.agent-run.settled`, never code in A's `run()`**, which would
neither happen once across a retry nor carry the depth that `RUN_FOLLOW_UP_MAX_DEPTH` limits. The settle
is announced once per run, carries ids only, and never fails the run.
