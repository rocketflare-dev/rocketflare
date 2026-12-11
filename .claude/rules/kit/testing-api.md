---
paths:
  - apps/web/tests/api/**
  - packages/*/tests/api/**
  - packages/kit-testkit/src/fixtures/**
  - apps/web/src/plugins/*/tests/api/**
  - packages/kit-*/src/testing/**
---

# API tests: background work, producers, uploads

How an api test drives what runs off the request: the queue consumer, cron, workflows, agent runs,
producers and uploads, each as a plain function with no platform. The projects, the database
discipline and the isolate marker are `.claude/rules/kit/testing.md`, which loads with this file.

## Testing background work — plain functions, no platform

- Queue consumer (`packages/kit-core/tests/api/jobs-consumer.test.ts` is the template): build messages with
  `buildJobEnvelope(input)` from kit-core's `jobs/internal/producer.ts` (or a deliberately invalid body for the poison
  path) and call the plain function directly —

  ```ts
  const message = { id: crypto.randomUUID(), timestamp: new Date(), body, attempts: 1, ack: vi.fn(), retry: vi.fn() }
  const batch = { queue: 'rocketflare-jobs', messages: [message], ackAll: vi.fn(), retryAll: vi.fn() } as unknown as MessageBatch<unknown>
  await processJobsBatch(batch, { env, config: loadConfig(env), logger: fakeLogger(), platform: testPlatform(env), contracts, createDb: () => ({ db, close }) })
  ```

  `createDb` lets the test hand in the shared pool with a `close` spy (assert it was called once per
  message). Assert on DB rows and `ack`/`retry` — valid → `ack`, invalid envelope → `ack` and no
  retry, handler threw → `retry({ delaySeconds: backoffSeconds(attempts) })`. The dispatcher
  `queueHandler(kit)(batch, env, ctx)` — the Worker's own entry — is tested the same way with the
  two queue names, and its `MessageBatch` → `JobBatch` mapping (ack, retry with the backoff, attempts,
  `ackAll`) beside it (`queue-dispatch.test.ts`). A hand-built `JobContext` (or consumer deps) takes
  `platform: testPlatform(env)` (`packages/kit-testkit/src/fixtures/platform.ts`, the app's `kit.platform` over the
  binding fakes: its `jobs` validates, then sends to `stubs(env).queue`) and `contracts`; code on
  `platform.jobs` alone can take `RecordingJobsQueue` (`@testkit/unit`, validates the same)
- Durable Object: declare the class as `worker.ts` does (`class NotificationsHub extends
  createNotificationsHub() {}`, `@rocketflare/kit-platform-cloudflare/notifications-hub`), instantiate it with a fake `DurableObjectState`
  (`getWebSockets(tag)` over tagged fake sockets with `send` spies) and call the RPC methods; the
  101 upgrade cannot run under Node (`notifications-hub.test.ts`, which stubs
  `WebSocketRequestResponsePair` with `vi.stubGlobal`). Route tests for `/ws` stop at the forwarded request
- Nudges: `stubs(env).hub.broadcasts` after `waitOnExecutionContext(ctx)` — assert the tenant id,
  the method and the event `type`; `realtime-nudges.test.ts` covers the kit's emitters. A
  hand-built `Realtime` is `{ defer, hub: testHub(env) }` (kit-platform-cloudflare's `testing/internal/bindings.ts`: the hub the app
  builds over the namespace stub) when the test reads `stubs(env).hub`; code written against the
  platform takes the neutral `RecordingRealtimeHub` (kit-core's `testing/internal/realtime-hub.ts`, also `@testkit/unit`:
  `sends`, `closes`, `accepted`) and needs no Durable Object fake
- Workflow (`agent-run-workflow.test.ts`, a fake chat client through `overrideResolveChatForTests`):
  the step bodies are plain functions in kit-agents' `runtime/internal/runtime.ts` — `claimStep(db, platform,
  logger, params)`, `executeRun(db, cfg, env, logger, params, { agents, platform })`,
  `finishStep(db, platform, logger, params, outcome?)`, `platform: testPlatform(env)` (its `runs`
  IS `stubs(env).workflow`; a neutral `RecordingRunEngine` is `@testkit/unit`'s) — call them against
  Postgres, or declare `class AgentRunWorkflow extends createAgentRunWorkflow(kit) {}` and drive `run({ payload: { runId, tenantId } }, createFakeWorkflowStep().step)`
  (both on `@testkit/integration`, with `InterruptDeclinedError` for a swapped body that declines:
  a unit's test swaps its agent's body in the app's agent table, `AGENTS[key] = { ...original, run }`);
  assert on `calls` (`claim`, `execute#0` with its `retries`/`timeout` config, then `resume#0` /
  `expire#0` / `execute#1` for a parked run, `finish`) and on the `agent_runs` / `agent_run_events`
  rows. **Assert the step NAMES are distinct** — the platform replays a repeated name's recorded
  result; `RecordingRunEngine.serve(body)` replays a body as it does (`agent-run-engine.test.ts`). Test the claim-row gate: `claimRun` on a settled row returns
  `null` and `claimStep` returns `false`; a cancel while `queued` never reaches `execute`
- A route that resolves chat through the REAL seam (a plugin's `streamChat`): `scriptPlatformChat(env,
  turns)` (the binding fakes, re-exported by `@testkit/integration`) scripts the `AI` binding
  stub's chat answers — `{ text?, toolCalls?: [{ name, input }], usage? }` per turn — and returns
  the recorded calls; `createTestEnv({ AI: undefined })` is the 503 (`plugin-stream-chat.test.ts`)
- AI seam: `overrideResolveChatForTests(async () => ({ client: new FakeChatClient(script), provider,
  model, source, billedToPlatform: false, maxOutputTokens }))` at the top of the file, and
  `overrideResolveDecisionsForTests` for `ctx.decide` (`chat.test.ts`, `agent-triage-research.test.ts`);
  `packages/kit-testkit/src/setup/api-setup.ts` resets both after each file, so the file shares the `api` registry. Record
  calls inside the override if the test asserts on them — never `vi.mock` the module.
  `FakeChatClient(script)` (`packages/kit-testkit/src/fixtures/ai.ts`) answers turns of `{ text, toolUses, usage, error }`,
  streams text in word-sized deltas and records every `calls[i]` (`ChatParams`) so a test can assert the
  system prompt, tools and `toolChoice` the route sent; `aguiFrames(res)` parses an AG-UI stream body
  back into typed events, `splitSseFrames` returns `{ event, id, data, raw }` per frame (so a test can assert there is NO
  `event:` line, that `id:` lands only on the last frame of a row's group, and that a binary
  transport wrote no comment frames), and `aguiTypes` / `customEvents` / `customEvent` let a test assert the SEQUENCE
  rather than a dozen literals. Adapters (`ai-client.test.ts`) take an injected `fetch` — `sseResponse(chunks)`
  builds a fake `text/event-stream` `Response` — so no test reaches a provider. Connection-test and
  resolver branches use `createTestEnv({ ANTHROPIC_API_KEY, EMBEDDINGS_API_KEY })` overrides
- **Human-in-the-loop (issue #17)** spreads over five files and each owns one seam:
  `packages/kit-contracts/tests/config/agent-interrupts.test.ts` (the pure contracts — payload schemas, `INTERRUPT_REJECTION`,
  and the golden assertion that `AGENT_RESUME_EVENT` matches `/^[A-Za-z0-9_-]{1,100}$/`, because
  Cloudflare rejects a `.` with `workflow.invalid_event_type` and no fake would ever catch it);
  `agent-interrupts.test.ts` (the service: create-or-read on `(run_id, key)`, compare-and-set,
  expiry); `agent-interrupt-routes.test.ts` (403 under `approvers: 'admin'`, 409 on a double answer,
  404 across tenants, `editedInput` without `allowEdits` → 400); `agent-tool-loop-interrupt.test.ts`
  (**the gate raises BEFORE the handler runs — assert the spy was not called**; a whole turn parks
  when one of three calls is gated; an approved tool executes exactly once across a step retry);
  and `agent-run-stream.test.ts`, which injects `{ now, sleep }` (`RunStreamDeps`) so the suite is
  never timer-bound, and asserts a body error emits **no `RUN_ERROR`** — the deliberate inversion of
  the chat rule
- Agent runs (`agent-runs.test.ts`): `POST /api/agents/runs` → 202 + a `queued` row + one entry in
  `stubs(env).workflow.created` with `id === run.id`; the exclusive dedupe (same run back with
  `deduplicated: true`; 409 with `?strict=1`); `createTestEnv({ AGENT_RUN_WORKFLOW: undefined })` →
  503; reconcile-on-read by `workflow.setStatus(id, { status: 'errored' })` then `GET /runs/:id`
- Ingest/retrieval (`ingest-retrieval.test.ts`, `document-index-job.test.ts`): the `RecordingAi` stub
  is the embedder (override `respond` for keyword-keyed vectors), assert `documents.status`,
  `chunks` count, `stubs(env).queue.messages` for the `document.index` handoff over 50 chunks, and that
  tenant B's search never returns tenant A's chunks
- Uploads into knowledge (`document-upload.test.ts`, `document-convert-job.test.ts`): the same stub's
  `toMarkdown` records `stubs(env).ai.conversions` and answers markdown made of the blob's bytes, so a
  fixture PDF is text typed `application/pdf`; override `convert` for `format: 'error'` (→ `failed` +
  ack) or a throw (→ `failed` + retry); `createTestEnv({ AI: undefined, EMBEDDINGS_API_KEY })` is the
  Worker that embeds but cannot convert (503 `conversion_not_configured`, nothing stored)
- Tracing: `packages/kit-core/tests/config/observability.test.ts` needs no database — `createTracer({ sinks:
  [collect] })` hands a test every recorded span, `tracerFor(cfg, { fetch })` takes an injected
  `fetch` for the OTLP POST, and the OTLP/JSON request is compared to a FIXTURE (the protobuf case
  walks the bytes back with a small decoder). Nesting is asserted through the real `runToolLoop`, so
  the tool span comes from the kit's tool runner, not the test. `packages/kit-agents/tests/api/traces.test.ts` writes
  spans through `databaseSpanStore(db)` and reads them back through `/api/traces` (tenant B's id is a
  404). The integration assertions live beside the paths they cover: `agent-run-workflow.test.ts`
  (one trace per run, `execute#0` under the derived root) and `chat-tools.test.ts` (chat → tool →
  retrieval → embeddings, `messages.trace_id`). `JobContext.tracer` is OPTIONAL, so a hand-built job
  context needs none
- Cron: `runCron(cron, env, ctx, { unit, tenants })` (`@testkit/integration`; `dispatchScheduled` is its deprecated alias), assert each task's report; unknown cron → `[]`.
  Scope it: unscoped, a tick runs every unit's tasks for all ~1,000 suite tenants. `unit`/`tasks`
  pick tasks (throw if unregistered), `tenants` sees the rest as off, `registry` is a test's table.
  A PLUGIN's cron task is tested the same way and the test belongs to the plugin (the analytics
  plugin's `scheduled-facts.test.ts` asserts `SCHEDULED_TASKS` registers `analytics.refreshFactTables`
  under `'15 * * * *'`, then dispatches it and reads the fact rows) — which is the one thing that
  proves the host's toml and the plugin's task met, because a task under an expression no toml
  declares never runs
- Producers: assert on `stubs(env).queue.messages` (RecordingQueue) — `body.type`, `body.payload` —
  and that the route did NOT do the work itself (no `[email:dev]` line, no provider fetch)
- Uploads: `directUpload(env, cookie, target, { bytes, name, type }, fields?)`
  (`@testkit/integration`; `packages/kit-testkit/src/internal/uploads.ts`) runs presign → the Worker's own PUT URL (no R2 keys in tests) → confirm and answers
  the confirm (or the refusal before it); `createUploadRequest` / `putUpload` / `confirmUploadRequest`
  are the steps alone. Assert the row, the object in `stubs(env).files.objects`, and the 413/415
  envelopes (`files.test.ts`, `document-upload.test.ts`; the shared flow — mismatch, expiry,
  cross-tenant 404, prune, the key rule, write-once — is `uploads.test.ts`; a test plugin target
  declares its `permission`). A UI test stubs the three calls with
  `uploadRoutes(confirmAnswer)` and reads them back with `uploadCalls`
  (`@rocketflare/kit-testkit/fixtures/upload-routes`)

## What every API test file includes

- A tenant-isolation assertion for list/read endpoints (tenant B cannot see tenant A's row); for a
  cube or other query surface a plugin adds, that assertion is a case in the plugin's own isolation test
- An unauthenticated 401 and a wrong-role 403 for a protected route
- The error envelope shape `{ error, statusCode, code? }` on at least one failure path
