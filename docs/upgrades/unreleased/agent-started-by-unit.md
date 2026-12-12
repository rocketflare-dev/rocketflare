---
breaking: false
migrations: []
areas: [api, shared, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./registry/agents#AgentMeta
    change: compatible
  - row: kit-contracts/./errors#ERROR_CODES
    change: compatible
  - row: kit-agents/./runs/run-actions#agentsOpenTo
    change: compatible
  - row: kit-agents/./runs/run-actions#bindableAgentsOpenTo
    change: compatible
  - row: kit-agents/./runs/run-actions#startRun
    change: compatible
---

## What changed

An agent can now declare that only its own unit's code starts it (`AgentMeta.startedBy: 'unit'`), and the kit's generic agent doors then refuse it to anyone but a run admin of that unit.

- kit-contracts: `AgentMeta.startedBy?: 'unit'`, and `ERROR_CODES.agentUnitOnly` (`agent_unit_only`).
- kit-agents `runs/run-actions`: `agentsOpenTo` (and so `bindableAgentsOpenTo`) leaves such an agent out for a person who is not `isRunAdmin` of its unit (owner, admin, support, a member granted the unit's admin); `startRun` and `startRunBatch` answer 403 `agent_unit_only` before any row. `startRun` takes `door?: 'kit' | 'unit'`; only the kit's door refuses.
- kit-sdk: `RequestCtx.startAgentRun` passes `door: 'unit'`, so the unit's own route (or one that `dependsOn` it) still starts the agent as the person; the `dependsOn` edge check (403 `agent_outside_unit`) is unchanged. Starts with no person (a job, an event trigger, a `ctx.spawn` child) are untouched.
- An agent without the flag behaves as before.
- Docs: `docs/CONCEPTS.md` (§9 agent starts, §20 a unit's own runs), `.claude/rules/kit/plugin-server.md`, `packages/kit-agents/src/runs/README.md`.

## How to apply

- Nothing changes until an agent declares the flag: no agent the kit ships carries it.
- An app that marks an agent `startedBy: 'unit'` makes the generic doors refuse members: `GET /api/agents` stops listing it to them and `POST /api/agents/runs` / `/runs/batch` answer 403 `agent_unit_only`, whatever the role's `create AgentRun` cell allows. Only a run admin of the agent's unit still lists and starts it from the Agents page. Start it from the unit's own route with `ctx.startAgentRun` instead, and check that no member flow (a UI button, a CLI call, an integration) posted to the generic routes for that agent.
- Code that calls kit-agents' `agentsOpenTo` or `bindableAgentsOpenTo` itself passes the session's `AuthContext` (or a `RunActor`): the `auth` argument now also needs `isGlobalAdmin`, `tenantUser` and `domainRoles` to tell a run admin apart. The kit's routes already pass it.
- If the app added `startedBy` to kit-contracts' `registry/agents.ts`, `agentUnitOnly` to `errors.ts`, the check to kit-agents' `runs/run-actions.ts` and `door: 'unit'` to kit-sdk's `http.ts`, take the kit's files at the upgrade: they merge to the kit's, and the app's edits to the three packages go away.

## Conflicts to expect

None, for an app that made the same edit: the kit's code is the same text.

## Verify

- `pnpm test api packages/kit-agents/tests/api/agent-unit-only.test.ts` passes.
- `pnpm gate` passes.
