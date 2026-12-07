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
  - row: kit-agents/./runs/run-actions#startRun
    change: compatible
  - row: kit-contracts/./errors#ERROR_CODES
    change: compatible
  - row: kit-contracts/./registry/agents#buildAgentContracts
    change: compatible
  - row: kit-contracts/./registry/contracts#KitContractsFrom
    change: compatible
  - row: kit-contracts/./registry/contracts#buildKitContracts
    change: compatible
  - row: kit-contracts/./routes/agents#startAgentRunRoute
    change: compatible
  - row: kit-ui/./hooks/useAgents#useCreateAgentRun
    change: compatible
  - row: kit-testkit/./unit#FakeRequestCtx
    change: compatible
  - row: kit-testkit/./unit#RequestCtxOptions
    change: compatible
---

## What changed

A domain's or plugin's route starts an agent run as the signed-in person with `ctx.startAgentRun`, through the kit run route's own gates, instead of importing the internal `enqueueRun`.

- `RequestCtx.startAgentRun({ agentKey, input, idempotencyKey?, concurrencyKey?, subject? })` → `{ runId, status, deduplicated }`; the tenant and the requester are the request's.
- It calls `startRun` (kit-agents `runs/run-actions`), the function `POST /api/agents/runs` calls: `create AgentRun` and the agent's cell (403), the unit door (404 `domain_unavailable`), input (400), the active-run cap and budgets (429), no engine (503), another member's exclusive run (409).
- A unit's route may start its own agents, the core ones and those of a unit in its `dependsOn`; any other is 403 `agent_outside_unit` (new `ERROR_CODES.agentOutsideUnit`).
- A `concurrencyKey` narrows the slot to one active run per key, as `enqueueRun` always did: an exclusive agent becomes exclusive per key (without a key it keeps its one slot per organisation), a non-exclusive one gains a slot per key.
- `POST /api/agents/runs` takes the same optional `concurrencyKey` (`createAgentRunRequestSchema`, trimmed, 1–300 characters); it was stripped before.
- An `idempotencyKey` is the person's: the user id is folded into it, so another member's same key starts another run and learns nothing of this one.
- The run is stored with `input_from_requester = false`: the unit built the input, so its URLs grant the run's tools nothing.
- `startRun`'s request takes optional `idempotencyKey`, `concurrencyKey` and `inputFromRequester` (default `true`); the kit's own route is unchanged.
- `makeRequestCtx` (`@testkit/unit`) starts a real run as its person, records it in `startedRuns`, and takes a `startAgentRun` replacement.

## How to apply

- Take the kit packages (`packages/kit-sdk`, `packages/kit-agents`, `packages/kit-contracts`, `packages/kit-testkit`).
- A domain or plugin route that imports `enqueueRun` (or a patch adding `startAgentRun` to `RequestCtx`) to start a run for the person: call `ctx.startAgentRun({ agentKey, input })` instead and drop the import or the patch. If the agent belongs to another unit, add that unit to the domain's `dependsOn`.
- A route of the app's that refused or dropped a `concurrencyKey` for an exclusive agent, or a patch to `RequestCtx` allowing one: drop it.
- A test that hand-builds a `RequestCtx` object adds a `startAgentRun` member, or uses `makeRequestCtx`.

## Conflicts to expect

None.

## Verify

- `pnpm test api packages/kit-sdk/tests/api/route-agent-runs.test.ts` passes.
- `pnpm gate` passes.
