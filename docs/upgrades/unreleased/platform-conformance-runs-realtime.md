---
breaking: false
migrations: []
areas: [tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Durable runs and realtime each have one conformance suite in the test kit, run over the Cloudflare implementation and the in-memory fakes, and the in-memory run engine now runs and replays a run's body.

- `@testkit/conformance/platform/runs` (`describeRuns`) and `@testkit/conformance/platform/realtime` (`describeRealtime`) state each capability's rules at their head, each marked promised, not checked, not promised or a Cloudflare detail, and assert the promised ones. `tests/config/platform-runs-conformance.test.ts` and `tests/config/platform-realtime-conformance.test.ts` run each twice; `tests/config/platform-conformance-imports.test.ts` now also allows `@rocketflare/shared/kit/realtime`.
- `RecordingRunEngine` (`@testkit/unit`, `stubs(env).workflow`) gains `serve(body, stepOf?)`: every instance created afterwards runs the body over a journal, parks on a wait, and on the event (or `evict(id)`) runs the body again from the top, each completed step answering its recorded result. `settled(id)`, `stepsRun(id)` and `invocations(id)` read it; `invocationStep` is the neutral `Step` it hands, `RunInvocation` the journal a runtime's own step type wraps. Without `serve` it records as before.
- `RecordingRunEngine` records `created` params and `events` payloads as copies taken at the call, as Workflows serialises them.
- `workflowStepOf(invocation)` in `packages/kit-platform-cloudflare/src/testing/internal/cloudflare-workers.ts` is the `WorkflowStep` a served engine hands a Workflow class, with Workflows' defaults (5 retries, a 10-minute attempt, a 24-hour wait).
- `RecordingRealtimeHub` admits a connection on `accept` (`connections`, `connectionOf(response)`): a send reaches the open connections it targets as one JSON frame and answers how many; `closeSockets` closes them with 4001. Its `sends`, `closes` and `accepted` are unchanged.
- `HostedHubNamespace` and `FakeWebSocket` in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`: a `NOTIFICATIONS_HUB` namespace hosting the app's real hub class, its 101 carrying the client end of a socket pair.
- `packages/kit-agents/tests/api/agent-run-engine.test.ts` drives the run body through the serving engine, so the durable loop is tested under replay. The hub class's broadcast tests and one `accept` test moved into the suite; what stays in `platform-runs.test.ts`, `platform-realtime.test.ts` and `notifications-hub.test.ts` is Cloudflare's alone.

## How to apply

- Take the kit's `packages/kit-testkit/src/conformance/platform/runs.ts` and `realtime.ts`, the two new `apps/web/tests/config/platform-{runs,realtime}-conformance.test.ts` files and `platform-conformance-imports.test.ts`.
- Take the kit's `apps/web/tests/mocks/{runs,realtime-hub,cloudflare-workers,bindings}.ts`, re-adding any member the copy added.
- Take the kit's `packages/kit-platform-cloudflare/tests/config/platform-runs.test.ts`, `platform-realtime.test.ts`, `packages/kit-platform-cloudflare/tests/api/notifications-hub.test.ts` and `agent-run-engine.test.ts`, keeping any test the copy added of its own.
- A test of the copy's own that mutated a run's params or an event's payload after the call, and expected `created` or `events` to change with it, now sees the value as it was at the call.
- A test of the copy's own that drives its run body by hand over a step that runs inline can drive it through `new RecordingRunEngine().serve(body)` instead, so the body is replayed as a durable engine replays it.

## Conflicts to expect

- `packages/kit-core/src/testing/internal/runs.ts` → `RecordingRunEngine` is rewritten in place → take the kit's file and re-add any member the copy added.
- `packages/kit-agents/tests/api/agent-run-engine.test.ts` → its first test and its step helper are replaced → take the kit's file.

## Verify

- `pnpm test config apps/web/tests/config/platform-runs-conformance.test.ts apps/web/tests/config/platform-realtime-conformance.test.ts apps/web/tests/config/platform-conformance-imports.test.ts` passes.
- `pnpm test api packages/kit-agents/tests/api/agent-run-engine.test.ts` passes.
- `pnpm gate` passes.
