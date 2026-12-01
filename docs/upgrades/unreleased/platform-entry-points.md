---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Cron and inbound email now run through `scheduledHandler(host)` and `emailHandler(host)`, every entry point opens its database through `host.database`, and a handle closes only after the work its invocation deferred has settled.

- The fix: a request, cron tick or inbound message used to close its database handle while work it had deferred (`defer`, a session touch, the tracer's flush, a task's `ctx.waitUntil`) could still be running. On postgres.js 3.x that work reconnects the closed client and the connection is never ended. `apps/web/src/platform/deferred.ts` (`trackDeferred`) records every deferred promise and closes after all of them have settled; a rejected one still closes, once.
- `src/host.ts` gains `database: (env, config) => cloudflareDatabase(env, config)` (`src/platform/cloudflare/database.ts`, now the one kit reader of `HYPERDRIVE` besides `db/client.ts`); `EnvHost` (`src/platform/host.ts`) gains `database` and a new `Invocation` type.
- `src/worker.ts`: `scheduled: scheduledHandler(host)` and `email: emailHandler(host)` (`src/platform/cloudflare/{scheduled,email,invocation}.ts`). The `scheduled` and `email` functions in `api/scheduled.ts` and `api/email.ts` are gone.
- `dispatchScheduled(inv, cron, registry?)` and `dispatchEmail(inv, message, registry?)` take an `Invocation` (config, platform, database opener, recorded `waitUntil`). `TaskContext` (and so `EmailContext`) has a required `platform`.
- `databaseMiddleware` is a factory: `api/index.ts` mounts `databaseMiddleware(c => host.database(c.env, c.get('config')))`. It also sets `openDatabase` and `deferred` on the request; `deferOrAwait` records on `deferred`. `streamDatabase(c)` opens through `openDatabase`; `ownConnectionSpanStore(open)` takes the opener.
- `processJobsBatch`'s `createDb` is required; `queueHandler` passes `() => host.database(env, config)`.
- `prunePendingUploads(db, platform)` deletes through `platform.bucket(binding)`.
- `InboundEmail` (`src/platform/types.ts`) is the neutral message kit-core dispatches. The plugin API's `EmailHandler` still hands a plugin Cloudflare's `ForwardableEmailMessage`; nothing a plugin imports changed. `@testkit/integration`'s `dispatchScheduled(cron, env, ctx)` keeps its signature.
- Rationale and gaps: `docs/CONCEPTS.md` §4 and §5.

## How to apply

- Take the kit's new files: `apps/web/src/platform/deferred.ts`, `apps/web/src/platform/cloudflare/{database,invocation,scheduled,email}.ts`, `apps/web/tests/helpers/entry-points.ts`, `apps/web/tests/config/deferred-work.test.ts`, `apps/web/tests/api/deferred-close.test.ts`.
- Take the kit's versions of `apps/web/src/platform/{host,types}.ts`, `apps/web/src/api/middleware/{database,tracing}.ts`, `apps/web/src/api/types.ts`, `apps/web/src/api/utils/routes/route-helpers.ts`, `apps/web/src/api/observability/span-store.ts`, `apps/web/src/api/queues/jobs.ts`, `apps/web/src/platform/cloudflare/queue.ts`, `apps/web/src/api/services/uploads/service.ts`, `apps/web/src/plugins/api/email.ts`, `apps/web/src/plugins/types.ts`, `apps/web/tests/kit/{integration,unit}.ts`.
- In `apps/web/src/host.ts`, add the `database` line and its import. In `apps/web/src/worker.ts`, drop the `email` and `scheduled` imports from `./api/…`, import `emailHandler` and `scheduledHandler` from `./platform/cloudflare/…`, and export `scheduled: scheduledHandler(host), email: emailHandler(host)`. In `apps/web/src/api/index.ts`, replace `app.use('*', databaseMiddleware)` with `app.use('*', databaseMiddleware(c => host.database(c.env, c.get('config'))))`.
- `apps/web/src/api/scheduled.ts` is the file copies edit most (their own tasks in `CORE_SCHEDULED_TASKS`, their own `run…` helpers). Keep the copy's file and port four changes into it by hand: the `TaskContext` gains `platform: Platform` (import `Platform` from `../platform/types` and `Invocation` from `../platform/host`); `prunePendingUploadsTask` passes `platform` instead of `env`; replace the whole `dispatchScheduled` function with the kit's (it takes `(inv, cron, registry)`, reads `env`/`config`/`platform` off `inv`, opens with `inv.openDatabase()`, hands tasks `platform` and `waitUntil: p => inv.waitUntil(p)`, and ends with `await inv.closeWhenSettled(handle.close)`); delete the `scheduled` function at the bottom and the now-unused `loadConfig`, `openDatabase` and `AppBindings` imports. The copy's tasks themselves do not change; one that read a binding off `ctx.env` may now take the member from `ctx.platform`.
- `apps/web/src/api/email.ts`, if the copy edited it: the same four moves — `dispatchEmail(inv, message, registry)`, `inv.openDatabase()`, `platform` and `inv.waitUntil` in the context, `await inv.closeWhenSettled(handle.close)` — plus `EmailHandler<M extends InboundEmail = InboundEmail>`, and delete `email`.
- A copy's own code that called `dispatchScheduled(cron, env, ctx)` or `dispatchEmail(message, env, ctx)` from `api/`, or `scheduled(...)` / `email(...)`, calls the test helpers of the same names in `tests/helpers/entry-points.ts` (tests), or `scheduledHandler(host)(controller, env, ctx)` / `emailHandler(host)(message, env, ctx)`.
- A test that mounts `databaseMiddleware` on a bare router mounts `testDatabaseMiddleware` from `tests/helpers/entry-points.ts`. A test calling `processJobsBatch` without `createDb` passes one. A test calling `prunePendingUploads(db, env)` passes `testPlatform(env)`. A test building a `TaskContext` or `EmailContext` by hand adds `platform: testPlatform(env)`.
- Copy-owned code that opened a database with `openDatabase({ ...config, HYPERDRIVE: env.HYPERDRIVE })` in a request opens it with `c.get('openDatabase')` (or `streamDatabase(c)`), and in a cron task uses `ctx.db`.
- Copy-owned code that called `c.executionCtx.waitUntil(p)` directly calls `deferOrAwait(c, () => p)` (or a route's `defer`) so the request's close waits for it.

## Conflicts to expect

- `apps/web/src/worker.ts` → the copy added exports or classes → keep them; only the `scheduled` and `email` lines and their imports change.
- `apps/web/src/api/scheduled.ts` → the copy's tasks and table differ → keep them; port only the four changes above.
- `apps/web/src/api/index.ts` → the copy reordered or added middleware → keep it; only the `databaseMiddleware` line changes.
- A copy's plugin email handler typed `(message: ForwardableEmailMessage, …)` → compiles unchanged.

## Verify

- `pnpm test config apps/web/tests/config/deferred-work.test.ts apps/web/tests/config/platform-storage.test.ts` and `pnpm test api apps/web/tests/api/deferred-close.test.ts apps/web/tests/api/scheduled.test.ts apps/web/tests/api/email-inbound.test.ts` pass.
- `grep -rn "HYPERDRIVE" apps/web/src --include='*.ts'` finds only `env.ts`, `config.ts`, `db/client.ts`, `platform/cloudflare/database.ts`, `api/workflows/agent-run-body.ts` and `plugins/api/workflow.ts` (and the copy's own Workflow code).
- Under `pnpm dev`, `curl "http://localhost:3001/cdn-cgi/local/scheduled?cron=0+4+*+*+*"` logs `scheduled run complete` with every task `ok`.
- `pnpm gate` passes.
