---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Kit code now enqueues through the platform's `jobs` member instead of the `JOBS_QUEUE` binding, and the Worker's `queue` entry is `queueHandler(kit)` in `packages/kit-platform-cloudflare/src/queue.ts`.

- `cloudflarePlatform(env, config).jobs` is the `JOBS_QUEUE` binding itself (`platform/cloudflare/jobs.ts`, `cloudflareJobs`), or `null` without it. Every caller keeps what it did with no queue: `enqueueJob` / `enqueueJobs` throw `JobsQueueNotConfiguredError`, and the best-effort enqueues (knowledge extraction, contextual prefixes, a re-embed after an AI config change) log and carry on.
- Routes pass `jobs: platformOf(c).jobs` to services instead of `c.env.JOBS_QUEUE` (`routes/{admin,tenant,invitations,chat,ai-config,ai-documents}.ts`, `services/ai/chat-turn.ts`, `services/uploads/targets.ts`). Services that took `jobs: JobsQueue` take `jobs: JobsQueue | null`.
- `apps/web/src/api/queue.ts` is gone. `queueHandler(kit)` routes `batch.queue` by prefix as before, wraps the `MessageBatch` as the neutral `JobBatch` (`jobBatchOf`), builds the batch's platform once and calls `processJobsBatch(batch, { env, config, logger, platform })`, which now takes a `JobBatch` and a REQUIRED `platform`.
- `JobContext.platform` is required. Kit job handlers enqueue through `ctx.platform.jobs` and nudge through `ctx.platform.realtime`; `ctx.env` stays for plugin handlers' own bindings.
- `emitEvent(db, jobs, input, logger?)` takes the queue in second place instead of an `env` holding `JOBS_QUEUE`.
- The plugin API is unchanged: `ctx.enqueue` / `ctx.enqueueMany` / `ctx.emit` keep their signatures and throw the same error without a queue. `@testkit/unit` adds `RecordingJobsQueue`, a neutral fake queue; `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts` adds `testPlatform(env)`.

## How to apply

- Take the kit's `apps/web/src/platform/cloudflare/{jobs,queue,platform}.ts`, `packages/kit-core/src/jobs/internal/consumer.ts`, the handlers in `apps/web/src/api/queues/handlers/`, `packages/kit-core/src/events/internal/emit.ts`, `apps/web/src/plugins/api/{jobs-queue,jobs,emit,http,knowledge}.ts`, and delete `apps/web/src/api/queue.ts`.
- In `apps/web/src/worker.ts`, drop the `./api/queue` import, import `queueHandler` from `./platform/cloudflare/queue` and write `queue: queueHandler(kit)`.
- Wherever the copy's own route passes `c.env.JOBS_QUEUE` to a service or `enqueueJob`, pass `platformOf(c).jobs` (import `platformOf` from `api/middleware/platform`); in a job handler of its own, `ctx.platform.jobs`. A service of its own typed `jobs: JobsQueue` becomes `jobs: JobsQueue | null` (`enqueueJob` accepts `null` and throws the configuration error).
- A test that calls `processJobsBatch` or builds a `JobContext` / `EventContext` by hand adds `platform: testPlatform(env)` (from `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`); one that imported `queue` from `@/api/queue` calls `queueHandler(kit)(batch, env, ctx)` with `kit` from `@/kit`; one that called `emitEvent(db, env, …)` passes `testPlatform(env).jobs`.

## Conflicts to expect

- `apps/web/src/worker.ts` → the `queue` entry and its import changed → keep the copy's other exports and the `plugins/worker-exports` line.
- A route the copy edited among `admin`, `tenant`, `invitations`, `chat`, `ai-config`, `ai-documents` → the `jobs:` argument changed → keep the copy's edits and write `platformOf(c).jobs`.
- A test of the copy's own that builds a `JobContext` → fails to compile on the missing `platform` → add `platform: testPlatform(env)`.

## Verify

- `pnpm typecheck` passes and leaves `apps/web/worker-configuration.d.ts` unchanged.
- `pnpm test api packages/kit-platform-cloudflare/tests/api/queue-dispatch.test.ts packages/kit-core/tests/api/jobs-consumer.test.ts` and `pnpm test config packages/kit-platform-cloudflare/tests/config/platform-jobs.test.ts` pass.
- Under `pnpm dev`, inviting someone prints `queue: processing jobs batch` then the `[email:dev]` line and `jobs: done`.
- `pnpm gate` passes.
