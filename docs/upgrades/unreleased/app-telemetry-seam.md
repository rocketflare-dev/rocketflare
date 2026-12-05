---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./db/client#CreateDatabaseOptions
    change: compatible
  - row: kit-core/./http/middleware/request-logger#requestLogger
    change: compatible
  - row: kit-core/./observability/logger#LoggerOptions
    change: compatible
  - row: kit-core/./observability/logger#loggerFor
    change: compatible
  - row: kit-core/./observability/logger#loggerOptionsFor
    change: compatible
  - row: kit-core/./platform/types#Platform
    change: compatible
  - row: kit-testkit/./conformance/database#DatabaseImplementation
    change: compatible
---

## What changed

An app can ship its spans, logs and SQL to a telemetry vendor of its own from `src/kit.ts`, with no package patched: `platform.telemetry` adds a span sink and a log transmit, and `openDatabase`'s `instrument` hands each driver's client to the app.

- New public module `@rocketflare/kit-core/observability/telemetry`: `Telemetry` (`spanSink?(origin)`, `logTransmit?`), `TraceOrigin` (`kind: 'request' | 'job' | 'agent-step' | 'agent-run'`, `remoteParentSpanId?` on a step), and the span types `SpanSink`, `RecordedSpan`.
- `Platform.telemetry?: Telemetry | null` (optional; no runtime builder sets it). Every tracer the kit makes (a request's, a job's, an agent-run step's, the run's own start and root spans) asks `spanSink(origin)` once and adds the sink beside the OTLP exporter and `ai_spans`, which it does not change.
- `LoggerOptions.transmit` and `LogTransmit` (pino's browser `transmit`); `loggerFor` / `loggerOptionsFor` take the telemetry as an optional third argument. The queue, cron, inbound-email and agent-run loggers pass their platform's; `requestLogger(load, platform?)` reads it from the app's platform factory for requests.
- `CreateDatabaseOptions.instrument` / `DatabaseInstrumentation`: hooks `postgres`, `neonHttp` and `neonPool` receive each driver's own client and the URL before drizzle wraps it. The `database:driver` conformance suite proves a statement in and out of a transaction reaches them under both drivers; `DatabaseImplementation.open` passes the option through.
- `AgentRunParams` is public from `@rocketflare/kit-platform-cloudflare/agent-run` (a `run()` override types its event with it); `blankAsUnset` and `optionalBoolean` are public from `@rocketflare/kit-core/config/build`.
- With no telemetry nothing changes: the tracer is still the no-op without a sink, and no logger has a transmit.
- The scaffold's `api/index.ts` mounts `requestLogger(kit.config, kit.platform)`.

| Row | Change |
|---|---|
| `kit-core/./observability/telemetry#Telemetry`, `#TraceOrigin`, `#SpanSink`, `#RecordedSpan` | added |
| `kit-core/./observability/logger#LogTransmit` | added |
| `kit-core/./db/client#DatabaseInstrumentation` | added |
| `kit-core/./config/build#blankAsUnset`, `#optionalBoolean` | added |
| `kit-platform-cloudflare/./agent-run#AgentRunParams` | added |
| `kit-core/./db/client#CreateDatabaseOptions` | compatible (optional `instrument`) |
| `kit-core/./platform/types#Platform` | compatible (optional `telemetry`) |
| `kit-core/./observability/logger#LoggerOptions`, `#loggerFor`, `#loggerOptionsFor` | compatible (optional `transmit` / third argument) |
| `kit-core/./http/middleware/request-logger#requestLogger` | compatible (optional second argument) |
| `kit-testkit/./conformance/database#DatabaseImplementation` | compatible (`open` takes optional options) |

## How to apply

- In `src/api/index.ts`, change `requestLogger(kit.config)` to `requestLogger(kit.config, kit.platform)` so request logs reach an app's log transmit. Without telemetry it changes nothing.
- If `tests/driver/implementation.ts` defines `open` itself, pass the options through: `open: options => openDatabase(env(), appSchema, options)`.
- An app that carries `patches/kit-core.patch` and `patches/kit-agents.patch` for its own telemetry vendor (a module-level `registerObservabilitySinks`, `tracerFor` options `extraSinks` / `detachFrom`, `LoggerOptions.transmit`, `openDatabase`'s `instrument`) drops both patches (`pnpm kit:own kit-core release --discard`, the same for `kit-agents`) and moves to the seam:
  - Delete the registration call (`registerObservabilitySinks(...)`) and its import from `@rocketflare/kit-core/observability/sinks`, which no longer exists.
  - Build a `Telemetry` for a config: `spanSink: origin => origin.kind === 'agent-run' ? null : vendorSink(cfg, { detachFrom: origin.remoteParentSpanId })` (the `extraSinks: false` the patch passed on the run's start and root is now the app's `agent-run` check; `detachFrom` is `origin.remoteParentSpanId`), and `logTransmit: vendorEnabled ? pinoTransmit(...) : undefined`.
  - In `kit.platform`, return `{ ...platform, telemetry: telemetryFor(config) }` around what it built before (any `withRunTraceparent`-style wrapper stays).
  - `kit.database` keeps `openDatabase(..., { instrument })` unchanged; import `DatabaseInstrumentation` from `@rocketflare/kit-core/db/client` as before.
  - Import `SpanSink` / `RecordedSpan` from `@rocketflare/kit-core/observability/telemetry`. The patch's `ATTR` re-export is not public: use the attribute name itself (`'rocketflare.tenant_id'`).
  - In `worker.ts`, type the Workflow override with `AgentRunParams` from `@rocketflare/kit-platform-cloudflare/agent-run` (`WorkflowEvent<AgentRunParams>`) instead of reading it off the class.
  - In `src/config.ts`, import `blankAsUnset` and `optionalBoolean` from `@rocketflare/kit-core/config/build` and delete the copies.
  - Mount `requestLogger(kit.config, kit.platform)` as above. The vendor's request middleware, queue/cron/email wrappers and Workflow subclass stay as they are.

## Conflicts to expect

An app that edited the `requestLogger(...)` line in `src/api/index.ts` keeps its line: add `kit.platform` as the second argument by hand.

## Verify

- `pnpm test config packages/kit-core/tests/config/telemetry.test.ts` passes.
- `pnpm test api packages/kit-core/tests/api/app-telemetry.test.ts packages/kit-agents/tests/api/agent-run-telemetry.test.ts` passes.
- `pnpm test driver` passes, and again with `GATE_SUITE_DRIVER=neon`.
- Once an app has moved to the seam, `.rocketflare.json` `ownership` names neither `kit-core` nor `kit-agents`, and `pnpm kit:verify` passes.
