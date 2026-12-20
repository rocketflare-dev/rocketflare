# kit-core: jobs

The queue and cron. Known gaps: `docs/CONCEPTS.md` §5. A job's handler is not here: it sits
in the area that owns the job, named after its type (`src/email/email-send.ts`).

Work over about 30 seconds, or with several steps, is a Workflow, not a job.

## Adding a job type

1. The variant: `CORE_JOB_VARIANTS` in `packages/kit-contracts/src/registry/jobs.ts`; a domain's or a
   plugin's in its unit's `jobs`
2. The handler, in the owning area, and its entry in that package's `unit.ts` (`jobHandlers` in a domain
   or a plugin)
3. Copy `packages/plugin-example-feature/src/jobs/ping.ts`, or kit-ai's
   `knowledge/documents/document-index.ts`

- **Messages carry ids, never content**: the platform stores them outside the database's region. Content
  goes in a row first, and the job carries its id. `packages/kit-testkit/checks/config/job-payloads.test.ts`
  refuses free text
- **A breaking payload change is a new type** (`email.send.v2`), never an edited schema: messages already
  queued hold the old shape

## Handler contract

- **Delivery is at least once: a handler is idempotent.** Returning acknowledges the message, throwing
  retries it
- Await everything; never `waitUntil`. Batch writes into one statement: the job may run far from the
  database
- Throw on what may succeed later; acknowledge what cannot, and leave the row in a state a person can
  recover from (`failed`, with Retry), never half-written
- Use `ctx.platform` (`jobs`, `realtime`, `storage`), never `ctx.env`'s kit bindings. Flush collected
  nudges before returning
- **A job naming a tenant runs only while the tenant is active**; otherwise it is acknowledged unrun.
  `RUN_FOR_ANY_TENANT` is the exception list. A row a dropped job leaves behind is settled in
  `onJobDropped`
- **Never write `actor` on an envelope.** The producer stamps who asked, and the consumer derives that
  person's access again when the job runs. A job whose person lost it is refused: acknowledged unrun, then
  `onJobDropped`, then a `job.refused` activity row (only a log line when it names no tenant).
  `UNGATED_JOB_TYPES` (`internal/job-actor.ts`) lists the types that run anyway, as the unit, because the
  work outlives the person. A job with no stamp runs as the system actor of the unit that handles it
- Wrapping a platform that already stamps keeps the inner stamp. Only a dispatcher handing a unit work of
  its own replaces it (`platformReplacingStampAs`)
- A job at a daily cost cap enqueues itself for the next day instead of throwing
- Nothing consumes the dead-letter queue. Never bind a consumer to it

## Email

Write the outbox row in the transaction of the change that caused it (`writeOutboxEmail`), and enqueue
after the commit; a unit does the same with `writeEmail` and `enqueueEmail`. Elsewhere use `queueEmail`. The magic link is sent inline: a person is waiting.

## Cron

A task goes in a unit's `scheduledTasks`, under an expression that is in both
`apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`. Under any other it never runs and nothing
reports it. Hourly at most. One failing task never blocks the others, so a task never relies on another's
result.
