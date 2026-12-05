---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Every context the kit builds now carries an actor: a job with no stamp runs as its unit's system actor, and the published context types keep `actor` optional only until the plugin majors.

- A queued job whose envelope carries no actor stamp runs as the system actor of the unit that handles its type (kit-core's for a type no unit claims). `JobContext.actor` and `TaskContext.actor` (cron and inbound email) are required: the consumer and the dispatchers always set them.
- `requestCtx` and its `detached()` and `ai` read the request's actor through `actorOfAuth(auth)`: the stamp every auth build site sets, or, for an auth context built by hand, the session's facts.
- `toolCtx` and `agentCtx` hand on the public actor when the context they are handed carries none (a context built by hand). Every context the kit builds carries its own.
- A plugin's sign-in (`identityFor`) provisions as the public actor; a plugin Workflow's steps run as `actor`, else the system actor of `unit` (new optional field on `workflowCtxOn`'s invocation, and a fifth parameter of the app's `workflowCtx`), else kit-core's.
- `actor` on `PluginContext`, `ToolCtx` and `AgentCtx`, and `contracts`, `platform`, `units` on `AgentToolContext`, stay optional and `@deprecated No replacement`: they become required with the plugin majors, not at 1.0, because published plugins build these contexts by hand in their tests.

## How to apply

- Take the kit's packages: the change is in kit-core (`jobs/internal/consumer.ts`, `jobs/internal/scheduled.ts`, `permissions/internal/actor.ts`), kit-sdk (`ai.ts`, `http.ts`, `jobs.ts`, `email.ts`, `emit.ts`, `identity.ts`, `workflow.ts`, `types.ts`) and kit-testkit.
- A test of the app's that builds a `JobContext` or `TaskContext` by hand: add `actor` (a system actor from the test kit's makers, `makeJobCtx` / `makeCronCtx`, which already fill it in).
- A plugin Workflow the app owns: pass the plugin's id as `workflowCtx`'s fifth argument so its steps run as that unit.
- Reword any of the app's own text that says the context fields become required "at 1.0": it is the plugin majors.

## Conflicts to expect

- A test that pinned "no `actor` on an unstamped job's context" now sees the unit's system actor.

## Verify

- `pnpm test api packages/kit-core/tests/api/job-actor.test.ts packages/kit-core/tests/api/job-actor-pins.test.ts` passes.
- `pnpm test config packages/kit-sdk/tests/config/kit-contexts-carry-actor.test.ts` passes.
