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
  - row: kit-testkit/./unit#RequestCtxOptions
    change: compatible
---

## What changed

A unit's route can now settle a stale agent run against the run engine at once, and describe a model call's `AiError` in the kit's own words, both from kit-sdk's public entries.

- `@rocketflare/kit-sdk/agent-runs` adds `settleAgentRun(ctx, runId)` and its `AgentRunSettler` type: a run whose engine instance ended is settled now, as the kit's run read settles it, rather than at the hourly sweep. It answers the run's status after settling.
- `RequestCtx` gains `settleAgentRun(runId)`, the door behind it: another organisation's run and none are 404, an agent of a unit the route's unit neither is nor `dependsOn` is 403 `agent_outside_unit`, and no permission of the person's is asked.
- `@rocketflare/kit-sdk/ai` re-exports `describeAiError(err)`, kit-ai's own function, beside `AiError`, `AiErrorCode` and `isRetryableAiError`.
- `@rocketflare/kit-testkit/unit`'s `makeRequestCtx` takes a `settleAgentRun` option; without it the call throws and points at `request(...)`.
- New public exports (free to add, so the front matter declares only the two types that changed): `kit-sdk/./agent-runs#settleAgentRun`, `kit-sdk/./agent-runs#AgentRunSettler`, `kit-sdk/./ai#describeAiError`.
- Docs: `docs/CONCEPTS.md` (§9 structured calls, §16 settling a stale run), `.claude/rules/kit/plugin-server.md`, `.claude/rules/kit/testing-plugins.md`, `packages/kit-sdk/README.md`.

## How to apply

- If the app added `settleAgentRun` to kit-sdk's `agent-runs.ts` and `http.ts`, `describeAiError` to kit-sdk's `ai.ts`, and the `settleAgentRun` option to kit-testkit's `unit.ts`, take the kit's files at the upgrade: they merge to the kit's, and the app's edits to the two packages go away. The kit's `packages/kit-sdk/tests/api/route-settle-agent-runs.test.ts` reads the Workflow stub as `stubs(env).workflow?.`, which the kit's typecheck of package tests requires; where the app's copy reads `stubs(env).workflow.`, take the kit's.
- An app that builds a `RequestCtx` by hand (rather than through `requestCtx(c)` or `makeRequestCtx`) adds a `settleAgentRun` member.
- Nothing to do for any other app: the change is in `packages/kit-sdk` and `packages/kit-testkit`.

## Conflicts to expect

None, for an app that made the same edit: the kit's code is the same text.

## Verify

- `pnpm test api packages/kit-sdk/tests/api/route-settle-agent-runs.test.ts` passes.
- `pnpm gate` passes.
