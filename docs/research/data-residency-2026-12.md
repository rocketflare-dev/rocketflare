# Data residency: where an app on the kit runs and rests (December 2026)

> Kit-only research note (`kitOnly`; the rename removes it from copies). Written 2026-12-08 against
> kit 1.1.0, from [rocketflare-dev/rocketflare#389](https://github.com/rocketflare-dev/rocketflare/issues/389).
> External claims cite a Cloudflare page read on 2026-12-08; **[unverified]** marks what no page
> says and no measurement shows. Nothing here is decided: §6 lists what the maintainer has to.

## 1. Summary

The requirement: an app serving the UK and Ireland must be able to say that personal data is
processed and stored in the UK or the EU.

Today it can say that of the database and of nothing else. A queue job ran in Los Angeles with its
database in London (#389), and Cloudflare offers no setting that moves it.

**Cloudflare documents one executor that stays in a region: a Durable Object with a
jurisdiction.** Running background work inside one would answer residency and #389's latency with
a guarantee, where the fix #389 proposes (the Worker's own `fetch`, placed) rests on a latency
feature that promises neither. The probe (`scripts/placement-probe/`) measured both on 2026-12-08
(§7): the object stayed in the EU at about 25 ms from London in every run; the placed `fetch`
worked under a region hint and did nothing under `mode = "smart"`, which never decided.

## 2. What Cloudflare documents

| Primitive | Where it runs or rests | A region control |
|---|---|---|
| Worker `fetch` | nearest the user, or where placement puts it | Placement: latency only, `fetch` only, 1% of requests unplaced as a baseline [1]. Regional Services: TLS termination and execution in a region; Enterprise add-on; custom domains only; `EU` and `UK` are separate regions [2][3] |
| Queue consumer | not stated | none: "Regional Services does not apply to other Worker triggers, like Queues or Cron Triggers" [3] |
| Queue messages at rest | not stated | none stated [4] |
| Cron trigger | "on underutilized machines" [5] | none (Green Compute only) |
| Workflow step, and step state at rest | not stated | none stated [6] |
| Durable Object | where first reached | `jurisdiction("eu")`: "only controls where the Durable Object itself runs and persists data"; callable from anywhere; its id is logged outside [7] |
| Durable Object alarm | with its object | at-least-once, 6 retries from 2 s with exponential backoff, 15 minutes wall, CPU 30 s raisable to 5 min [8][9] |
| R2 | chosen from where the bucket was created | bucket `jurisdiction` (`eu`), at creation only, "guarantee"; a location hint is best effort [10] |
| KV | central stores, no restriction | namespace `jurisdiction` (`eu`), at creation only; cached copies may leave it [11] |
| Hyperdrive | pool "in one or more regions closest to your origin database"; cache location not stated [12] | none stated |
| Workers AI | "Cloudflare's global network" | none stated [13] |

No page names the UK as part of any `eu` jurisdiction, states a plan requirement for a
jurisdiction, or says whether an existing Durable Object namespace can adopt one. **[unverified]**:
that an `eu` object's outbound connections (to the database) leave from the EU, which follows from
where it runs but is not written.

## 3. What the kit does today

- **Jobs** (`packages/kit-platform-cloudflare/src/queue.ts`): the consumer runs wherever, reads
  tenant rows there, and the message rests wherever Queues keeps it. Most payloads carry ids
  (`packages/kit-contracts/src/registry/jobs.ts`), but `email.send` carries the address and the
  rendered body, `activity.record` carries metadata, and a plugin's job carries what it likes.
- **Cron tasks** (`scheduled.ts`): the task body runs in the scheduled handler.
- **Agent runs**: one Workflow instance per run, the agent body inside `step.do('execute')`
  (`packages/kit-agents/src/runtime/internal/agent-run-body.ts`). The instance's params are ids,
  but the step reads tenant data and calls a model wherever it runs, and whatever a step returns
  is kept in Workflow state, whose location is not documented.
- **Storage**: `FILES`, `RATE_LIMIT_KV` and `NotificationsHub` set no jurisdiction; provisioning
  creates the bucket and the namespace without one.
- **Requests**: placed by Smart Placement; on `workers.dev` or without Enterprise, nothing more.
- **Models**: Workers AI as the floor, else the tenant's or platform's provider; no region is
  chosen by the kit.

## 4. Options for background work

**A. A runner Durable Object in a jurisdiction; the queue stays as transport.** The queue
consumer does nothing but hand each message to an `eu` object (one per tenant, the shape
`NotificationsHub` has) and ack or retry on its answer. The handler, its database client and its
model calls run inside the object.

- Keeps: `max_retries`, the dead-letter queue, `onJobDropped`, batching, the 250 concurrent
  consumers, every job handler's code.
- Costs: one more hop per job; a per-tenant object runs one job at a time unless it is sharded;
  the consumer must stay connected while the object works (15 minutes, the consumer's own limit).
- Leaves: the message itself, at rest in Queues and in the consumer's memory. So payloads become
  ids only (C).
- Also the latency fix of #389, if the object reaches London quickly from the EU (the probe's
  `viaEuObject.minMs`).

**B. No queue: an outbox table and alarms.** A route writes the job row in its own transaction;
an `eu` object's alarm claims and runs rows. Nothing leaves Postgres and the object.

- Gains: no message at rest outside the database; enqueue becomes transactional with the write
  that caused it.
- Costs: the kit owns retries, backoff, the dead-letter state and concurrency that Queues gives
  today (an alarm retries 6 times, then stops); a new table and its sweep; the largest change.

**C. Ids only on the wire** (needed with A, moot with B). `email.send` and `activity.record`
keep their content in a row and send its id; `plugin check` or the contract refuses a job schema
that is not ids. A new type per changed payload (`email.send.v2`), as the versioning rule says.

**D. Cron and Workflows through the same object.** The scheduled handler already "only
dispatches": it would dispatch to the object. A Workflow step would call the object and return ids
only, so no tenant data enters Workflow state; or agent runs move onto alarms altogether, which
reopens the November review's verdict (`durable-agents-review-2026-11.md`) and is not proposed
here.

**E. Leave Cloudflare for background work.** `docs/DEPLOY.md` "Running somewhere other than
Cloudflare" exists; a region-pinned runner elsewhere is a bigger step than any of the above.

Recommendation (the author's, not agreed): **A with C**, then D for cron, with the Workflow
question asked of Cloudflare before any change to agent runs. It changes one seam
(`queueHandler`), keeps what Queues gives, and its guarantee is the documented one.

## 5. The rest of a residency statement

Cheap and independent of §4, each its own change:

- `FILES`: `jurisdiction = "eu"` in both tomls and in provisioning for new apps, and
  `presignR2Put` (`packages/kit-platform-cloudflare/src/storage.ts`) signing for the
  jurisdiction's endpoint (`<account>.eu.r2.cloudflarestorage.com` [10]), or direct uploads fail.
  An existing bucket cannot change: a deployed app copies its objects to a new bucket.
- `RATE_LIMIT_KV`: the same at creation; it holds rate-limit keys.
- `NotificationsHub`: reach it through `namespace.jurisdiction("eu")` (`realtime.ts`); whether
  it stores anything worth moving, and whether old objects need a migration, are **[unverified]**.
- Requests: Regional Services, for an app whose contract needs it and whose plan has it. Without
  it, TLS ends at the nearest data centre to the user, which for a UK or Irish user is in practice
  local and by contract nothing.
- Models: a statement per provider. Workers AI has no region control, so an app that must promise
  one cannot use the zero-key floor for tenant content.
- Email and tracing: Resend receives every address and body; a configured tracing backend
  (Langfuse's cloud by default, or an OTLP endpoint) receives user ids, and content when capture is
  on. Each has its own region choice, made outside the kit.
- Logs: Workers Logs and the Customer Metadata Boundary were not read.
- A setting that says all this at once (a `DATA_JURISDICTION` var both tomls and provisioning
  read) is the likely shape, and a design question.

## 6. Open questions

Answered by the probe (§7): an `eu` object ran in the EU for every caller and for its alarm, about
25 ms from `aws-eu-west-2`; a self-binding `fetch` is placed under a region hint. Still open: is
it placed once Smart Placement has decided, and when does Smart Placement decide at all?

For Cloudflare (support or the account team):

- Where do Queues messages rest, and where do Workflow steps run and their state rest?
- Does `eu` include the UK anywhere, and is a `uk` jurisdiction planned? With a database in London
  and objects in the EU, data moves between the two, which the requirement allows.
- Is any plan required for jurisdictions on Durable Objects, R2 and KV?
- Can an existing Durable Object namespace adopt a jurisdiction?

For the maintainer:

- Is a guarantee needed (A or B), or is "in practice" enough for now (placement plus the documents)?
- Is residency a kit default, or a setting an app turns on?
- Do deployed apps migrate their buckets, and when?

## 7. Probe results (2026-12-08)

`scripts/placement-probe/` on one account, target `https://api.eu-west-2.aws.neon.tech/sql`, the
fastest of five round trips. Few samples: two to five per row.

Under `[placement] region = "aws:eu-west-2"`:

| Caller | Where it ran | Its own | Via self-binding `fetch` | Via `eu` object |
|---|---|---|---|---|
| External request | LHR (entered at MAN) | 12–19 ms | n/a | n/a |
| Queue consumer | SJC, twice | 141–159 ms | LHR, 6–15 ms | MXP, 23–24 ms |
| Cron trigger | IAD, NRT | 84, 240 ms | LHR, 6–17 ms | MXP, 24–25 ms |
| Workflow step | LHR, CDG | 5, 30 ms | LHR, 13–19 ms | MXP, 24 ms |
| Object alarm | MXP, twice | 28–33 ms | n/a | n/a |

Under `[placement] mode = "smart"`, two runs about 50 minutes apart:

| Caller | Where it ran | Its own | Via self-binding `fetch` | Via `eu` object |
|---|---|---|---|---|
| Queue consumer | DFW, SJC | 115, 164 ms | DFW 115 ms, SJC 147 ms | MXP, 25 ms |
| Cron trigger | IAD, ICN, NRT | 87, 458, 232 ms | IAD 85, ICN 247, NRT 229 ms | MXP, 25–26 ms |
| Cron trigger | LHR, twice | 5–6 ms | LHR, 4 ms | MXP, 25–27 ms |
| Workflow step | LHR | 5 ms | LHR, 6 ms | MXP, 25 ms |
| Object alarm | MXP | 26 ms | n/a | n/a |

- Smart Placement made no decision: about 30 external requests each from Manchester, San Jose,
  Tokyo, Sydney and São Paulo, and every answer was still `cf-placement: local-<nearest>` 50
  minutes after the deploy. A low-traffic app may be in the same state, its requests unplaced.
- Without a decision a self-binding `fetch` runs where its caller is.
- A region hint applied from the first request, and placed the self-binding for every caller.
- The `eu` object ran in Milan at 23–27 ms in every run, under both settings.

What follows for §4: option A's guarantee held and costs about 20 ms a round trip over a placed
`fetch`. #389's own fix works only with a region hint in place of `mode = "smart"`, which is a
change to both tomls and to provisioning (the hint has to name the database's region).

## Sources

1. https://developers.cloudflare.com/workers/configuration/placement/
2. https://developers.cloudflare.com/data-localization/regional-services/ and `/region-support/`
3. https://developers.cloudflare.com/data-localization/how-to/workers/
4. https://developers.cloudflare.com/queues/reference/how-queues-works/
5. https://developers.cloudflare.com/workers/configuration/cron-triggers/
6. https://developers.cloudflare.com/workflows/reference/limits/
7. https://developers.cloudflare.com/durable-objects/reference/data-location/
8. https://developers.cloudflare.com/durable-objects/api/alarms/
9. https://developers.cloudflare.com/durable-objects/platform/limits/
10. https://developers.cloudflare.com/r2/reference/data-location/
11. https://developers.cloudflare.com/kv/reference/data-location/
12. https://developers.cloudflare.com/hyperdrive/concepts/how-hyperdrive-works/
13. https://developers.cloudflare.com/workers-ai/
