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

An agent can ship behind a feature flag: `meta.feature` hides it from `GET /api/agents` and makes every start a 404 `feature_disabled` where the flag is off, a person's and a background one.

- `AgentMeta.feature?: FeatureName` (kit-contracts). Where the flag is off for the organisation, `agentsOpenTo` (`GET /api/agents`, `GET /api/agents/bindable`) omits the agent, and `assertMayStart` (`POST /api/agents/runs`, `/runs/batch`, `RequestCtx.startAgentRun`) answers 404 `feature_disabled` after the unit door's `domain_unavailable`, before any row.
- The flag is read from the session's `features`, never the ability, as every flag-gated door reads it. `RunActor` and the start gate take an optional `features`; absent reads as none.
- A start with no person reads the organisation's features (`tenantFeatures`, no user, as a scheduled task's `feature` does) and refuses with the same 404 before any row: a job's or an event handler's `ctx.startAgentRun`, `ctx.startBoundAgent`, an event trigger (a follow-up included) and a `ctx.spawn` child. A caller gets the error thrown (a parent run may catch it); an event delivery logs and acknowledges it, as it does any 4xx. Only an agent that names a flag pays the read. A run already started, and a parked run's restart, run on when the flag turns off.
- The check is kit-internal: `assertAgentFeatureOnForTenant` and `agentFeatureDisabled` in kit-agents `runs/internal/feature-gate.ts`, which kit-sdk's `agentRunStarter` and kit-agents' triggers and `ctx.spawn` call.
- CONCEPTS §9, §15 and §20, `.claude/rules/kit/plugin-server.md` and kit-agents' runs README say so.

## How to apply

- Nothing to do for the kit's part: the changes are in `packages/kit-contracts` and `packages/kit-agents`, which the upgrade merges.
- A domain whose agent checked its rollout flag at the start of `run()` (failing the run), or whose job or trigger checked `ctx.features(tenantId)` before starting it, declares `meta.feature: '<flag>'` instead and drops those checks: every start is gated. A job that starts the agent in an organisation where the flag may be off catches the 404 `feature_disabled` (or keeps its own `ctx.features` check to skip quietly).
- A test that builds a `RunActor` by hand compiles as before; give it `features` to start an agent behind a flag.

## Conflicts to expect

- `packages/kit-agents/src/runs/run-actions.ts`, if the app edited `assertMayStart` or `agentsOpenTo`: keep the app's edit and add the flag check after the unit check.
- `packages/kit-agents/src/runs/internal/triggers.ts`, `src/runtime/children.ts` and kit-sdk's `src/agent-runs.ts`, if the app edited `startForEvent`, `createSpawn` or `agentRunStarter`: keep the app's edit and add the `assertAgentFeatureOnForTenant` call before the `enqueueRun`.

## Verify

- `pnpm test api packages/kit-agents/tests/api/agent-feature-gate.test.ts packages/kit-agents/tests/api/agent-feature-gate-background.test.ts` passes.
- `pnpm gate` passes.
