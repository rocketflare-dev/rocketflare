---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Cron and inbound email now run through `scheduledHandler(kit)` and `emailHandler(kit)`, every entry point opens its database through `kit.database`, and a handle closes only after the work its invocation deferred has settled.

- The fix: a request, cron tick or inbound message used to close its database handle while work it had deferred (`defer`, a session touch, the tracer's flush, a task's `ctx.waitUntil`) could still be running. On postgres.js 3.x that work reconnects the closed client and the connection is never ended. `packages/kit-core/src/platform/internal/deferred.ts` (`trackDeferred`) records every deferred promise and closes after all of them have settled; a rejected one still closes, once.
- `src/kit.ts` gains `database: (env, config) => cloudflareDatabase(env, config)` (`packages/kit-platform-cloudflare/src/database.ts`, now the one kit reader of `HYPERDRIVE` besides `db/client.ts`); `EnvHost` (`packages/kit-core/src/platform/host.ts`) gains `database` and a new `Invocation` type.
- `src/worker.ts`: `scheduled: scheduledHandler(kit)` and `email: emailHandler(kit)` (`src/platform/cloudflare/{scheduled,email,invocation}.ts`). The `scheduled` and `email` functions in `api/scheduled.ts` and `api/email.ts` are gone.
- `dispatchScheduled(inv, cron, registry?)` and `dispatchEmail(inv, message, registry?)` take an `Invocation` (config, platform, database opener, recorded `waitUntil`). `TaskContext` (and so `EmailContext`) has a required `platform`.
- `databaseMiddleware` is a factory: `api/index.ts` mounts `databaseMiddleware(c => kit.database(c.env, c.get('config')))`. It also sets `openDatabase` and `deferred` on the request; `deferOrAwait` records on `deferred`. `streamDatabase(c)` opens through `openDatabase`; `ownConnectionSpanStore(open)` takes the opener.
- `processJobsBatch`'s `createDb` is required; `queueHandler` passes `() => kit.database(env, config)`.
- `prunePendingUploads(db, platform)` deletes through `platform.bucket(binding)`.
- `InboundEmail` (`packages/kit-core/src/platform/types.ts`) is the neutral message kit-core dispatches. The plugin API's `EmailHandler` still hands a plugin Cloudflare's `ForwardableEmailMessage`; nothing a plugin imports changed. `@testkit/integration`'s `dispatchScheduled(cron, env, ctx)` keeps its signature.
- Rationale and gaps: `docs/CONCEPTS.md` §4 and §5.

## How to apply

- Take the kit's new files: `packages/kit-core/src/platform/internal/deferred.ts`, `apps/web/src/platform/cloudflare/{database,invocation,scheduled,email}.ts`, `packages/kit-testkit/src/fixtures/entry-points.ts`, `packages/kit-core/tests/config/deferred-work.test.ts`, `packages/kit-platform-cloudflare/tests/api/deferred-close.test.ts`.
- Take the kit's versions of `apps/web/src/platform/{host,types}.ts`, `apps/web/src/api/middleware/{database,tracing}.ts`, `packages/kit-core/src/http/types.ts`, `packages/kit-core/src/http/route-helpers.ts`, `packages/kit-core/src/observability/internal/span-store.ts`, `packages/kit-core/src/jobs/internal/consumer.ts`, `packages/kit-platform-cloudflare/src/queue.ts`, `packages/kit-core/src/files/uploads.ts`, `packages/kit-sdk/src/email.ts`, `apps/web/src/plugins/types.ts`, `apps/web/tests/kit/{integration,unit}.ts`.
- In `apps/web/src/kit.ts`, add the `database` line and its import. In `apps/web/src/worker.ts`, drop the `email` and `scheduled` imports from `./api/…`, import `emailHandler` and `scheduledHandler` from `./platform/cloudflare/…`, and export `scheduled: scheduledHandler(kit), email: emailHandler(kit)`. In `apps/web/src/api/index.ts`, replace `app.use('*', databaseMiddleware)` with `app.use('*', databaseMiddleware(c => kit.database(c.env, c.get('config'))))`.
- `packages/kit-core/src/jobs/internal/scheduled.ts` is the file copies edit most (their own tasks in `CORE_SCHEDULED_TASKS`, their own `run…` helpers). Keep the copy's file and port four changes into it by hand: the `TaskContext` gains `platform: Platform` (import `Platform` from `../platform/types` and `Invocation` from `../platform/host`); `prunePendingUploadsTask` passes `platform` instead of `env`; replace the whole `dispatchScheduled` function with the kit's (it takes `(inv, cron, registry)`, reads `env`/`config`/`platform` off `inv`, opens with `inv.openDatabase()`, hands tasks `platform` and `waitUntil: p => inv.waitUntil(p)`, and ends with `await inv.closeWhenSettled(handle.close)`); delete the `scheduled` function at the bottom and the now-unused `loadConfig`, `openDatabase` and `AppBindings` imports. The copy's tasks themselves do not change; one that read a binding off `ctx.env` may now take the member from `ctx.platform`.
- `packages/kit-core/src/email/internal/inbound.ts`, if the copy edited it: the same four moves — `dispatchEmail(inv, message, registry)`, `inv.openDatabase()`, `platform` and `inv.waitUntil` in the context, `await inv.closeWhenSettled(handle.close)` — plus `EmailHandler<M extends InboundEmail = InboundEmail>`, and delete `email`.
- A copy's own code that called `dispatchScheduled(cron, env, ctx)` or `dispatchEmail(message, env, ctx)` from `api/`, or `scheduled(...)` / `email(...)`, calls the test helpers of the same names in `packages/kit-testkit/src/fixtures/entry-points.ts` (tests), or `scheduledHandler(kit)(controller, env, ctx)` / `emailHandler(kit)(message, env, ctx)`.
- A test that mounts `databaseMiddleware` on a bare router mounts `testDatabaseMiddleware` from `packages/kit-testkit/src/fixtures/entry-points.ts`. A test calling `processJobsBatch` without `createDb` passes one. A test calling `prunePendingUploads(db, env)` passes `testPlatform(env)`. A test building a `TaskContext` or `EmailContext` by hand adds `platform: testPlatform(env)`.
- Copy-owned code that opened a database with `openDatabase({ ...config, HYPERDRIVE: env.HYPERDRIVE })` in a request opens it with `c.get('openDatabase')` (or `streamDatabase(c)`), and in a cron task uses `ctx.db`.
- Copy-owned code that called `c.executionCtx.waitUntil(p)` directly calls `deferOrAwait(c, () => p)` (or a route's `defer`) so the request's close waits for it.

## Conflicts to expect

- `apps/web/src/worker.ts` → the copy added exports or classes → keep them; only the `scheduled` and `email` lines and their imports change.
- `packages/kit-core/src/jobs/internal/scheduled.ts` → the copy's tasks and table differ → keep them; port only the four changes above.
- `apps/web/src/api/index.ts` → the copy reordered or added middleware → keep it; only the `databaseMiddleware` line changes.
- A copy's plugin email handler typed `(message: ForwardableEmailMessage, …)` → compiles unchanged.

## Verify

- `pnpm test config packages/kit-core/tests/config/deferred-work.test.ts packages/kit-platform-cloudflare/tests/config/platform-storage.test.ts` and `pnpm test api packages/kit-platform-cloudflare/tests/api/deferred-close.test.ts packages/kit-platform-cloudflare/tests/api/scheduled.test.ts packages/kit-core/tests/api/email-inbound.test.ts` pass.
- `grep -rn "HYPERDRIVE" apps/web/src --include='*.ts'` finds only `env.ts`, `config.ts`, `db/client.ts`, `platform/cloudflare/database.ts`, `api/workflows/agent-run-body.ts` and `plugins/api/workflow.ts` (and the copy's own Workflow code).
- Under `pnpm dev`, `curl "http://localhost:3000/cdn-cgi/handler/scheduled?cron=0+4+*+*+*"` logs `scheduled run complete` with every task `ok`.
- `pnpm gate` passes.
