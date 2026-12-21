---
paths:
  - apps/web/tests/api/**
  - packages/*/tests/api/**
  - packages/kit-testkit/src/fixtures/**
  - apps/web/src/plugins/*/tests/api/**
  - packages/kit-*/src/testing/**
  - apps/web/tests/*/api/**
---

# API tests: background work and fakes

How an api test drives what runs outside a request. Every entry point is a plain function: call it, then
assert on rows and on the recording fakes in `stubs(env)`. Never `vi.mock` a module. The projects and the
database rules: `.claude/rules/kit/testing.md`. The harness: `packages/kit-testkit/README.md`.

| What | Drive it with | Assert on | Template |
|---|---|---|---|
| a producer | the route | `stubs(env).queue.messages`, and that the work was not done inline | the route's own test |
| a job | `processJobsBatch(batch, { env, config, logger, platform: testPlatform(env), contracts, createDb })` | rows, `ack`, `retry` | `packages/kit-core/tests/api/jobs-consumer.test.ts` |
| cron | `runCron(cron, env, ctx, { unit, tenants })` | each task's report; unknown cron is `[]` | `packages/kit-core/tests/api/` |
| an agent run | `runAgent`, or the Workflow with `createFakeWorkflowStep()` | step names, `agent_runs`, `agent_run_events` | `packages/kit-agents/tests/api/agent-run-runtime.test.ts` |
| a nudge | the route, then `waitOnExecutionContext(ctx)` | `stubs(env).hub.broadcasts` | `realtime-nudges.test.ts` |
| an upload | `directUpload(env, cookie, target, file, fields?)` | the row, `stubs(env).files.objects`, 413 and 415 | `uploads.test.ts` |
| knowledge | the `RecordingAi` stub as embedder and converter | `documents.status`, chunks, another tenant's search | `ingest-retrieval.test.ts` |
| a trace | `createTracer({ sinks: [collect] })` | the recorded spans | `packages/kit-core/tests/config/observability.test.ts` |

## Models

- `overrideResolveChatForTests(…)` with a `FakeChatClient(script)`, and `overrideResolveDecisionsForTests`,
  at the top of the file; both reset after it. `calls[i]` holds the prompt and tools each turn sent
- For a route that resolves chat itself (a plugin's `streamChat`): `scriptPlatformChat(env, turns)`
- Read a stream with `aguiFrames(res)` and assert the sequence with `aguiTypes`
- An adapter takes an injected `fetch`. No test reaches a provider

## Traps

- **An app test gets the host as `testHost`** (`@rocketflare/kit-testkit/fixtures/entry-points`): an
  agent run is `class AgentRunWorkflow extends createAgentRunWorkflow(testHost) {}`. Never import
  `@/kit` into a test: it reaches every unit's internals, and the unit-boundary check fails

- **Scope `runCron`** with `unit` and `tenants`: unscoped, a tick runs every task for every tenant in the
  suite
- A job that names a tenant needs that tenant to exist, or it is acknowledged without running
- **Assert that a Workflow's step names are distinct**: the platform replays a repeated name's result
- **For an approval gate, assert that the handler was not called** before the answer, and ran exactly once
  after it, across a step retry
- `createConversationAs` resolves the chat model when it creates: script the fake model before it
- A missing binding is `createTestEnv({ AI: undefined })`; assert the 503 and that nothing was written
- The WebSocket's 101 cannot run under Node: a route test stops at the forwarded request

## What every API test file includes

- For a list or read, tenant B cannot see tenant A's row
- A 401 without a session, and a 403 for the wrong role
- The error envelope `{ error, statusCode, code? }` on at least one failure
