---
breaking: false
migrations: []
areas: [tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`@testkit/integration` and `@testkit/unit` export what a domain's tests need for uploads, an agent's tools and the agent Workflow, so those tests no longer import kit internals.

- `@testkit/integration` exports `directUpload`, `createUploadRequest`, `putUpload`, `confirmUploadRequest` and `TestUploadFile` (the upload flow the testing rules already told app tests to use).
- `@testkit/integration` exports `createAgentRunWorkflow`, `createFakeWorkflowStep` / `FakeWorkflowStepOptions` and `InterruptDeclinedError`, to drive the agent Workflow with an agent's body swapped in the app's agent table.
- `@testkit/unit` exports `buildAgentTools`, the tools a run is offered, beside `makeAgentToolContext`.
- `.claude/rules/kit/testing-api.md`, `.claude/rules/kit/testing-plugins.md` and kit-testkit's README say so.

## How to apply

- Nothing to do for the kit's part: the changes are in `packages/kit-testkit`, which the upgrade merges.
- A test that imported `directUpload` from `@rocketflare/kit-testkit/internal/uploads`, `buildAgentTools` from `@rocketflare/kit-ai/knowledge/tools`, `createAgentRunWorkflow` from `@rocketflare/kit-platform-cloudflare/agent-run` or `InterruptDeclinedError` from `@rocketflare/kit-ai/tool-loop/agent-loop` imports it from `@testkit/integration` (or `buildAgentTools` from `@testkit/unit`) instead.

## Conflicts to expect

None.

## Verify

- `pnpm test api packages/kit-testkit/tests/api/testkit-unit-doors.test.ts` passes.
- `pnpm test config apps/web/tests/config/units.test.ts` passes.
