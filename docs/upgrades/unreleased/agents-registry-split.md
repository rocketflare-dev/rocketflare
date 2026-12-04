---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: [feature-agents]
requires_surfaces: [feature-agents]
manual: false
---

## What changed

The agent services no longer import the app's list of agents: what an agent is moved to `services/agents/definition.ts`, and every service takes the app's `agentDirectory` as an argument, with behaviour unchanged.

- New `packages/kit-agents/src/definition.ts`: the types that were in `registry.ts` (`AgentContext`, `AgentDefinition`, `AnyAgentDefinition`, `AgentEvent`, `AgentRunEnv`, `AgentInterruptAsk`, `AgentInterruptAnswer`), plus `AgentEntry` (`meta`, `triggers`, `bindable`), `AgentDirectory` (`keys()`, `get(key)`, `unitOf(key)`; it moved here from `visibility.ts`, which re-exports it, and lost `approversOf`), `createAgentDirectory`, `isInstalledAgent`, `agentOf` and `agentDefinitions`.
- `registry.ts` keeps `CORE_AGENTS`, `AGENTS`, `unitOfAgent`, `getAgent`, `isAgentKey` and `listAgentInfo`, builds `agentDirectory` with `createAgentDirectory(AGENTS, unitOfAgent)`, and re-exports the moved types.
- New signatures: `enqueueRun` / `enqueueRunBatch` input `agents`; `executeRun(…, { agents, round?, cancelPollMs? })`; `expireParkedRun(db, run, realtime?, now?, { env, agents }?)`; `sweepRun(db, env, run, { agents, … })`; `RunSettleDeps.agents` (`loadRun`, `getRunDetail`, `getRunAgui`, `settleOnRead`); `getRunTimeline` scope and `agentStats` scope `agents`; `runTimeline(db, cfg, agents, run)`; `checkRunVersion(db, cfg, env, logger, agents, …)`; `SpawnDeps.agents`; `resolveBudgetChain(db, cfg, agents, …)`, `setBudgetOverride(db, cfg, agents, …)`, `budgetOverview(db, cfg, agents, tenantId)`, `assertBudgetTarget(agents, …)`; `setAutonomyLimit(db, agents, …)`, `tenantAutonomyFor(db, agents, …)`, `assertAutonomyTarget(agents, …)`; `homeAgents(db, agents, auth)` and `HomeContext.agents`; `buildInventory({ agents, … })` and `tenantInventory({ …, agents })`; `agentTriggerSubscribers(agents)`, `bindableAgents(event, agents)`, `startBoundAgent({ …, agents }, …)`, `runTrigger`'s context `agents`; `recordingRunRow(agents, recording, tenantId, userId)`; `runAgentRun`'s optional `agents`.
- `apps/web/src/plugins/api/app-agents.ts` is the one place the plugin API reaches the registry (`listAgents()`, `listBindableAgents()`, `startAgentRun`, `startBoundAgent`); the plugin API's members and their signatures are unchanged. `@testkit/integration` `runAgent` takes an optional `agents`.
- `packages/kit-evals/src/agent-target.ts` `agentHarness(agentKey, agents)` takes the directory; the example suites pass `agentDirectory`.
- New `packages/kit-testkit/src/internal/agent-directory.ts` (`stubAgentDirectory`) and `tests/config/agent-directory.test.ts`, which fails a file under `services/agents/` or `plugins/api/` that imports `registry.ts`.

## How to apply

- Take the kit's `packages/kit-agents/src/definition.ts` and the kit's versions of every changed file under `apps/web/src/api/services/agents/`, `apps/web/src/api/services/{budgets,home}.ts`, `packages/kit-core/src/events/internal/subscribers.ts`, `packages/kit-core/src/jobs/internal/scheduled.ts`, `packages/kit-agents/src/runtime/internal/agent-run-body.ts`, `apps/web/src/plugins/api/{agent-runs,ai,emit,app-agents}.ts`, `apps/web/src/plugins/types.ts`, the routes `agents.ts`, `agents-autonomy.ts`, `budget-overrides.ts`, `home.ts`, and `apps/web/scripts/{agent-replay,tool-egress}.ts`.
- If the copy added its own agents to `CORE_AGENTS`, take the kit's `registry.ts` and put the copy's entries and their imports back in `CORE_AGENTS`; the types section at its top is gone (it is `definition.ts` now). In each of the copy's own agent files, change `import type { AgentContext, AgentDefinition } from '../registry'` to `from '../definition'` (the re-export keeps the old line compiling).
- Where the copy's own code calls one of the services above (a rewritten `routes/agents.ts`, its own route, job or script), pass the app's directory: `import { agentDirectory } from '<path>/services/agents/registry'`, then add `agents: agentDirectory` to the deps object or input, or pass it as the argument the new signature names. A service of the copy's own that needs an agent's definition takes `agents: AgentDirectory` (from `definition.ts`) the same way instead of importing `registry.ts`.
- A test that built an `AgentDirectory` by hand with `approversOf` builds it with `createAgentDirectory` or `stubAgentDirectory` (`packages/kit-testkit/src/internal/agent-directory.ts`), giving each key an entry whose `meta.approvers` says what `approversOf` did. A test calling `executeRun` passes `{ agents: agentDirectory }` as the sixth argument; one calling `enqueueRun` adds `agents: agentDirectory` to the input.
- An eval suite of the copy's own calls `agentHarness('<key>', agentDirectory)`.

## Conflicts to expect

- `apps/web/src/api/services/agents/registry.ts` → the types section is replaced by an import from `./definition` and a type re-export → keep the copy's `CORE_AGENTS` entries and imports, take the rest.
- `apps/web/src/api/routes/agents.ts` (and any copy route calling the agent services) → each service call gains `agents: agentDirectory` → keep the copy's handlers, add the member.

## Verify

- `pnpm test config apps/web/tests/config/agent-directory.test.ts` passes.
- `pnpm typecheck` passes: a call site missing `agents` fails to compile, so nothing is left silently on the old path.
- `pnpm gate` passes.
