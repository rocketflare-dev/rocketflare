---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: [feature-agents]
requires_surfaces: [feature-agents]
manual: false
---

## What changed

The agents unit now carries the app's agent directory, and the Workflow body and plugin contexts read it from their unit list with `agentDirectoryOf(units)` instead of importing the app's registry.

- `packages/kit-agents/src/unit.ts`: `createKitAgentsUnit(agents)` stores the directory on the unit as `agentDirectory` (type `KitAgentsUnit`), and the new `agentDirectoryOf(units)` returns it. A list with no agents unit throws `AgentDirectoryMissingError` instead of answering an empty directory.
- `runAgentRun`'s `agents` default is `agentDirectoryOf(units)` (`packages/kit-agents/src/runtime/internal/agent-run-body.ts`); the body no longer imports `services/agents/registry.ts`.
- `apps/web/src/plugins/api/app-agents.ts` is deleted. `ctx.startAgentRun` on a background context (`plugins/api/agent-runs.ts`) and `startBoundAgent` on an event context (`plugins/api/emit.ts`) read `agentDirectoryOf(ctx.units)`. `listAgents()`, `listBindableAgents(event)` and a hand-built agent context's loop admission have no unit list: `plugins/api/index.ts` reads the registry for them at call time, and `listBindableAgents` is now defined there. Every `@/plugins/api` export keeps its name and signature.
- `@testkit/integration` `runAgent` defaults to `agentDirectoryOf(testHost.units)`. The `@testkit/unit` builders already pass the app's units, so a plugin test that starts a run through them is unchanged.
- A context assembled by hand with a unit list of its own (`units: []`, or only fixture units) that then starts a run now throws `AgentDirectoryMissingError`; before, it found the app's agents through the registry.
- `tests/config/agent-directory.test.ts` adds `agentDirectoryOf` cases and scans `api/workflows/` too; the registry's one allowed importer under `plugins/api/` is `index.ts`. New `packages/kit-agents/tests/api/agent-directory-paths.test.ts` pins every path that starts or runs an agent, and `packages/kit-agents/tests/config/agent-key-typing.test.ts` fails if `AgentKey` widens to `string`.

## How to apply

- Take the kit's `packages/kit-agents/src/unit.ts`, `packages/kit-agents/src/runtime/internal/agent-run-body.ts`, `apps/web/src/plugins/api/{agent-runs,emit,index}.ts` and `packages/kit-testkit/src/internal/agent-runs.ts`, and delete `apps/web/src/plugins/api/app-agents.ts`.
- Where the copy's own code imported `appAgents` from `@/plugins/api/app-agents`, read `agentDirectoryOf(units)` from `@/api/services/agents/kit-unit` with the unit list in scope, or import `agentDirectory` from the registry in app-owned code.
- Where a test of the copy's own builds a context or a host with a unit list of its own and starts or runs an agent through it, pass the app's list (`testHost.units` or `kit.units`), or pass `agents` directly where the function takes it.
- Take the kit's `apps/web/tests/config/agent-directory.test.ts`, `packages/kit-agents/tests/config/agent-key-typing.test.ts` and `packages/kit-agents/tests/api/agent-directory-paths.test.ts`.

## Conflicts to expect

- `apps/web/src/plugins/api/index.ts` → the `app-agents` import is replaced by a local `appAgentDirectory()` and `listBindableAgents` moves here from `agent-runs.ts` → keep the copy's own members, take the kit's lines.
- `packages/kit-agents/src/runtime/internal/agent-run-body.ts` → the registry import goes and `agents` moves after `units` in `runAgentRun`'s destructuring (a default may only read the bindings to its left) → take the kit's order.

## Verify

- `pnpm test config apps/web/tests/config/agent-directory.test.ts packages/kit-agents/tests/config/agent-key-typing.test.ts` passes.
- `pnpm test api packages/kit-agents/tests/api/agent-directory-paths.test.ts` passes.
- `pnpm gate` passes.
