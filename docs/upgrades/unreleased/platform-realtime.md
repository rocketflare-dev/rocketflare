---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Kit code now reaches realtime through a neutral `Platform` the app builds per invocation in a new `apps/web/src/kit.ts`, and a `Realtime` is `{ defer, hub }` instead of `{ defer, env }`.

- `packages/kit-core/src/platform/types.ts` declares the whole `Platform` interface (Rocketpod's names: `jobs`, `storage`, `bucket()`, `realtime`, `runs`, `rateLimiter`, `locks`, `ai`, `converter`, `versionId`), `EMPTY_PLATFORM`, `Defer`, `WaitUntil` and the realtime types (`RealtimeHub`, `Broadcaster`, `BroadcastResult`, `SocketCloseTarget`, `RealtimeMember`). Only `realtime` is filled in today; `JobsQueue`, `StorageService`, `RateLimitDecision` and `MarkdownConversion` moved there and are re-exported from their old modules.
- The Cloudflare side is `apps/web/src/platform/cloudflare/`: `cloudflarePlatform(env, config)`, the hub over `NOTIFICATIONS_HUB` (`cloudflareRealtime`) and the Durable Object, now a factory: `worker.ts` declares `export class NotificationsHub extends createNotificationsHub<AppBindings>() {}`. `apps/web/src/api/durable-objects/` is gone. The class export name and the binding are unchanged, so no `[[migrations]]` entry is needed.
- A request gets its platform from `platformMiddleware` (mounted in `api/index.ts` right after `configMiddleware`) and reads it with `platformOf(c)`. `worker.ts` hands `kit` to `queue`, which gives every job `JobContext.platform`; `AgentRunWorkflow` builds one per `run()` and passes it to `runAgentRun` as `deps.platform`.
- `GET /ws` hands the upgrade to `platform.realtime.accept(request, member)`, which forwards a fresh request carrying only the session's identity. `HUB_HEADERS` are private to `platform/cloudflare/`. Behaviour is unchanged, including a 500 when the hub binding is missing.
- `services/realtime.ts` keeps every function but reaches the hub only through `rt.hub`; `HubEnv` and `createHubBroadcaster` are gone. `collectingRealtime(hub)` takes the hub. The agent runtime's `claimStep`, `executeRun` and `finishStep` take the hub in their options (`{ hub }`); `createStepRealtime(hub, logger)`.
- The plugin API is unchanged: `createStepRealtimeFor(env)` still takes the context's `env`. `@testkit/unit` adds `RecordingRealtimeHub`, a neutral fake hub.

## How to apply

- Take the kit's `apps/web/src/platform/` (`types.ts`, `host.ts`, `cloudflare/`), `apps/web/src/kit.ts`, `packages/kit-core/src/http/middleware/platform.ts`, and delete `apps/web/src/api/durable-objects/notifications-hub.ts`.
- In `apps/web/src/worker.ts`, replace the `export { NotificationsHub } from …` line with `export class NotificationsHub extends createNotificationsHub<AppBindings>() {}` (import `createNotificationsHub` from `./platform/cloudflare/notifications-hub`) and pass the host to the queue entry: `queue: (batch, env, ctx) => queue(batch, env, ctx, host)`. Keep it a class declaration: `export const` turns the generated binding type into `any`.
- In `apps/web/src/api/index.ts`, add `app.use('*', platformMiddleware(c => kit.platform(c.env, c.get('config'))))` straight after `app.use('*', configMiddleware)`.
- Take the kit's `api/types.ts`, `api/queue.ts`, `api/queues/jobs.ts`, `api/services/realtime.ts`, `api/routes/ws.ts`, `api/workflows/agent-run.ts`, `api/workflows/agent-run-body.ts`, `api/services/agents/runtime.ts` and `api/services/agents/triggers.ts`.
- Wherever the copy's own code builds a `Realtime`, write `{ defer, hub: platformOf(c).realtime }` on a request (import `platformOf` from `api/middleware/platform`), `collectingRealtime(ctx.platform?.realtime ?? null)` in a job handler, and `{ defer, hub: testHub(env) }` in a test (`packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`). Replace a `createHubBroadcaster(env)` with `cloudflarePlatform(env, config).realtime`, and an import of `@/api/durable-objects/notifications-hub` with `@/platform/cloudflare/notifications-hub`.
- A test that instantiated `NotificationsHub` declares it first: `class NotificationsHub extends createNotificationsHub() {}`.

## Conflicts to expect

- `apps/web/src/worker.ts` → the hub export line and the `queue` entry changed → keep the copy's other exports and the `plugins/worker-exports` line.
- `apps/web/src/api/index.ts` → one middleware line after `configMiddleware` → keep the copy's own mounts.
- A route or service of the copy's own that built `{ defer, env: c.env }` → fails to compile on `env` → use `hub: platformOf(c).realtime`.

## Verify

- `pnpm typecheck` passes and leaves `apps/web/worker-configuration.d.ts` typing `NOTIFICATIONS_HUB` as `DurableObjectNamespace<import("./src/worker").NotificationsHub>`.
- `pnpm test api packages/kit-core/tests/api/ws.test.ts packages/kit-core/tests/api/ws-identity.test.ts packages/kit-core/tests/api/realtime-nudges.test.ts` and `pnpm test config packages/kit-platform-cloudflare/tests/config/platform-realtime.test.ts` pass.
- `pnpm gate` passes.
