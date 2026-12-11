---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./registry/agents#AgentMeta
    change: compatible
  - row: kit-agents/./runs/run-actions#RunActor
    change: compatible
  - row: kit-agents/./runs/run-actions#agentsOpenTo
    change: compatible
  - row: kit-agents/./runs/run-actions#assertMayStart
    change: compatible
  - row: kit-agents/./runs/run-actions#bindableAgentsOpenTo
    change: compatible
---

## What changed

An agent can ship behind a feature flag: `meta.feature` hides it from `GET /api/agents` and makes a person's start a 404 `feature_disabled` where the flag is off.

- `AgentMeta.feature?: FeatureName` (kit-contracts). Where the flag is off for the organisation, `agentsOpenTo` (`GET /api/agents`, `GET /api/agents/bindable`) omits the agent, and `assertMayStart` (`POST /api/agents/runs`, `/runs/batch`, `RequestCtx.startAgentRun`) answers 404 `feature_disabled` after the unit door's `domain_unavailable`, before any row.
- The flag is read from the session's `features`, never the ability, as every flag-gated door reads it. `RunActor` and the start gate take an optional `features`; absent reads as none.
- A start with no person (a job's `startAgentRun`, an event trigger, a child run) does not read the flag: the unit's own code checks `ctx.features(tenantId)` there.
- CONCEPTS §9, §15 and §20, `.claude/rules/kit/plugin-server.md` and kit-agents' runs README say so.

## How to apply

- Nothing to do for the kit's part: the changes are in `packages/kit-contracts` and `packages/kit-agents`, which the upgrade merges.
- A domain whose agent checked its rollout flag at the start of `run()` (failing the run) may declare `meta.feature: '<flag>'` instead; keep the in-run check only for starts that have no person (a job, a trigger).
- A test that builds a `RunActor` by hand compiles as before; give it `features` to start an agent behind a flag.

## Conflicts to expect

- `packages/kit-agents/src/runs/run-actions.ts`, if the app edited `assertMayStart` or `agentsOpenTo`: keep the app's edit and add the flag check after the unit check.

## Verify

- `pnpm test api packages/kit-agents/tests/api/agent-feature-gate.test.ts` passes.
- `pnpm gate` passes.
