# kit-core: jobs

The area guide for `jobs/`: the queue and cron. The package's own guide is `../../README.md`.
A path starting with `src/` is from kit-core's root; any other
path is relative to this folder unless another package is named.
How jobs, cron and the actor stamp fit the whole app: `docs/CONCEPTS.md` §5.

| File | What |
|---|---|
| `internal/producer.ts` | `enqueueJob`, `enqueueJobs`, `requireJobsQueue`, `JobsQueueNotConfiguredError`, `isJobsQueue`, `buildJobEnvelope` |
| `internal/consumer.ts` | `runJob`: one message's run as a verdict (the tenant and unit checks, the actor, dispatch, retries); `processJobsBatch`: a batch, each message through the relay or in-process |
| `internal/job-actor.ts` | who a job acts for: `LOST_ACCESS_POLICY`, `UNGATED_JOB_TYPES`; the producer's stamp (`platformActingAs`, and `platformReplacingStampAs` for a dispatcher handing a unit work of its own) |
| `internal/scheduled.ts` | `dispatchScheduled`: the cron dispatcher, and kit-core's own nightly tasks; `relayScheduled`: a tick through the relay or in-process |
| `internal/tenant-tasks.ts` | a unit's cron task run once per organisation, skipping each organisation where the unit is turned off; a task marked `allTenants: true` sees every organisation |
| `validated-jobs.ts` | `jobsWithContracts`, `platformWithContracts` |

A job's handler is not here: it sits in the area that owns the job, named after its type
(`src/email/email-send.ts`, `src/events/event-deliver.ts`, `src/org/tenant-purge.ts`), and its package's `unit.ts` registers it.

## Cron

Units register tasks per cron expression: kit-core's own (`unit.ts`), then every installed
plugin's and app domain's. A tick looks its tasks up by its cron, so adding a schedule is one entry
in `[triggers] crons` in both `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`, and
one task in a unit's `scheduledTasks`; a task under an expression no toml carries never runs. Every
task is try/caught and logged on its own: one failing task never blocks the others. The Worker's
`scheduled` entry (kit-platform-cloudflare's `scheduled.ts`) builds the invocation and calls
`relayScheduled` with the app's host: through the relay (below) when the platform has one, which
runs `dispatchScheduled` in the Worker's own `fetch`, else `dispatchScheduled` here; a relay that
fails fails the tick. Nothing reads a unit list at import, the table is derived from `host.units`
on every tick. Kit crons run hourly or slower; a relayed tick has a request's CPU limit.

## The queue


Producer `enqueueJob(queue, input)` / `enqueueJobs` (`internal/producer.ts`: validates the app's
composed `jobInputSchema` (`packages/shared/src/jobs.ts`, built by `buildJobSchemas(units)` over
`CORE_JOB_VARIANTS` and the units' variants), stamps `{ id, enqueuedAt }`), over the
platform's `JobsQueue` (`platform.jobs`: `platformOf(c).jobs` in a request, `ctx.platform.jobs` in a
job). Consumer `processJobsBatch(batch, { env, config, logger, platform, createDb })` (`internal/consumer.ts`), over the
neutral `JobBatch` (`packages/kit-core/src/platform/types.ts`), dispatching on `type` to the handler the job's unit
registers.

**The relay (#389).** One message's run is `runJob(envelope, attempts, deps)`: parse, the tenant,
unit and actor checks, the handler, a handle and a tracer of its own, answered as a `JobVerdict`
(`{ ack: true }` or `{ retry: true, delaySeconds }`) without touching the message. The batch runs
its messages at once, each through `platform.dispatch` (a `Dispatcher`) when the platform has one,
else `runJob` in-process, and applies each verdict; a relay that rejects is a retry with
`backoffSeconds(attempts)`. On Cloudflare the dispatcher is a `fetch` to the Worker's own
`/__internal/dispatch` over the `SELF` service binding, so the job runs where requests are placed,
near the database (kit-platform-cloudflare's `dispatch.ts`, `docs/DEPLOY.md` "Topology"); it is
`null` without the binding or `INTERNAL_DISPATCH_SECRET` (tests, plain Node, `testPlatform`). The
route itself calls `runJob`, never the relay, so a message is relayed once. The Worker's
entry is `queueHandler(kit)` (kit-platform-cloudflare's `queue.ts`): it routes `batch.queue` by
prefix (`isJobsQueue(name, cfg)`: `<APP_SLUG>-jobs`, because the name differs per environment), wraps the `MessageBatch`, and
builds the batch's platform once. Nothing here names a Cloudflare type
(`packages/kit-platform-cloudflare/tests/config/platform-jobs.test.ts`). `validated-jobs.ts` (`jobsWithContracts`,
`platformWithContracts`) is what makes every `platform.jobs` a caller holds validate against the
app's contracts on send: the app applies it where it builds its platform (`kit.platform`), and so
does the test kit. Work over ~30 s or with multiple steps is a Workflow, not a
job.

## Adding a job type

- A kit job: a variant in `CORE_JOB_VARIANTS` (`packages/kit-contracts/src/registry/jobs.ts`;
  `jobInputSchema`, `jobEnvelopeSchema`, `JobType`, `JOB_TYPES` are all DERIVED from it), a handler
  module in the area that owns the job, named after its type (`email.send` →
  `src/email/email-send.ts`), and its entry in its package's unit (`unit.ts` at the package root:
  kit-core's, kit-ai's). **There is no `runHandler` switch**: each unit's mapped
  type is checked against its own types, and `packages/kit-core/tests/config/units-dispatch.test.ts` checks every
  `JOB_TYPES` entry has exactly one handler across `kit.units`. A plugin's variants are
  `SharedPlugin.jobs`, its handlers `ServerPlugin.jobHandlers`, checked against the types IT
  declared
- The `type` string is the version seam: a breaking payload change is a new type
  (`email.send.v2`), never an edited schema
- **Messages carry ids, not content** (enforced). A queue message is held by the platform outside
  the database's region (`docs/DEPLOY.md` § Data residency), so a payload holds ids, numbers,
  booleans, enums, times and identifiers of at most 200 characters. The gate
  (`packages/kit-testkit/checks/config/job-payloads.test.ts`) and `pnpm plugin check` walk every unit's payload
  schemas (`@rocketflare/kit-tools/dev/job-payloads`) and refuse a string with no `max` or a longer
  one, `.email()` / `.url()`, `z.unknown()`, `z.any()`, `z.record()`, and a field named `html`,
  `body`, `content`, `text`, `subject`, `email`, `message` or `prompt` (`plugin check` warns
  about a plugin's job in this release, and fails it from a later minor). An exception is an
  allowlist line, `<type>.<field>` with its reason (the kit's only shrinks). Content that must
  travel goes in a row first and the job carries its id: the email outbox below is the model
- An app's own job is its domain's unit's `jobs` and `jobHandlers`, the same as a plugin's.
- Copy kit-ai's `knowledge/documents/document-index.ts` (the shortest kit handler) or
  `packages/plugin-example-feature/src/jobs/ping.ts` (shortest overall; `POST /api/example-feature/ping` is
  the smoke job)

## Handler contract

- `(job: JobOf<'x'>, ctx: { env, config, logger, db, platform, units, contracts, tracer? })`. Follow-on work is
  `enqueueJob(ctx.platform.jobs, …)` and a nudge goes to `ctx.platform.realtime` — never
  `ctx.env.JOBS_QUEUE`; `env` is there for a plugin's handlers, which read their own bindings from
  it. A test hands `platform: testPlatform(env)` (`packages/kit-testkit/src/fixtures/platform.ts`). `platform.jobs` checks
  each envelope against the app's contracts on send, and the consumer parses it with
  `ctx.contracts.jobs.jobEnvelopeSchema`, the contracts `kit` holds. Each message gets its own DB
  client, closed in `finally` after the consumer awaits `tracer.flush()` (a close that fails is
  logged; the job, which ran, is still acked). An AI handler brackets its
  work in `withAgentTrace(..., { kind: 'job', spanName: 'invoke_workflow <type>' })`
- **Never `waitUntil` in a consumer — await everything.** A handler that throws is retried, one that
  returns is acked; handlers must be idempotent (delivery is at least once)
- Poison: an envelope failing `jobEnvelopeSchema` is logged and **`ack()`ed** (retrying cannot make
  it valid). Handler error → `retry({ delaySeconds: backoffSeconds(attempts) })`, 30 s doubling to a
  15 min cap; the toml's `max_retries = 3` ends it. Unknown queue → `ackAll()`
- **A job naming a tenant runs only while it is `active`**: before dispatch the consumer reads
  `tenants.status` for a payload `tenantId` (a UUID) and acks the message unrun otherwise —
  suspended or deleted, kit and plugin jobs alike; `RUN_FOR_ANY_TENANT` (`tenant.purge`) is the
  exception list. kit-core's `onJobDropped` settles a dropped `email.send`'s outbox row `dropped` with its
  content cleared; kit-ai's leaves a dropped `document.index` /
  `document.convert`'s `pending` row `failed` for Retry. A test consuming such a job creates the
  tenant first (`docs/CONCEPTS.md` §1)
- **The actor stamp** (`internal/job-actor.ts`, `docs/CONCEPTS.md` §5). An envelope may carry
  `actor`: `{ kind: 'person', userId, via, tenantId }` or `{ kind: 'system', unit }`. Never write
  one: `platform.jobs` stamps it (a request's person; a job's, cron task's, email's, event
  delivery's or run's own actor; an event subscriber's or an after-commit unit hook's, its unit),
  it REPLACES whatever the body held, and `buildJobEnvelope` drops one from an input. Wrapping a
  stamping platform again sends the inner, older stamp; only `platformReplacingStampAs` stamps over
  it. After the tenant and unit checks the consumer resolves it
  (`resolveJobActor`): none → the system actor of the unit that handles the type (a job always has
  a `ctx.actor`); system → `systemActor(unit)`;
  person → re-derived in the job's payload tenant (`currentEnqueuer`). `UNGATED_JOB_TYPES`
  (`tenant.purge`, `event.deliver`) run as their unit on the person's behalf. A
  person who lost access: `LOST_ACCESS_POLICY` — `'refuse'` acks, runs `onJobDropped` and writes
  a `job.refused` activity row; `'run-as-system'` runs it as its unit. `ctx.platform.jobs` stamps
  the job's follow-ons with its unit's system actor. A test sets the policy per batch with
  `processJobsBatch(…, { lostAccess })`
- A permanent failure is acked, a transient one thrown: `document.convert` acks
  `ConversionFailedError` (row `failed`) but THROWS on a missing `FILES` binding (the bytes exist
  and are unreachable); `tenant.purge` ACKS a missing `FILES` (no binding, no objects written).
  Both read the store as `ctx.platform.storage` (`null` = no `FILES`), never the binding

## The kit's jobs

- **The email outbox** (`src/email/internal/outbox.ts`, the `email_outbox` table). `email.send`'s
  payload is `{ emailId, tenantId? }`. The caller writes the row (recipient, subject, html, text,
  link, reason, the organisation or null) in the transaction of the change that caused it where
  there is one (`writeOutboxEmail`, then `enqueueOutboxEmail` after the commit), or both at once
  (`queueEmail`; a domain or a plugin: `queueEmail(ctx, …)` from `@rocketflare/kit-sdk/email`, or
  its `writeEmail` in the transaction and `enqueueEmail` after the commit).
  The handler reads the row under the payload's tenant, sends, and settles it `sent` (or `logged`
  with no sender) with `sentAt` and the provider's id, clearing every content column, the
  address included; a row already settled is not sent again. What stays: the reason, the
  organisation, the status and the times. kit-core's nightly sweep (`0 4 * * *`) settles a row
  still `pending` after 7 days `expired`, clearing it, and deletes every row after 30
- `activity.record` is gone: an activity row is inserted where it happens
  (`recordActivityAs`, `@rocketflare/kit-sdk/events`)

- Queued: `email.send` (invitation create/bulk/resend, access-request decided — never the magic
  link, which stays inline), `document.index`, `document.convert`,
  `document.reembed`, `chat.compact`, `tenant.purge`, `event.deliver`, `knowledge.extract`
- A message that throws on every one of `max_retries` goes to the dead-letter queue
  (`dead_letter_queue` in both tomls: `<app>-jobs-dlq`, `-dlq-staging`). Nothing consumes it — a
  consumer there would match `isJobsQueue` and reprocess it — so a handler must leave its rows in
  a state a person can recover from (`failed` + Retry, a re-requestable job), never half-written
- `event.deliver` (`src/events/event-deliver.ts`) is ONE subscriber of one `plugin_events` row: `{ tenantId, eventId,
  subscriber }`, never the payload. It re-reads the row under the tenant, re-validates, and calls
  that subscriber only; a missing row (pruned, other tenant) or subscriber is acked, a 4xx
  `ApiError` is acked, anything else throws and retries. Queued by `emitEvent`, never by hand
- `tenant.purge` (`src/org/tenant-purge.ts`) is the out-of-database half of deleting a tenant: the payload (id + slug) is all
  it will ever have — the row is gone. It runs every plugin's `onTenantDeleted` first (each
  try/caught) then `purgeTenantObjects` (pages `tenants/<id>/` with `listPage` + `deleteMany`). An
  R2 error throws and is retried; everything in it is idempotent
- `chat.compact` (kit-ai's `chat/`) folds messages outside the `CHAT_HISTORY_MAX_CHARS` window into
  `conversations.summary`; the window is the same pure `selectHistoryWindow` the route uses, and the
  write is a compare-and-set on `summarised_through_id` so two deliveries cannot lose an update
- `document.index` re-indexes a `documents` row from its stored `content` (`indexDocument`);
  `ingestText` enqueues it over 50 chunks. `document.convert` is R2 → `ctx.platform.converter` → the same
  `indexDocument` (kit-ai's `knowledge/documents/`, its README)
- `knowledge.extract` (`{ tenantId, documentId, contentHash? }`) reads typed facts from one
  indexed document (`extractDocumentFacts`, kit-ai's `knowledge/facts/`; a run that wrote
  or removed facts nudges `entity.changed { entity: 'knowledge' }` through `collectingRealtime(ctx.platform?.realtime ?? null)` (the batch's platform, from the host `apps/web/src/worker.ts` hands `queue`),
  flushed before the handler returns). Only
  `afterTextIndexed` (kit-ai's `knowledge/documents/ingest.ts`) enqueues it — after an inline index, a
  `document.index` or a `document.convert` that changed the text — and only with the
  `knowledge-facts` flag on and an entity type registered; a producer whose text is unchanged sets
  `document.index`'s `skipExtraction`. The job re-checks every gate, skips (acks) a document whose
  hash moved on, and at the tenant's `KNOWLEDGE_TENANT_DAILY_COST_USD` cap re-enqueues ITSELF with a
  delay to the next UTC day (≤ 12 h a hop) instead of throwing. Re-extraction replaces the
  document's facts, so a redelivery is idempotent
- `document.contextualize` (`{ tenantId, documentId, contentHash? }`, `knowledge-context` flag)
  writes each passage's situating context and re-embeds it (`contextualizeDocument`,
  kit-ai's `knowledge/documents/internal/contextualize.ts`). Enqueued by `afterTextIndexed` beside `knowledge.extract`
  (flag on, text changed) and by `POST /api/ai/documents/contextualize` (the backfill). Gates ack
  (document gone, not indexed or changed since, flag off, no chat model, nothing left); the daily
  cap re-enqueues ITSELF for the next UTC day; a provider failure throws and the retry asks only
  the passages still without a context
- `document.reembed` (`{ tenantId, model }`) is a self-continuing chain: ONE bounded batch of the
  tenant's stale documents per message (`reembedBatch`, kit-ai's `knowledge/documents/reindex.ts`), then the same
  payload re-enqueued while any remain — the stale predicate is the cursor, so a retry resumes. A
  message for a model the tenant no longer resolves is acked (the newer chain owns the work); a
  transient provider error throws with the old chunks intact; a provider refusal of one document
  marks it `failed` and the batch moves on
