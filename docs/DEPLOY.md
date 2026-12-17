# DEPLOY — Cloudflare topology reference

What runs where, what the two wrangler files may and may not differ in, how resources are created,
how a release moves, and how it comes back. Procedure lives in `SETUP.md` Part 3; this is the
reference it points at.

**Workspace shape.** Everything Cloudflare lives in `apps/web`: `wrangler.toml`,
`wrangler.staging.toml`, `worker-configuration.d.ts`, `packages/kit-tools/bin/cf-provision.sh`, the parity test.
`wrangler` is a devDependency of that package, so every wrangler command runs **in `apps/web`** —
either `pnpm --filter @rocketflare/web exec wrangler …` from the root (shorthand `pnpm web exec wrangler …`)
or the root scripts that delegate there (`pnpm run deploy`, `pnpm run deploy:staging` — `run`, because a bare `pnpm deploy` is pnpm's own
command and deploys nothing — `pnpm provision`,
`pnpm types`). `pnpm exec wrangler` at the workspace root does not resolve. Only `apps/web` is
deployed. **The CLI (`apps/cli`) is not deployed**: CI builds it (`pnpm build` → `apps/cli/dist/`) as
a compile check, and it is distributed through the repo (`pnpm cli …`, or `pnpm --filter @rocketflare/cli
build` and run `dist/cli.js`) or an internal registry — publishing the CLI is an app decision; the
package is private by default (`"private": true`, like `packages/shared`, which must stay private).

## Running somewhere other than Cloudflare

Rocketflare is designed for Cloudflare, and there is no supported way to run it anywhere else.
Realtime, queues, workflows, files, rate limits, cron and the default AI are Cloudflare services
the code calls directly.

If you need to run it elsewhere (your own servers, another cloud, an IT policy that rules out
Cloudflare), use **[Rocketpod](https://github.com/rocketflare-dev/rocketpod)**, in the same GitHub
organisation. It's the container fork: Node, Postgres for everything, S3, Docker Compose and Helm.
It often lags behind Rocketflare in features, so check its changelog for what you need before
choosing it.

## Topology

```
                    GitHub Actions (deploy.yml)
     tag X.Y.Z ──────────────┐            ┌────────────── Release published
                             ▼            ▼
              ┌──────────────────┐  ┌──────────────────┐
              │ <app>-staging    │  │ <app>            │   one Worker per env:
              │ wrangler.staging │  │ wrangler.toml    │   fetch + queue + scheduled
              │ .toml            │  │                  │   + NotificationsHub DO
              └───────┬──────────┘  └────────┬─────────┘   + AgentRunWorkflow
   bindings:  RATE_LIMIT_KV  [JOBS_QUEUE  FILES  AGENT_RUN_WORKFLOW  AI]  ASSETS  SELF  (+ HYPERDRIVE under postgres)
   crons:     0 4 * * * (prune) · 16 * (sweep runs) + plugins'    routes: /api /auth /ws + plugins'
                      │                      │
   neon:      DATABASE_URL secret        DATABASE_URL secret              (pooled Neon host, HTTPS + WS)
   postgres:  Hyperdrive <app>-staging   Hyperdrive <app>-production      (direct host, any Postgres)
                      │                      │
              Neon branch `staging`      Neon branch `production` (main)  one project, role per branch
```

The database path is per deployment (`DATABASE_DRIVER`, D35 — § Database driver below). Workers Paid
plan is required (Workflows, `[limits]`, and Hyperdrive under `postgres`) — Hyperdrive's plan
availability has changed over time; under `postgres` the create step (`cf-provision.sh`) reports if
the plan refuses it, with the upgrade URL. The account also holds your domain as a zone (registered there, or its nameservers
moved): the custom-domain `routes` and the Resend DNS records are created in it and `pnpm provision
preflight` proves it exists — without one, both hosts are `workers.dev` and email is skipped.
Placement runs the Worker near the database rather than near the user, which is what makes
sequential queries cheap. A fresh copy's tomls say `[placement] mode = "smart"`, and the `neon`
phase of `pnpm provision` replaces it in both with `region = "aws:<region>"`, the Neon project's
region (`aws-eu-west-2` → `aws:eu-west-2`), for a project on AWS. A hint places the first request; Smart
Placement needs steady traffic from several locations and may never decide: a probe Worker sent
about 150 requests from five continents and was still unplaced 50 minutes later. With a database
that is not Neon's, or a Neon project on Azure (the phase warns and writes nothing: Neon's Azure
ids are not Azure's region names), write the hint by hand in both tomls
(`aws`, `gcp` or `azure`; `mode` and `region` exclude each other). Check a deployment by the
`cf-placement` response header: `remote-<colo>` is placed, `local-<colo>` is not (or is already
nearest). An unplaced request pays the user's distance to the database on every query. A hint is
a latency setting: Cloudflare "may run instances across a more distributed area", so it promises
no residency (§ Data residency).
**Placement also covers a request only.** Cloudflare places the `fetch` handler and nothing else: a queue job, a cron task and
an inbound email run wherever Cloudflare starts them, and a Workflow step is not named as placed
either. Each database statement they make can cross a continent. Measured once on a staging app
(Neon in `aws-eu-west-2`): a request ran in MAN, near the database with or without placement, and
paid 14 ms a query; the job it enqueued ran in
LAX and paid 149 ms for the same query, 877 ms for a one-statement transaction against 159 ms.
Budget a job's database time from those numbers, never from a request's, and write a job's rows in
one statement, not one per row. Nothing local shows it: tests and `pnpm dev` run beside the
database. A placement hint (`region`, `host`) has the same limit. It is also where the job's data is
processed: § Data residency.

**So the kit relays background work to the placed `fetch` (#389).** The queue consumer and the
`scheduled` handler do not run a job or a cron tick themselves: each message, and each tick, is a
`POST /__internal/dispatch` to the Worker's own default entrypoint over the `SELF` service binding
(`[[services]]` in both tomls, `service` = the toml's own `name`), and the consumer applies the
verdict it answers (`ack`, or `retry` with the usual backoff; a relay that fails is a retry). It is
a `fetch`, never RPC or a named entrypoint, because placement ignores both. The route is answered
in front of the Hono app (kit-platform-cloudflare's `dispatch.ts`, wrapped around `fetch` in
`src/worker.ts`): no middleware, CORS or auth sees it, and it admits a request only with the
`INTERNAL_DISPATCH_SECRET` Worker secret in its `x-internal-dispatch` header (compared in constant
time) on the relay's own host, `dispatch.internal`. A request from the internet always names a
hostname routed to the Worker, and `.internal` is reserved, so none can carry it. `request.cf`
proves nothing: a queue consumer's self-call carries it. Anything else gets exactly the
answer an unknown path gets. The path must be in `[assets] run_worker_first` (`"/__internal"`,
`"/__internal/*"`, both tomls): a service-binding request goes through the asset router like any
other, and the router answers a POST to a path it owns with 405, so without them every relayed job
and tick fails. `pnpm provision secrets <env>` generates and puts the secret; without
it, or without the binding, the work runs in the consumer as before. Workflow steps are not
relayed (the probe saw them near the database).

This rests on observed placement behaviour, not a documented guarantee: the #389 probe, with
`region = "aws:eu-west-2"`, saw a queue consumer in San Jose and cron triggers in Washington and
Tokyo reach the database 4–17 ms away through the relay, where their own round trips were 84–240
ms. Under `mode = "smart"` before Smart Placement has decided, the relayed `fetch` runs where its
caller does, and the relay gains nothing (it costs one service-binding call per message, which
bills no request fee); whether it is placed once Smart Placement has decided was not measured.
Write the region hint. A relayed tick is a request: it runs under `[limits] cpu_ms` (30 s by
default, at most 5 minutes), where a cron trigger of an hour or longer would get 15 minutes, so a
heavy task fans its work out through `JOBS_QUEUE` (§ Crons).

## Data residency

**The kit keeps the database in one region, and its Cloudflare storage in the jurisdiction
`DATA_JURISDICTION` names, and promises nothing else.** `DATA_JURISDICTION` (`[vars]`, identical in
both tomls; `eu`, `us`, `fedramp` or blank) is written by `pnpm provision neon` from the Neon
region: an EU or UK region (`aws-eu-*`, `azure-gwc`) gives `eu`, any other none. It is written
only while neither environment has storage yet, or when both tomls already say it: a bucket or a
namespace never changes jurisdiction, so an app provisioned before it moves its storage by hand
(§ Moving an existing app into a jurisdiction). Placement is a
latency feature, not a residency control: Cloudflare documents it only as reducing latency, keeps
1% of requests unplaced as a baseline, and places `fetch` alone. Where each part runs and rests,
from Cloudflare's documents as read on 2026-12-08:

| Part | Where | A control exists? |
|---|---|---|
| Postgres | the Neon project's region (or your Postgres under `postgres`) | yes: you choose it |
| A request (`fetch`) | TLS ends at the data centre nearest the user; the Worker runs there or where placement puts it | Regional Services (Enterprise add-on) keeps TLS termination and execution in a region, on a custom domain only, never `workers.dev`. `EU` and `UK` are separate regions |
| A queue job, a cron task | the trigger starts anywhere (a cron runs "on underutilized machines"; one job measured in LAX with the database in London) and hands the message or tick to the Worker's own `fetch` (§ Topology), which runs it, and reads its rows, where requests are placed: near the database under a region hint, as observed, not guaranteed. The message still passes through the trigger's data centre | the relay rests on placement, which is not a residency control; Regional Services "does not apply to other Worker triggers, like Queues or Cron Triggers" |
| An inbound email | anywhere | none |
| A queued message, at rest (the dead-letter queue included) | not documented. Every job payload carries ids only (the gate and `pnpm plugin check` refuse free text): `email.send` carries the id of its `email_outbox` row, which holds the address and the body in Postgres until the send clears them | none documented |
| A Workflow step (agent runs), and what a step returns, at rest | not documented. A kit agent run's steps return ids, statuses and an error code; its input, transcript and error text are rows. An app's own Workflow holds whatever its steps return | none documented |
| `FILES` (R2), and a plugin's buckets | chosen by Cloudflare from where the bucket was created; inside `DATA_JURISDICTION` when set | a bucket `jurisdiction` (`eu`, `us`, `fedramp`), set at creation and never changed after. `DATA_JURISDICTION` drives it: provisioning creates the bucket there and writes `jurisdiction` on the binding in both tomls, and direct uploads sign for the jurisdiction's endpoint (`<account>.eu.r2.cloudflarestorage.com`). No `uk` jurisdiction is documented |
| `NotificationsHub` (Durable Object) | near whoever first reaches it; inside `DATA_JURISDICTION` when set | a namespace `jurisdiction`: the kit addresses every hub through `NOTIFICATIONS_HUB.jurisdiction(<DATA_JURISDICTION>)`. The hub holds nothing at rest, so setting it needs no migration. A plugin's own Durable Object is the plugin's to place |
| `RATE_LIMIT_KV`, and a plugin's namespaces | KV's central stores; inside `DATA_JURISDICTION` when set | a namespace `jurisdiction`, set at creation only (provisioning passes it); cached copies may still leave it |
| Workers AI, a tenant's model provider | the provider's choice | not through the kit |
| Outbound email (`EMAIL_SENDER`) | the sender's: Resend by default (`api.resend.com`), which receives every address and body | the sender's own, not through the kit |
| A tracing backend, when configured (§ Tracing): user and session ids, and prompts, completions and tool I/O under `OBSERVABILITY_CAPTURE_CONTENT` | the backend's (`LANGFUSE_BASE_URL`, default `cloud.langfuse.com`, or `OTEL_EXPORTER_OTLP_ENDPOINT`) | yes: you choose the backend, or configure none |
| Hyperdrive's read cache (under `postgres`) | not documented; the connection pool is near the database | none documented |
| Workers Logs (§ Observability: full URLs, query strings included) | not checked | not checked (Cloudflare's Customer Metadata Boundary was not read) |

So an app that must keep personal data in a region can say it is STORED there, and that it is
processed there in practice (the relay, through placement), but cannot promise where it is
processed: of its requests only with Regional Services, and of its background work not at all,
since the queue hands each message to a consumer wherever it starts and the relay is only as good
as placement. Whether
the EU, the UK or both satisfy a contract is the app's question: `aws-eu-west-2` (London) is in
the UK, not the EU, and Cloudflare's `eu` jurisdictions do not name the UK.

### Moving an existing app into a jurisdiction

For an app whose buckets and KV namespaces were created before `DATA_JURISDICTION` (provisioning
leaves its var alone and says so; `provision cloudflare` refuses a bucket that exists only outside
the jurisdiction). Per environment, staging first; `wr` is `pnpm --filter @rocketflare/web exec
wrangler`.

1. **Create the bucket in the jurisdiction**, under the name the toml binds:
   `wr r2 bucket create <app>-files[-staging] --jurisdiction eu` (and each plugin bucket).
   Cloudflare does not say whether a jurisdiction's bucket may share a name with a default one; if
   create refuses the name, copy into a temporary bucket first, delete the original, then create
   it in the jurisdiction and copy back.
2. **Copy the objects.** With rclone over R2's S3 API: two remotes on the same R2 API token, the
   source on `https://<account>.r2.cloudflarestorage.com` and the target on
   `https://<account>.eu.r2.cloudflarestorage.com`, then `rclone copy src:<bucket> dst:<bucket>`
   (`rclone check` after). Super Slurper (R2 → Data Migration) also copies R2 to R2, and its API
   takes a jurisdiction for the source and the target; Sippy copies on demand while both run.
   Uploads made during the copy land in the old bucket: copy again after the switch, or pause
   uploads.
3. **Recreate the KV namespace** (rate-limit counters and operation locks only, nothing to copy):
   `wr kv namespace create <APP>_RATE_LIMIT[_STAGING]_EU --jurisdiction eu`, and write its id into
   that environment's `[[kv_namespaces]] RATE_LIMIT_KV`.
4. **Switch both tomls**: `DATA_JURISDICTION = "eu"` in `[vars]` and `jurisdiction = "eu"` on every
   `[[r2_buckets]]` block (the parity test wants both files alike), then `pnpm types`.
5. **Deploy** (`pnpm run deploy:staging`, then production). The `NotificationsHub` ids move with
   the var: open sockets reconnect to the new objects, and the old ones are simply never reached
   again. Direct uploads sign for the jurisdiction's endpoint from this deploy on; run `pnpm
   provision cloudflare <env>` to put the CORS rule on the new bucket.
6. **Delete the old resources** once the app reads its files: `wr r2 bucket delete <name>` (the
   default one; empty it first), `wr kv namespace delete --namespace-id <old id>`, then `wr kv
   namespace rename --namespace-id <new id> --new-name <APP>_RATE_LIMIT[_STAGING]`, so the next
   `pnpm provision cloudflare` finds it by name.

**Locally** the jurisdiction changes nothing: `pnpm dev` emulates the buckets and the namespace
under `.wrangler/state`, a binding's `jurisdiction` included, and a presigned upload needs the R2
key pair, which local development does not set. Local workerd refuses Durable Object
jurisdictions ("not implemented in workerd"), so under `APP_ENV=development` the kit addresses the
hub without one; deployed, that error would stand rather than place the hub outside it.

## Database driver (D35)

`[vars] DATABASE_DRIVER` in each toml picks how the Worker reaches Postgres. **A toml with no
`DATABASE_DRIVER` means `postgres`** — every copy from before 0.15.0 — and the kit's own tomls say
`"neon"`, so a fresh copy deploys on Neon. Locally `apps/web/.dev.vars` overrides it (the bootstrap
writes `DATABASE_DRIVER=postgres`), so development never needs the deployed driver.

| | `neon` | `postgres` |
|---|---|---|
| Driver | Neon serverless: neon-http per query, a WebSocket `Pool` per transaction | postgres.js |
| Reaches | Neon only, over HTTPS / WebSocket | any Postgres, through Hyperdrive |
| Worker holds | the `DATABASE_URL` secret — the **pooled** Neon URI | the `[[hyperdrive]]` binding (direct host) |
| `[[hyperdrive]]` block | **absent** — wrangler refuses a deploy naming an id that does not exist | present in BOTH tomls |
| Read cache | none | Hyperdrive's (60 s default) |
| Hyperdrive configs used (25 per account) | none | one per environment |

**Choosing.** Neon, and especially many apps in one account (a fleet) or a sandbox with no TCP out →
`neon`. Any other Postgres (RDS, Supabase, Crunchy, self-hosted), or one app that wants Hyperdrive's
read cache → `postgres`. `pnpm provision` reads the toml and `--driver neon|postgres` switches:
`pnpm provision cloudflare <env> --driver <d>` rewrites BOTH tomls (the var, and the
`[[hyperdrive]]` block added or removed), because the parity test wants the block in both or neither.

**Three `DATABASE_URL`s, one name.** The Worker secret (`neon` only: the pooled URI, written by
`pnpm provision secrets|deploy <env>`), the GitHub Environment secret (the DIRECT host, for
`db:migrate:ci` — any driver) and `.dev.vars` (the local database). Same name, different stores;
none of them is ever the other.

**Switching a live deployment `postgres` → `neon`**, one environment at a time, staging first:

1. `NEON_API_KEY=… pnpm provision secrets <env> --driver neon` (or `wrangler secret put
   DATABASE_URL` with the pooled URI). A `postgres` Worker ignores the secret, so this is safe first.
2. `pnpm provision cloudflare <env> --driver neon` — `DATABASE_DRIVER = "neon"` and no
   `[[hyperdrive]]` block, in both tomls. Commit.
3. Run the whole suite under `neon` once — `GATE_SUITE_DRIVER=neon pnpm gate test` (every gate
   already runs the `driver` conformance project under both drivers; this runs the rest too) —
   then deploy staging, check `/api/ready`, compare p95 with the Hyperdrive baseline, then
   production.
4. **Keep the Hyperdrive configs for about a week**: `wrangler rollback` to a `postgres` version
   restores its `HYPERDRIVE` binding and needs the config to still exist. Deleting them is a
   separate cleanup, never part of the switch.

`neon` → `postgres` is `pnpm provision cloudflare <env> --driver postgres` (creates the Hyperdrive
config, writes the block and the var into both tomls), commit, deploy. The Worker's `DATABASE_URL`
secret can stay; `postgres` reads it only when there is no binding.

## Wrangler anatomy — two files, one shape (D6)

`[env.*]` does not inherit bindings, so the kit ships two standalone files rather than one with a
hidden gap. `packages/kit-testkit/checks/config/wrangler-parity.test.ts` enforces the table below; it runs in every
`pnpm test` and in `deploy.yml` with `REQUIRE_PROVISIONED=1`, which additionally forbids any
`<PLACEHOLDER>` value (CI on main stays green on an unprovisioned copy; a deploy cannot proceed with one).
An app that never provisions one environment (production only, no staging) names it under
`unprovisionedEnvironments` in `apps/web/src/kit-checks.ts`, with the reason: that toml keeps its
placeholder ids, and every other declaration is still demanded of it.

| Must **differ** | Production | Staging |
|---|---|---|
| `name` | `<app>` | `<app>-staging` |
| `routes[].pattern` (custom domain) | app host | staging host |
| `workers_dev` | unset | `true` acceptable as fallback host |
| `[vars] APP_ENV`, `APP_URL` | `production`, `https://<app host>` | `staging`, `https://<staging host>` |
| `hyperdrive[].id` (under `postgres`), `kv_namespaces[].id` | env's ids | env's ids |
| `queues.*.queue`, `workflows[].name`, `r2_buckets[].bucket_name`, `analytics_engine_datasets[].dataset` | `<app>-jobs`, `<app>-agent-run`, `<app>-files`, `<app>_analytics` | same + `-staging` / `_staging` |

| Must be **identical** | Why |
|---|---|
| `main`, `compatibility_date`, `compatibility_flags = ["nodejs_compat"]` | same runtime semantics |
| every `binding` name, every DO `class_name`, `[[migrations]]` | application code never branches on environment |
| `[limits]` (present in both or neither) | Workflows bound CPU per step by it — see below |
| `[triggers].crons` | the dispatcher table in `scheduled.ts` is one file |
| `[assets]` (incl. `run_worker_first`), `[placement]`, `[observability]` | same SPA, same placement, same logging. `run_worker_first` must list every prefix the Worker owns: the asset router runs BEFORE the Worker and `single-page-application` answers any NAVIGATION with `index.html` without invoking `fetch` — and an `<object>` embed or an `<a download>` click is a navigation, so a missing prefix silently serves the app shell for those (`wrangler-parity.test.ts` asserts it mirrors `API_PREFIXES`) |
| `[vars]` **keys** (values may differ) | `loadConfig` validates one schema. `DATABASE_DRIVER` is a value, so staging may switch driver before production |
| `[[hyperdrive]]` present in both or neither | it exists only under `postgres` (D35) |

`localConnectionString` (in the `[[hyperdrive]]` block, `postgres` only) is dev-only and is the same
in both files (one local database).

## Resources per environment

| Resource | Binding | Name (prod / staging) | Create |
|---|---|---|---|
| Hyperdrive (`postgres` only) | `HYPERDRIVE` | `<app>-production` / `<app>-staging` | `pnpm --filter @rocketflare/web exec wrangler hyperdrive create <name> --connection-string="<direct neon url>"` → `id` |
| KV | `RATE_LIMIT_KV` | `<APP>_RATE_LIMIT` / `<APP>_RATE_LIMIT_STAGING` | `pnpm --filter @rocketflare/web exec wrangler kv namespace create <name>` → `id` |
| Queue (Phase 2) | `JOBS_QUEUE` | `<app>-jobs` / `<app>-jobs-staging` | `pnpm --filter @rocketflare/web exec wrangler queues create <name>` (name-referenced). `<app>` is `APP_SLUG` (`src/brand.ts` `slug`): the consumer takes only a queue starting `<APP_SLUG>-jobs` and acks any other batch unread |
| Jobs dead-letter queue | — (no binding; `[[queues.consumers]] dead_letter_queue`) | `<app>-jobs-dlq` / `<app>-jobs-dlq-staging` | `pnpm --filter @rocketflare/web exec wrangler queues create <name>` — must exist before the deploy that names it. Receives a message whose handler threw on every one of `max_retries`; **no consumer is bound** (its name shares the `<APP_SLUG>-jobs` prefix `queue.ts` dispatches on, so one would reprocess it). Inspect it in the dashboard (Queues → the DLQ → Messages) or `… wrangler queues info <name>` |
| R2 (Phase 2) | `FILES` | `<app>-files` / `<app>-files-staging` | `pnpm --filter @rocketflare/web exec wrangler r2 bucket create <name>`; direct uploads (opt-in) also need its S3 name in `FILES_BUCKET_NAME`, a CORS rule and an R2 API token (§ Direct uploads) |
| Durable Object (Phase 2) | `NOTIFICATIONS_HUB` | class `NotificationsHub` | declared in toml + `[[migrations]] tag = "v1", new_sqlite_classes` — no create step (an environment that deployed `v1` as `new_classes` keeps its key-value namespace and is unaffected: wrangler sends only migrations after the deployed tag) |
| Workflow (Phase 3, built) | `AGENT_RUN_WORKFLOW` | `<app>-agent-run` / `<app>-agent-run-staging` | `[[workflows]] name / binding / class_name = "AgentRunWorkflow"` — `wrangler deploy` registers it, no create step; **account-scoped name**. Optional `concurrency = { limit = N }` (Wrangler ≥ 4.127) caps RUNNING instances across every tenant — above it instances queue, and `waiting` (parked) ones do not count; it is a cost backstop, not the per-tenant `AGENT_MAX_ACTIVE_RUNS_PER_TENANT`. Not set by the kit; if you set it, set it in BOTH tomls — a deploy without it removes the limit |
| Workers AI (Phase 3, built) | `AI` | — | `[ai] binding = "AI"` — no resource; the zero-key floor for chat (`@cf/zai-org/glm-4.7-flash`) and embeddings (`@cf/baai/bge-m3`); **billed per call to this account** (10k free neurons/day), `pnpm dev` proxies it to the logged-in account; remove from BOTH tomls for zero-spend (the deploy guard and `pnpm preflight` then warn that the deploy has no Workers AI; a block commented out by an older `bootstrap --offline` gets the same warning, and fails preflight) |
| Analytics (a PLUGIN, D31) | — | — | **no resource and no binding**: its cubes read through the request's database handle (either driver), its fact tables rebuild on the `15 * * * *` cron it declares, and `/cubejs-api` is a route of this Worker (its cube tools reach MCP through the app's own `/mcp`). Installing it means adding that cron and that prefix to BOTH tomls — `pnpm provision cloudflare <env>` reads them off the installed surface and writes them (decision 12) |
| Analytics Engine (optional) | `ANALYTICS_ENGINE` | `<app>_analytics[_staging]` | declared in toml — deliberately NOT wired by the kit (only a comment in both tomls) |
| Static Assets | `ASSETS` | — | `[assets] directory = "./dist/ui"` uploaded atomically with each deploy; `run_worker_first` keeps `/api`, `/auth`, `/ws` — and every prefix an installed plugin declares — off the asset router |
| RLS app role (optional, docs/RLS.md, not wired yet) | `postgres`: `HYPERDRIVE_APP`; `neon`: an `APP_DATABASE_URL` Worker secret | `<app>-<env>-app` | `postgres`: `… hyperdrive create … --caching-disabled`; `neon`: `wrangler secret put APP_DATABASE_URL` |
| Plugin resources (D31) | whatever the plugin's `plugin.json` declares (`APPROVALS_CACHE`…) | `<app>-<id>-<name>[-staging]`, and `<APP>_<ID>_<NAME>[_STAGING]` for KV | `pnpm provision cloudflare <env>` — it reads each installed plugin's `bindings[]`, creates the `kv`/`queue`/`r2` ones through `cf-provision.sh` and patches every block into BOTH tomls |
| Version metadata (D44) | `CF_VERSION_METADATA` | — (no resource) | `[version_metadata] binding = "CF_VERSION_METADATA"` in BOTH tomls: the deployment id each agent run records as `worker_version_id`, so `rocketflare agents inspect` says which deploy a run last ran on. No create step |
| Plugin Workflow / Durable Object (D31) | whatever the plugin declares (`ORDERS_SYNC`, `ORDERS_HUB`…) | workflow `<app>-<id>-<name>[-staging]`; a DO binding has no account-scoped name | **no create step** — `pnpm provision cloudflare <env>` writes `[[workflows]]` / `[[durable_objects.bindings]]` (+ a `plugin-<id>-v1` `[[migrations]]` tag) into both tomls and `wrangler deploy` registers them. The `class_name` resolves through the sixth barrel, `apps/web/src/plugins/worker-exports.ts` |

`pnpm web provision:cloudflare <staging|production> [app] [--apply] [--force]` (the `apps/web`
script → `packages/kit-tools/bin/cf-provision.sh`, which `cd`s to `apps/web` itself so it also works as
`bash packages/kit-tools/bin/cf-provision.sh …`) creates a RESOURCE LIST idempotently — the kit's own
ones, KV, the jobs Queue and its dead-letter queue, and R2 (plus Hyperdrive when `DATABASE_DRIVER` — from the environment, else the
toml — is `postgres`), are the default list, each found by name and reused when it exists, and `PLUGIN_RESOURCES` (a JSON array of `{ type, name, binding }`, set by
`pnpm provision cloudflare <env>` from the installed plugins' manifests) appends to it — and either
prints the Hyperdrive/KV ids
with a `sed` line per toml, or with `--apply` writes them into that toml through
`packages/kit-tools/src/provision/patch-toml.ts` (a DIFFERENT existing id is refused unless `--force`). Under `postgres` it needs
`NEON_DATABASE_URL` (direct host); both drivers need an authenticated wrangler (`wrangler login`, or
`CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`); the connection string is an argument of the one
`wrangler hyperdrive create` process and is redacted from every echoed line.
**Plugin resources (D31, Decision 12).** A plugin ships no toml — the two files are the host's,
always — so its `plugin.json` DECLARES what the account has to provide and `pnpm provision
cloudflare <env>` applies it. `packages/kit-tools/src/provision/internal/plugin-resources.ts` owns the naming rule
(`<app>-<id>-<name>[-staging]` for a queue, bucket or Workflow, `<APP>_<ID>_<NAME>[_STAGING]` for a
KV namespace, mirroring the kit's own `<APP>_RATE_LIMIT[_STAGING]`) and the refusal: a `type`
outside `kv | queue | r2 | workflow | durable_object | images` names itself in the error rather than being
skipped, because a binding quietly not created is a Worker that deploys and then 503s.

**Three binding types are declared rather than created.** `images` is a single `[images]` table that
at most one installed plugin may declare. `workflow` and `durable_object` need no
`wrangler … create`: the block in the toml is the whole registration, and `wrangler deploy` does
the rest. They are writable at all only because of the sixth barrel (D31) — a `class_name` resolves
against the named exports of `src/worker.ts`, so until `apps/web/src/plugins/worker-exports.ts`
made a plugin's class reachable there without anyone editing the entry module, either block would
have named a class nothing exported, and `wrangler deploy` refuses the whole script for that.
`d1`, `vectorize` and `analytics_engine` have no such mechanism and stay refused. `hyperdrive` is
deliberately not offered — the host owns the one database.

A `durable_object` binding also brings a `[[migrations]]` entry, tagged `plugin-<id>-v1` and
carrying `new_sqlite_classes` or `new_classes` according to the plugin's declared `storage` (which
is required, because a namespace cannot be migrated between the two). **Those tags are append-only
and host-owned**, exactly as the SQL migrations are: a tag is the record of what this Worker has
already told Cloudflare, so it is never renumbered and never rewritten. Removing the plugin takes
the next free `plugin-<id>-v<n>` with `deleted_classes` — and that one is a HUMAN step, because it
destroys the namespace and everything stored in it.

The phase writes the DECLARATIONS into **both** tomls first (the binding block with a
`<PLACEHOLDER>` id, the `crons`, the `[vars]` keys, the `apiPrefixes` in `run_worker_first`), then
creates the resources for the environment it was given and patches that file's ids. Both files,
because the ordinary parity test compares binding names, `[vars]` keys, crons and
`run_worker_first` on every `pnpm test`; the placeholder in the other environment is refused by
`REQUIRE_PROVISIONED=1` until `pnpm provision cloudflare <other>` runs (or the app names it under
`unprovisionedEnvironments`) — exactly how the kit's own
`<KV_RATE_LIMIT_ID>` behaves. A `var` marked `"secret": true` is a Worker secret offered by
`pnpm provision secrets <env>`, never a `[vars]` key; `plugin add` lists each one (name and
`description`) in its plan.

**The app's own secrets.** A secret the app or one of its domains reads is declared in
`.rocketflare.json` `secrets`, never in a plugin manifest: `[{ "name": "PAYMENTS_API_KEY",
"description": "the payment provider's key; checkout answers 503 without it", "required": true,
"unit": "billing" }]` (`unit`, optional, names the domain that reads it). Names and descriptions
only, never a value. `pnpm provision secrets <env>` reads each from `apps/web/.provision.env`
(or a hidden prompt in a terminal), never from an exported variable, and fails while a `required`
one is unset and not on the Worker;
`pnpm bootstrap` adds a blank line for each to `apps/web/.dev.vars`, and `pnpm preflight` warns
about an unset one. `provision secrets` refuses, before it puts any, a name an installed plugin
declares, a `[vars]` key of either toml, or a `unit` that is not one of the app's domains.

**Reserved secret names.** `provision secrets` reads a declared secret's value by its name, so an
app, a domain or a plugin may not declare a name the kit owns: a kit config key, a secret the kit
sets (`OAUTH_ENCRYPTION_KEY`, `IDENTITY_WEBHOOK_SECRET`…) or a provisioning token
(`CLOUDFLARE_API_TOKEN`, `NEON_API_KEY`, the account `RESEND_API_KEY`…). Nor a well-known
credential name (`GITHUB_TOKEN`, `GH_TOKEN`, `NPM_TOKEN`, `AWS_*`, `CLOUDFLARE_*`…) unless the app
names it in `.rocketflare.json` `allowedSecretNames` (`["GITHUB_TOKEN"]`). `plugin check`,
`plugin add`/`upgrade` and `provision secrets` refuse each, naming it.

`pnpm provision <phase> [env]` (`packages/kit-tools/bin/provision.ts`, driven by the `/rf-provision` skill) is
the orchestrator around it — phases `tokens` (TTY only: hidden prompts → `apps/web/.provision.env`) · `preflight` · `email create|status|verify` · `neon` ·
`cloudflare <env>` (this script with `--apply`) · `migrate <env>` · `github <env>` · `urls` ·
`deploy <env>` · `secrets <env>` · `all` — each idempotent, each ending in one `Verify:` line;
`SETUP.md` Part 3 has the table.

## Direct uploads

**Opt-in.** Without it every upload goes through the Worker's own `PUT` URL, at most 10 MB a file
(`MAX_WORKER_UPLOAD_BYTES`; a larger one is 413), and nothing below is needed. With it, the browser
and the CLI `PUT` files straight to R2 through a URL the Worker presigns, up to each target's own
limit (CONCEPTS §6). The `FILES` binding cannot presign, so the Worker signs against R2's S3 API
and needs, per environment:

| What | Where | Written by |
|---|---|---|
| `R2_ACCOUNT_ID` — the account id (the S3 endpoint is `<account>.r2.cloudflarestorage.com`, or `<account>.<DATA_JURISDICTION>.r2…` when set) | `[vars]` | `pnpm provision cloudflare <env>` |
| `FILES_BUCKET_NAME` — the `FILES` bucket's own name (the binding cannot tell the Worker) | `[vars]` | `pnpm provision cloudflare <env>`, from the toml's `bucket_name` |
| A CORS rule allowing `PUT` from `APP_URL`'s origin with `content-type` and `if-none-match` | the bucket | `pnpm provision cloudflare <env>` (`wrangler r2 bucket cors set … --force`, rewritten whole on each run) |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` — an R2 API token's S3 key pair | Worker secrets | **you**, then `pnpm provision secrets <env>` |

Create the token in the dashboard: R2 → Manage API tokens → Create API token, permission
**Object Read & Write**, scoped to this environment's buckets only. Copy the Access Key ID and
Secret Access Key into `apps/web/.provision.env` (or export them), then run
`pnpm provision secrets <env>`. Use one token per environment. A plugin bucket an upload target
names needs the same CORS rule (provision writes it on every `[[r2_buckets]]` of the toml) and
must be inside the token's scope.

Without the key pair uploads go through the Worker, and `provision secrets` says so. The vars and
the CORS rule do nothing until the key pair is set. To rotate, create the new token, put both
secrets, then delete the old token: a URL is valid for 10 minutes, so an upload in flight can
fail once.

## Zone, DNS and multiple hosts

`pnpm provision urls` writes one `routes` entry per host into each toml: the app host first, then
every host in that toml's value of the variable a plugin's `publicSites.hostsVar` names (for the
`sites` plugin, `SITES_HOSTS = "www.example.com=www,docs.example.com=docs"`). Each toml is read for
its own environment, so staging's hosts need not be production's. Re-running it is a no-op, it never
drops an entry, and a hand-written route stays as you wrote it. Editing the variable changes nothing
on Cloudflare until you run `pnpm provision urls` and deploy.

The gate holds this together: `wrangler-parity.test.ts` fails when a host in a toml's variable has
no route in that same toml, so a host added by hand and never routed stops at `pnpm gate`.

What each host needs on Cloudflare:

- **A zone in the same account as the Worker.** The phase checks every host before it writes
  anything and stops on one whose zone it cannot find. **A site host on a different zone from the
  app's is fine, as long as that zone is also in this account**: `app.example.com` and
  `www.another.example` can share a Worker when both `example.com` and `another.example` are zones
  here. A host on a zone held in another Cloudflare account cannot be routed to this Worker. The
  check finds zones through the API token, so it only proves the account if the token is scoped to
  that one account.
- **The app alone is a custom domain; with site hosts, every host is a zone route.** An app with
  no site hosts gets `{ pattern = "app.example.com", custom_domain = true }`, and `wrangler deploy`
  creates its DNS record and certificate (delete an existing CNAME there first; a deploy over one
  fails). Once a toml has site hosts, `provision urls` writes the app and every site host as
  `{ pattern = "<host>/*", zone_name = "<zone>" }` instead, converts the custom-domain entries it
  wrote earlier, and creates a proxied `AAAA 100::` record at each host that has no A, AAAA or
  CNAME yet (an existing proxied one is kept; a DNS-only one is an error, since a route never sees
  that traffic).
  **Why not several custom domains:** one Worker on two custom domains of one zone shares one
  certificate and address, so a browser reuses the connection it opened for one host to fetch the
  other — and Cloudflare answers that request with a bare 403 before the Worker runs. No WAF event,
  no Worker log, and an incognito window (a fresh connection) works, which makes it look like a
  cookie or extension problem. `curl --connect-to` reproduces it. Zone routes over proxied records
  have no such coupling.
- **An exact hostname.** List each host. An apex host is allowed; redirecting `example.com` to
  `www` is a Cloudflare redirect rule, not a route here.

The API token needs Zone → DNS — Edit, Workers Routes — Edit and Zone — Read on every one of those
zones (§ Cloudflare API token scopes), including a zone only a site host uses.

A site host needs the app on a custom host of its own: an active `routes` line turns off wrangler's
`workers.dev` default, so `provision urls` refuses site hosts while the app is on `workers.dev`.

`pnpm provision urls` takes the hosts variable's value per environment from
`--production-site-hosts` / `--staging-site-hosts` (the variable's own syntax, for the `sites`
plugin `www.example.com=www`), else the toml, else a question on a terminal; an environment left
empty is named in a warning, since its sites then answer nothing deployed.

Removing a host from the variable does not remove its route. Until you delete the entry from
`routes` and deploy, the host still reaches this Worker and is answered as the app.

While an installed plugin declares `publicSites`, `[assets] run_worker_first` in both tomls is
`["/*", "!/assets/*", "!/site-assets/*"]`, and `not_found_handling` is `"none"`: the asset router
ignores the host, so anything narrower would answer `/about` on a site host with the app's
`index.html`. `pnpm plugin add` writes both, keeping the previous lines in marked comments, and
`pnpm plugin remove` puts those bytes back. Every app navigation then goes through the Worker and
the SPA catch-all rather than straight from the asset router, only `/assets/*` (the admin bundle)
and `/site-assets/*` (the bundle shipped to public sites) skip the Worker, and a missing file under
either is a plain 404.

Those restored bytes predate every plugin prefix provisioned while `/*` was in force. When one is
missing, `pnpm plugin remove` (or an `upgrade` whose release drops `publicSites`) marks the list
`# rocketflare:reprovision` and prints a re-provision step, and `pnpm plugin check` fails until
`pnpm provision cloudflare <env>` has put the prefixes back and cleared the mark.

## Crons

`[triggers] crons` must be identical in both tomls (parity test); `packages/kit-core/src/jobs/internal/scheduled.ts`
`dispatchScheduled` runs the tasks every unit in `kit.units` (`src/kit.ts`) declares under the exact
expression, the kit's own units first; the Worker's `scheduled` export
is `scheduledHandler(kit)` (`packages/kit-platform-cloudflare/src/scheduled.ts`).

| Expression | Task | What it does | Local trigger (`pnpm dev` never fires crons itself) |
|---|---|---|---|
| `0 4 * * *` | `pruneExpired`, `pruneAiSpans`, `pruneEvents`, `pruneAgentTurns`, `pruneAuditEvents` | deletes expired sessions, consumed/expired magic links, invitations older than 30 days; then `ai_spans` older than `OBSERVABILITY_SPAN_RETENTION_DAYS` (14), one DELETE across every tenant (D32); then `plugin_events` older than `EVENTS_RETENTION_DAYS` (7, optional var — the payloads may hold personal data, D42); then the tool-loop journal (`agent_run_turns`) of agent runs settled more than `AGENT_TRANSCRIPT_RETENTION_DAYS` ago (30, optional var — an active run's is never touched; runs, events and decisions are kept, D44); then the agent audit record (`audit_events`) older than `AGENT_AUDIT_RETENTION_DAYS` (190, optional var — six months and more, EU AI Act Art. 26(6)) | `curl "http://localhost:3000/cdn-cgi/handler/scheduled?cron=0+4+*+*+*"` |
| `16 * * * *` (hourly) | `sweepLostRuns`, `sendReminders` | Hourly so an idle Neon compute suspends between sweeps; a copy that needs faster settling or reminders may run it more often, at the cost of keeping the compute awake. `sendReminders`: one reminder per pending ask past its `remind_at` (`meta.hitl.remindAfter`), up to 100 per sweep, across tenants. `sweepLostRuns` settles agent runs whose Workflow instance ended without settling them — up to 100 active runs untouched for 10 minutes, oldest first: a `queued` row with no instance gets one, an `errored` instance → `failed`, `terminated` → `cancelled`, `complete` → `succeeded`, a park whose asks all expired → `cancelled`; a `running` or `waiting` instance is left alone (D44) | `curl "http://localhost:3000/cdn-cgi/handler/scheduled?cron=16+*+*+*+*"` |
| `15 * * * *` | `analytics.refreshFactTables` (the analytics PLUGIN, D31) | every registered fact table, per tenant, DELETE+INSERT in one transaction; per-tenant failures collected, logged as a warning, never abort the run. The expression is the plugin's `crons` declaration and the task is `ServerPlugin.scheduledTasks` — **a task under an expression no toml declares simply never runs** | `curl "http://localhost:3000/cdn-cgi/handler/scheduled?cron=15+*+*+*+*"` — or, for one organisation, `rocketflare analytics refresh-facts` |

Health of the fact tables: `GET /api/analytics/facts/status` (admin+; `stale` = newest source row
has waited > 2× the table's interval) or `rocketflare analytics check-facts`, which exits 1 when
any table is stale and so works as a pipeline health check. Both go through the deployed API with a
tenant API key, so there is no path here that wants a production `DATABASE_URL` on somebody's
laptop. Cron runs share the Worker's CPU budget, and a tick relayed to the Worker's own `fetch`
(§ Topology) runs under a request's `cpu_ms`: past a few hundred tenants, fan the per-tenant
rebuilds out through `JOBS_QUEUE`.

## Email sender

`[vars] EMAIL_SENDER` in each toml names the one service that sends the app's email. **A toml with
no `EMAIL_SENDER` means `resend`** — every copy from before this setting — and so do the kit's own
tomls. Locally `apps/web/.dev.vars` overrides it (`EMAIL_SENDER=resend`, blank key: links are logged).

| | `resend` | `cloudflare` |
|---|---|---|
| Sends through | Resend's REST API | Cloudflare Email Sending, the `EMAIL` `[[send_email]]` binding |
| Worker holds | the `RESEND_API_KEY` secret | no key: the binding, in BOTH tomls |
| Sending domain | verified at Resend (any DNS) | onboarded in the Worker's own Cloudflare account, on Cloudflare DNS |
| Set up by | `pnpm provision email create`, then `email verify <env>` | by hand in the dashboard; `email verify <env>` checks the toml declares the binding, not that it is deployed or the domain onboarded |
| "Not configured" means | no `RESEND_API_KEY` | no `EMAIL` binding |

**No fallback.** The Worker uses the named sender and never the other: a failed send is logged and
reported (an `email.send` job retries with backoff), and a `RESEND_API_KEY` left on a `cloudflare`
Worker is ignored. Not configured, mail is logged instead of sent, and `APP_ENV=production` warns
with the missing piece. Moving between senders is a toml change and a deploy.

**Choosing.** Cloudflare Email Sending is in public beta and a new account's daily quota is
unpublished; Workers Paid includes 3,000 emails a month, then $0.35 per 1,000, and Workers Free
sends only to verified addresses. Resend stays one setting away, so keep its domain verified while
you try Cloudflare.

**Switching `resend` → `cloudflare`**, staging first (the values may differ between the tomls):

1. Onboard the sending domain for Email Sending in the Cloudflare dashboard.
2. Add `[[send_email]]` / `name = "EMAIL"` to BOTH tomls — the parity test wants the block identical
   in both or in neither. A `resend` Worker ignores the binding, so this is safe first.
3. Set `EMAIL_SENDER = "cloudflare"` in the staging toml, deploy, run `pnpm provision email verify
   staging`, request a magic link. Then production.

Switching back is `EMAIL_SENDER = "resend"` and a deploy; the `RESEND_API_KEY` secret is still there.

## Inbound email

The Worker exports `email` (`emailHandler(kit)`, `packages/kit-platform-cloudflare/src/email.ts`, over
`dispatchEmail` in `packages/kit-core/src/email/internal/inbound.ts`), which hands each message to the installed
plugin whose `emailHandlers` claims the recipient's local part, and bounces the rest. The kit claims
no address itself, so with no such plugin installed nothing below is needed. Nothing in a toml
declares inbound mail; the route is configured per zone, once per environment:

1. The domain (or a subdomain of it) must be a Cloudflare zone. Dashboard → the zone → **Email** →
   **Email Routing** → enable it. For a subdomain (`app.example.com`), add it under **Settings →
   Subdomains**; Cloudflare writes the MX and SPF records, and the subdomain must have no MX
   records of its own.
2. **Routing rules → Create address**: the address (e.g. `receipts@app.example.com`), action
   **Send to a Worker**, destination the production Worker (`rocketflare`) — or the staging one on
   staging's address. Turn on **subaddressing** in Settings if senders will use `receipts+tag@`.
3. Send a test message and watch `wrangler tail`: `email: no handler for this recipient` means the
   rule works and no plugin claims that local part.

Limits worth knowing: messages up to 25 MiB; the handler runs under the Worker's ordinary CPU
budget, so a plugin parses in a queued job, not in `email()`. Locally, `pnpm dev` accepts a raw
message: `curl -X POST 'http://localhost:3000/cdn-cgi/handler/email?from=a@example.com&to=receipts@example.com' --data-binary @message.eml`.

## Account-scoped names — the incident this guards against

Workflow names are unique **per Cloudflare account**, not per Worker. Whichever script last deployed
a given name owns it, and every instance created under that name — including instances created by
the *other* environment's binding — runs with the owning script's bindings, against the owning
script's database. In one of the source applications, staging and production briefly shared a
Workflow name: the production API created a run and started an instance, the instance executed under
the staging worker against the staging database, and production was left with a `pending` row and a
UI stuck on its last progress event. Nothing errored. Queue, R2 and Analytics Engine names are
account-scoped too. Hence: every such name in `wrangler.staging.toml` ends in `-staging`, `binding`
and `class_name` stay identical, and the parity test refuses a collision.
`pnpm --filter @rocketflare/web exec wrangler workflows list` shows Name → Script name if you suspect one.

## `[limits] cpu_ms` — per step, both files or neither

Workflows bound CPU **per `step.do`** by the script's `cpu_ms` — 30 s default, up to 300 s on Paid.
CPU is not wall clock: a step that is almost entirely I/O still dies if it *processes* enough items
(items × per-item cost). The same source app lost a long ingest step to the 30 s default after 16
minutes of wall time, and separately had `[limits]` present in only one toml, so the same class died
in one environment and nowhere else. The kit ships `[limits]` commented out (default 30 s); raise it
in **both** files, and split a heavy phase into its own step to draw a fresh budget. Isolate memory
(128 MiB) is not configurable — page through large tables.

## Secrets model

| Kind | Where | Examples |
|---|---|---|
| Non-secret config | `[vars]` in each toml (committed) | `APP_ENV`, `APP_URL`, `APP_NAME`, the branding `APP_TAGLINE` / `LOGIN_PANEL_ART` (`rocket\|type\|none`) / `APP_LOGO_URL` / `APP_FAVICON_URL` (optional; unset = the bundled fallback, `docs/CONCEPTS.md` §7; the page's `<title>` and meta description are the exception — `pnpm web build` writes them from `APP_NAME` / `APP_TAGLINE` in `wrangler.toml`, so a `--var` or dashboard change to either does not reach them), `NO_INDEX` (`true` in staging, `false` in production: `X-Robots-Tag: noindex, nofollow` on every Worker response; static files and the SPA shell take theirs from a `_headers` file in `apps/web/src/ui/public/`, CONCEPTS §3), `RELEASE_VERSION`, `LOG_LEVEL`, `EMAIL_FROM`, `EMAIL_SENDER` (`resend\|cloudflare`, § Email sender), `TENANCY_MODE`, `SIGNUP_MODE`, `TENANT_CREATION` (optional, `self_service\|admin_only`; unset = `self_service`, SETUP.md 2.4d), `ALLOWED_EMAIL_DOMAINS` (optional; unset = every domain, SETUP.md 2.4b), `TENANT_ADMIN_EMAILS` (optional, `single` only: who joins the tenant as admin, SETUP.md 2.4c; or a secret, to keep the addresses out of git), `TENANT_SCOPE_MODE`, `AGENT_MAX_OUTPUT_TOKENS` (16384), `AGENT_MAX_TURNS` (30), `CHAT_KNOWLEDGE_TOOLS` (`true`), `CHAT_HISTORY_MAX_CHARS` (24000), `CHAT_MAX_OUTPUT_TOKENS` (optional; unset = `AGENT_MAX_OUTPUT_TOKENS`, a kit chat reply's output cap), `AGENT_MAX_ACTIVE_RUNS_PER_TENANT` (50), the optional budgets `AGENT_RUN_MAX_TOKENS` / `AGENT_RUN_MAX_COST_USD` / `AGENT_TENANT_DAILY_COST_USD` (unset = no cap, D39) and `CHAT_TENANT_DAILY_COST_USD` / `CHAT_USER_DAILY_COST_USD` (the kit chat, unset = no cap), the optional knowledge vars `RERANK_MIN_SCORE` (unset = off) / `RERANK_CANDIDATES` (unset = 20) / `KNOWLEDGE_TENANT_DAILY_COST_USD` (unset = no cap), `AGENT_INTERRUPT_TIMEOUT`
(`168 hours` — how long an agent run parked on a human question waits before it expires; it is
passed verbatim to `step.waitForEvent`, so it must be a duration the platform accepts, between
1 second and 365 days. **Instance retention is the real bound, not this**: 30 days on Paid, 3 on
Free, after which the instance is gone and the park is recovered by `expireParkedRun` plus the
`sendEvent → not_found` restart), `FEATURES_ENABLED` (D30 —
feature keys this environment ships at all; blank is fail-closed, and this is the knob that keeps an
unreleased surface dark in production while staging has it; `mcp` there ships the MCP server and its OAuth authorization server — `/oauth/*` and the
`.well-known` discovery documents, in both tomls' `run_worker_first`,
`docs/CONCEPTS.md` §19). `OBSERVABILITY_CAPTURE_CONTENT` (`false`), `OBSERVABILITY_SPAN_RETENTION_DAYS` (`14`) (D32). Defaulted in `config.ts` and **not** declared in the tomls until used: the OIDC sign-in vars `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_LABEL` (`Single sign-on`), `OIDC_SCOPES` (`openid email profile`), `AUTH_OIDC_ONLY` (`false`; `true` without an issuer is a config error), `OIDC_TRUST_EMAIL` (`false` — a missing `email_verified` is refused; `true` only for an issuer that controls the email claim, e.g. single-tenant Entra) — add them to BOTH tomls to turn SSO on (`SETUP.md` 2.3b); `OBSERVABILITY_PRESET`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_PROTOCOL`, `OBSERVABILITY_TRACE_URL`, `LANGFUSE_BASE_URL` (`https://cloud.langfuse.com`), `LANGFUSE_TRACING_ENVIRONMENT` (= `APP_ENV`); the MCP server's `MCP_GRANT_IDLE_DAYS` (30), `MCP_GRANT_MAX_DAYS` (90), `MCP_CALL_RETENTION_DAYS` (90), `MCP_CALLS_PER_GRANT_PER_MINUTE` (60), `MCP_CALLS_PER_USER_PER_MINUTE` (120), `MCP_CALLS_PER_TENANT_PER_MINUTE` (600) — to set one, add the key to BOTH files (the parity test compares `[vars]` keys); § Tracing |
| Worker secrets | `pnpm --filter @rocketflare/web exec wrangler secret put <NAME> [-c wrangler.staging.toml]`, once per worker; locally `apps/web/.dev.vars` | `OAUTH_ENCRYPTION_KEY` (also encrypts tenant AI keys — rotating it invalidates every `ai_configs` credential), `INTERNAL_DISPATCH_SECRET` (the relay's, § Topology: generated and put by `pnpm provision secrets`; rotating it only fails the relays in flight, which retry), `BOOTSTRAP_ADMIN_EMAILS`, `RESEND_API_KEY`, `GOOGLE_*`, `MICROSOFT_*`, `OIDC_CLIENT_SECRET` (optional even with OIDC on — a public client has none); AI, all optional: `ANTHROPIC_API_KEY` (platform chat), `EMBEDDINGS_API_KEY` (platform OpenAI embeddings when no `AI` binding), `TYPESAFE_API_KEY` (D37: platform TypeSafe/Jev for `ctx.decide`; without it decisions fall back to the chat model), `LANGFUSE_PUBLIC_KEY` + `LANGFUSE_SECRET_KEY` (the langfuse tracing preset), `OTEL_EXPORTER_OTLP_HEADERS` (`k=v,k=v`, any other OTLP backend's auth); `R2_ACCESS_KEY_ID` + `R2_SECRET_ACCESS_KEY` (direct uploads, opt-in — without them files go through the Worker, ≤ 10 MB, § Direct uploads); `DATABASE_URL` — under `neon` THE connection (the pooled Neon URI, put by `pnpm provision secrets|deploy`), under `postgres` only a no-Hyperdrive fallback |
| CI secrets | GitHub Environments `staging` / `production` | `DATABASE_URL` (that branch), `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` |
| Scripts only | migration environment | `APP_DATABASE_URL` (db-roles, RLS enforce only) |
| Developer-local only | `apps/web/.drizzle-cube.json` (git-ignored; the analytics plugin's README has the shape) | a **tenant API key** for the drizzle-cube CLI / Claude Code plugin against `/cubejs-api` — it is an ordinary key from Settings → API keys, scopes every query to that tenant, and is revoked there; never deployed, never committed |
| Resource ids | tomls (committed) | Hyperdrive (`postgres`) / KV ids — not secrets |
| Provisioning transport | `apps/web/.provision.env` (git-ignored, 0600; written by `pnpm provision tokens` or copied from `.provision.env.example`), overridden by an exported variable of the same name (CI) | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `NEON_API_KEY`, `RESEND_API_KEY` (the full-access account key, not the Worker's sending key) + the optional Worker secrets. Not `.dev.vars`: `pnpm dev` loads that into the Worker, and account-level tokens must never reach one. Every resolved value is registered with `redact()`; Neon connection strings are fetched from the API on demand (`reveal_password` / `reset_password`) and reach children by env or stdin (`wrangler secret put`, `gh secret set`); every printed line passes one `redact()`; `apps/web/.provision.json` (git-ignored) caches ids and answers only and refuses any secret-shaped value |

`wrangler secret put` (run in `apps/web`) requires the worker to exist: the first deploy of a fresh environment runs via
`workflow_dispatch` and 500s until the secrets are set. Use different key material per environment.
A `postgres` Worker never receives `DATABASE_URL` in deployed environments — it uses `HYPERDRIVE`.
A `neon` Worker holds nothing else: `loadConfig` fails at startup without `DATABASE_URL`.

## Neon: project, branches, hosts

- **One project, a branch per environment** (`production` = main, `staging`), plus a dedicated role
  per branch. Branches are cheap and share compute quota; separate projects give separate quotas and
  credentials — choose projects if the environments must be blast-radius isolated. A shared role
  across branches means one leaked string is every environment's string; don't.
- **Branch before you migrate.** Create `staging` before the first migration runs anywhere, so each
  branch is migrated under its own role and password rather than inheriting a migrated main; the
  `neon` phase of `pnpm provision` branches `staging` from the default branch before any `migrate`
  phase, keeps the database's default owner role and sets (or reveals) a password per branch —
  `--rotate` resets them and updates what the Worker holds to match — an existing Hyperdrive config
  (`postgres`) or the `DATABASE_URL` secret (`neon`).
- **`postgres`: Hyperdrive points at the DIRECT host** (`ep-….<region>.aws.neon.tech`), not
  `-pooler`. Hyperdrive is itself a pooler; stacking it on Neon's PgBouncer adds a hop and a second
  transaction-mode layer with nothing to gain.
- **`neon`: the Worker's `DATABASE_URL` is the POOLED host** (`ep-…-pooler.…`). Every request opens
  its own HTTP queries and at most one WebSocket transaction, so Neon's pooler is what bounds the
  connection count. `set_config(…, true)` / `SET LOCAL` are transaction-local, so the
  transaction-mode pooler is safe for RLS enforce and retrieval.
- **Migrations use the direct host too.** `packages/kit-tools/src/database/migrate.ts` strips `-pooler` from any Neon host it
  is given, so the CI `DATABASE_URL` secret may be either form. A pooled backend can carry a stale
  `default_transaction_read_only` GUC that blocks DDL; the source app hit exactly that. After the
  migrations it applies the kit's SQL supplements on the same direct host, every deploy, in one
  transaction (`docs/CONCEPTS.md` §4): an upgraded package's supplement needs no migration, and a
  failing one fails the migrate step, naming it, before `wrangler deploy` runs.
- `packages/kit-tools/src/database/db-roles.ts` (RLS role) also needs the direct host — `ALTER DEFAULT PRIVILEGES` and `CREATE ROLE`
  are session-level DDL.
- Neon's owner role (`neondb_owner`) is **not a superuser** — it has `CREATEROLE` and is a
  `neon_superuser` member. Postgres lets only a superuser name `SUPERUSER`, `BYPASSRLS` or
  `REPLICATION` in `ALTER ROLE`, even to switch them off, so `db-roles.ts` sets those three only when
  `current_setting('is_superuser') = 'on'` (locally) and relies on `CREATE ROLE`'s defaults on Neon.
  Its post-check still fails the run if `rocketflare_app` ends with `rolsuper` or `rolbypassrls`.
  Before 0.14.0 this step failed on Neon with `permission denied to alter role`.
- Tests never use a real Neon database except a throwaway GATE branch the caller names
  (`TEST_DATABASE_BRANCH`, checked by `packages/kit-testkit/src/internal/db-safety.ts`); locally the `neon` runs talk to
  the proxy in front of the test Postgres, which `pnpm test` starts itself. `PREVIEW_DATABASE_URL`
  is an inert hook for per-PR Neon branches if previews are ever reinstated.

## CI/CD flow

All steps run at the repository root; the root scripts fan out with `pnpm -r` / `--filter`, so no
`working-directory` is set anywhere.

```
 pull request / push to main ─► ci.yml ─► gate (the ONE job and required check):
                                  │         pre-pull the test images (background)
                                  │         → pnpm install --frozen-lockfile → gitleaks
                                  │         → pnpm gate: verify → lint → typecheck → test → build
                                  │           (test: compose Postgres + Neon proxy; the app's tests and the
                                  │            package tests its tier collects; the web suite under
                                  │            postgres, then the `driver` project under neon)
                                  │
                                  └─► kit.yml (the kit only — `kitOnly`, so a copy has no such file)
                                        ├─ kit-checks → porting note → plugin surface diff → plugin check
                                        │               → CI plugin list (no database)
                                        ├─ renamed    → rename to `my-app`, commit → pnpm gate
                                        ├─ examples-removed → the same, every example removed
                                        ├─ exit       → the same, a kit-core file edited
                                        └─ plugins    → plugin add each `defaultPlugins` +
                                                          `.github/ci-plugins.json` entry at its ref
                                                        → db:generate → db:migrate:ci
                                                        → pnpm gate (skipped with none)

 push tag X.Y.Z ──► deploy.yml ─► guard: anything to deploy? (release-check.mjs --deployable)
                                  ├─ no  → gated, ci and both deploys skipped; the step summary says why
                                  │        (the kit itself: placeholders in the tomls — seconds, not a gate)
                                  └─ yes → gated: does github.sha already have a SUCCESSFUL `CI` run
                                           (push or pull_request; Actions API, `actions: read`)? Or is it
                                           a version-only bump (release-check.mjs --version-only HEAD^)
                                           over a parent that has one?
                                           ├─ yes → ci skipped: the commit (or its tree) was gated already
                                           └─ no  → ci (workflow_call: ci.yml, the same one job)
                                  ─► staging job (environment: staging) — only after ci passed, or ci
                                     skipped because `gated` found the green run; never after a failure
                                     tag == ROOT package.json version?
                                     → REQUIRE_PROVISIONED=1 pnpm --filter @rocketflare/web test:config
                                     → pnpm db:migrate:ci (staging DATABASE_URL) → pnpm --filter @rocketflare/web build:staging
                                     → pnpm --filter @rocketflare/web exec node ../../packages/kit-tools/bin/wrangler-deploy.mjs -c dist/api/wrangler.json --var RELEASE_VERSION:X.Y.Z
                                                                                    │
                                                              verify on staging: /api/health, /api/ready (the database, either driver), nav version
                                                                                    │
 gh release create X.Y.Z ──► deploy.yml ─► production job (environment: production, checkout the release tag)
                                     tag == ROOT version? → REQUIRE_PROVISIONED=1 test:config → db:migrate:ci (production)
                                     → build → pnpm --filter @rocketflare/web exec node ../../packages/kit-tools/bin/wrangler-deploy.mjs -c dist/api/wrangler.json --var RELEASE_VERSION:X.Y.Z

 workflow_dispatch(environment) ──► either job from the dispatched ref (first deploy; emergencies);
                                    staging goes through guard → gated → ci exactly as a tag does;
                                    at a tag ref (a rollback: --ref X.Y.Z) either job deploys as X.Y.Z
                                    and checks the tag against the root version
```

**A commit is gated once.** A copy usually deploys a commit that was pushed to main a minute
earlier, so `deploy.yml`'s `gated` job asks the Actions API whether `github.sha` already has a
completed, successful `CI` run from a `push` or a `pull_request`, and skips `ci` if so. A run still
in progress does NOT count — the deploy gates anyway rather than polling, which costs a duplicate
gate only on the first deploy after a push and never waits on a run that may be cancelled. Any
doubt (the API errors, the answer is not a count) means "gate here".

**A version-only bump rides its parent's run.** `gated` is also true when the commit has exactly
one parent, `node packages/kit-tools/bin/release-check.mjs --version-only HEAD^` passes — the diff touches only
the root `package.json`, and in it only the top-level `"version"` value, byte for byte (a reformat,
any other key or any other file fails) — and that PARENT has a completed, successful `CI` run on
its exact sha. That is a release commit (`release: X.Y.Z` straight to main, then the tag):
its own CI is still running, or skipped (`[skip ci]`), when the tag's deploy asks, and the tree it
deploys is the parent's plus one version string. The job checks out with `fetch-depth: 2` for the
diff; a parent whose CI is still running counts as none, so the deploy gates itself. A person's own
bump commit still gets its CI run as before — this only removes a redundant re-gate, and still
requires a green parent. The decision is `gatedDecision` in `packages/kit-tools/bin/release-check.mjs`. One
caveat for a `[skip ci]` bump: GitHub drops EVERY `push`-triggered run whose head commit carries it,
tag pushes included, so a tag on that commit never starts this workflow — dispatch it on the tag
ref instead (`gh workflow run deploy.yml --ref X.Y.Z -f environment=staging`), where `gated`
applies the same rule. (The kit's own release commit is never version-only: `kit:release` also
writes the note, the changelog and `.rocketflare.json`.) `staging` is
`!cancelled()` so a skipped `ci` does not skip it, and its last clause is the security property:

```yaml
needs: [guard, gated, ci]
if: |
  !cancelled() && needs.guard.outputs.deployable == 'true' && (<tag push or staging dispatch>) && (
    needs.ci.result == 'success' ||
    (needs.ci.result == 'skipped' && needs.gated.outputs.gated == 'true')
  )
```

**A copy's CI is one job, and it is the gate.** `ci.yml` adds nothing to `pnpm gate` but the
secrets scan, so a green PR means exactly what a green `pnpm gate` on a laptop means. Keep it
that way: no second test job, no `services:` database beside the compose file, no `--skip`. The
kit pins its own `ci.yml` to that shape. `Gate` holds `contents: read` only, and deploy.yml's `ci`
job grants the same — a called workflow may not ask for more than its caller grants. A copy's
plugins are installed and committed, so the one gate covers them. What proves the KIT — what a
rename does to it, what a fresh clone installs, whether its published plugin API moved — is
`kit.yml`, which is `kitOnly`: the rename deletes it and `kit:upgrade` never ports it. It is a
required pull-request check in the kit and never a deploy precondition; the kit does not deploy,
and `guard` ends its tag runs in seconds with a summary saying so.

**CI runners (`RF_RUNNER`, unset = `ubuntu-latest`).** Every job in every workflow says
`runs-on: ${{ vars.RF_RUNNER || 'ubuntu-latest' }}`, so a repository with no variable runs on
GitHub's hosted runners and one with faster runners sets a single repository (or organisation)
variable: `gh variable set RF_RUNNER -b <runner label>`, e.g. `blacksmith-4vcpu-ubuntu-2604` once
the Blacksmith app is installed for the repository. Never hard-code a label in a workflow a copy or
a plugin repository runs: a label no runner answers queues forever. A called workflow
(`plugin-ci.yml`, `plugin-matrix.yml`, `ci.yml` from `deploy.yml`) reads the CALLER's `vars`, so a
plugin repository picks its own runners. Unset the variable (`gh variable delete RF_RUNNER`) to go
back. Checkouts stay `actions/checkout` pinned to a commit, which works on any runner.

### Deploying through an external deployer (off by default)

Set the repository variable **`DEPLOYER_URL`** (optionally `DEPLOYER_AUDIENCE`) and both jobs take
a second path with **no `CLOUDFLARE_API_TOKEN` and no `DATABASE_URL` secret**: the job authenticates
with a GitHub OIDC token (`permissions: id-token: write`) and `packages/kit-tools/bin/deployer.mjs` runs

```
start (ticket; waits for approval) → build (build:staging on staging) → wrangler deploy --dry-run --outdir dist/deploy -c dist/api/wrangler.json
  → upload (the deployer checks the bindings, stores an undeployed version, returns a short-lived
    MIGRATOR_URL, masked) → pnpm db:migrate:ci with DATABASE_URL=$MIGRATOR_URL → activate
  → finish (if: always())
```

Triggers, the guard, the CI gate, the parity check and the version resolution are the same on both
paths; with `DEPLOYER_URL` unset the migrate / `wrangler deploy` steps run exactly as above. The
contract a deployer implements — endpoints, payload, OIDC claims to check, what `migratorUrl` must be
able to do — is **`docs/DEPLOYER.md`** (protocol v1).

**Build once.** On this path a tag is built ONCE, by staging. The staging job packs the outdir and
`dist/ui` it uploaded into `launch-bundle-<tag>.tgz` (`packages/kit-tools/bin/bundle.mjs pack`, a manifest binding
it to the tag, commit and tree), and the `release-bundle` job — the only one with `contents: write`,
and it installs nothing — attaches it to a **draft** GitHub Release for the tag. Publishing that
draft is the promotion: `release: published` starts `production`, which downloads the asset,
verifies it against its own checkout (`packages/kit-tools/bin/bundle.mjs fetch`) and deploys those bytes,
skipping the build and the dry run (it still installs, for the parity test and the migrations). A
release without the asset — an older tag, or a release created anew instead of publishing the
draft — builds from the tag as before; an asset that fails verification fails the job. The plain
`wrangler deploy` path never packs, attaches or fetches anything.

```
 push tag ─► staging: build:staging → dry run → pack → start/upload/migrate/activate → artifact
           ─► release-bundle: verify → draft release X.Y.Z + launch-bundle-X.Y.Z.tgz
 publish the draft ─► production: fetch + verify → (no build) → start/upload/migrate/activate
```

### Plugins in CI, and the template a plugin repository calls (D31, decision 5)

The gate's steps live in ONE place, `pnpm gate` (`packages/kit-tools/src/gate/gate-lib.mjs`), and every workflow
runs that command rather than restating it: a copy's `ci.yml` once, and in the kit `kit.yml` twice
more — renamed to a hyphenated slug, and with every CI plugin installed. The CI plugins are `defaultPlugins` (what a fresh clone
installs — empty in the kit, where analytics is opt-in) plus the kit-only `.github/ci-plugins.json`
(analytics, as a canary: the plugin with the most tables, cubes, crons and UI, so a kit change that
breaks an installed plugin fails on the kit's pull request). A second copy of the steps would prove nothing about the
copy nobody ran.

`defaultPlugins` in `.rocketflare.json` and `plugins` in `.github/ci-plugins.json` are lists of
OBJECTS, and CI is their only strict reader (`scripts/default-plugins.mjs`; `--ci` adds the second):

```json
"plugins": [
  { "id": "analytics", "repo": "https://github.com/rocketflare-dev/rocketflare-plugins.git",
    "ref": "3.8.2", "subdir": "plugins/analytics" }
]
```

`repo` because a bare id says nothing about where a plugin comes from (decision 13 already made a
repository required of every plugin manifest); `ref` because CI installs a PINNED version rather
than whatever the default branch says this morning; `subdir` when the plugin is not the root of its
repository. A bare string parses as an id with no repo and is reported as such rather than having a
URL guessed for it. With both lists empty `kit-checks` still reads them and says so, and the
`plugins` gate is skipped, since with nothing installed it would only re-run the renamed one's
suite.

**Kit repository only — `pnpm kit:release X.Y.Z` refuses a version its CI plugins are not ready for**: every entry
must still resolve at the ref the kit pins (`git ls-remote`), and the `"kit"` range its
`plugin.json` declares there must admit the version being cut. A plugin still carrying a `minKit`
floor is named as such, with the edit (release it with a `"kit"` range). `--skip-plugin-check` is the escape hatch and says so loudly. Be clear about what that proves: it catches a pin nobody updated.
**"CI green" is proven by the `plugins` job above, on the release commit** — a release script cannot
run somebody else's tests.

The mirror image, for a plugin repository, is `.github/workflows/plugin-ci.yml`, which lives in the
kit so that a change to how compatibility is proved reaches every plugin through one file. It reads
the `"kit"` range in the plugin's `plugin.json`, pairs the oldest kit release the range admits
with the newest, and for each clones that kit, starts the test database from THAT kit's own
compose file, installs the plugin from the checkout
under test, generates and applies the migrations the host owns, and runs the full gate — `pnpm
gate` where the cloned kit has it, the four commands it replaced on an older kit (a capability
probe on the root `gate` script, pinned by `tests/kit-only/plugin-ci.test.ts`) — then
`pnpm plugin check`. A plugin whose
`requires.plugins` names others gets them installed FIRST — each resolved by `id` to a directory in
the same checkout, dependencies before dependants, a missing id or a cycle failing the resolve job
by name — and the releases it proves are the ones every range in the set admits, because a kit
too old for a dependency cannot host the plugin either. Both ends, not a midpoint: the oldest
release an adopter may still be on and the newest the kit has reached. A plugin repository copies
this and nothing else:

```yaml
# .github/workflows/ci.yml in the plugin repository
name: CI
on:
  pull_request:
  push:
    branches: [main]

jobs:
  ci:
    uses: rocketflare-dev/rocketflare/.github/workflows/plugin-ci.yml@main
    # with:
    #   kit_repo: https://github.com/rocketflare-dev/rocketflare.git  # the default
    #   kit_ref: my-branch         # prove against one kit branch/tag; the range is not consulted
    #   plugin_subdir: ""          # when the plugin is not the root of this repository
    #   plugin_subdirs: '["plugins/analytics"]'   # a repository holding several plugins
    # secrets:
    #   kit_token: ${{ secrets.KIT_READ_TOKEN }}   # only if the kit repository is private
```

There is no `kit_range` input: the range is the plugin's own, in its `plugin.json`, and **passing
an input a reusable workflow does not declare is a hard error**, so a caller that still names one
fails outright rather than being ignored.

Failing there means one of two things and the matrix says which: at the FLOOR, the plugin has
started using something the kit only gained later — narrow the range and release the plugin; at
the CEILING, the kit has moved under it — port the plugin (`pnpm plugin upgrade` is the adopter's
side of the same change) and release it. `pnpm plugin check` names the symbols: what a plugin
`uses`, by name, against the kit's ledger (§16).

**The driver seam** is how a fresh copy's DEPLOYED path (`neon`) is tested while local
development and the gate's suite run `postgres` (D35, `packages/kit-core/src/db/README.md`). App code is
driver-agnostic by construction: `packages/kit-core/src/db/client.ts` normalises what differs (result shapes, raw
arrays, error codes), `packages/kit-testkit/checks/config/driver-results.test.ts` bans what cannot be normalised (session
state outside a transaction, `LISTEN`, a SQLSTATE read by hand), and the `driver` conformance
project runs in every `pnpm test` under BOTH drivers — `neon` through the local proxy on :4433,
which the runner starts. It stays in a copy that deploys on `postgres` too, so switching drivers
later is safe. The whole suite runs under `neon` in `kit.yml`'s plugins pass, and on demand with
`GATE_SUITE_DRIVER=neon pnpm gate test`. Time limits scale with the target by one latency factor
(`vitest.config.ts`: 1 local postgres, 4 through the proxy, 12 on a real Neon branch); no test
carries a budget of its own.

**Bundle size.** `pnpm build` (`vite build`, which writes the Worker and its deployable config to
`dist/api`, then `wrangler deploy --dry-run -c dist/api/wrangler.json`) produces
`dist/api/worker.js`, and both steps print its size; **`gzip -c apps/web/dist/api/worker.js | wc -c` is the size that matters, and
no figure is quoted here on purpose** — it moves with every dependency bump, and a stale number in a
doc reads as a budget nobody is holding. What is stable: drizzle-cube's Hono adapter statically
imports its MCP transport (MCP SDK + inlined chart rendering) even with MCP disabled, and that
dominates the bundle — it is not the kit shipping React to the Worker. The ceiling is the Workers
script limit (3 MiB gzip free / higher on Paid, which Workflows need anyway). If a deploy is
refused for size, look at new `src/api` dependencies first; the structural fix is upstream or a thin
adapter over `drizzle-cube/server` (`.claude/rules/kit/cloudflare.md`). UI: the analytics chunk
(drizzle-cube client + recharts + d3) is the largest and lazy — it must never merge into the main
chunk.

**Deploy guard.** A `guard` job runs first and the two deploy jobs are conditional on it. It skips
only the kit's own repository, which keeps `<PLACEHOLDER>` ids in both tomls on purpose — an app
(`app` set in `.rocketflare.json`) always deploys and still fails loudly at the parity check if it
was never provisioned. `isDeployable` (`packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs`, unit-tested) deploys in every
ambiguous case, because a false skip is a release quietly not happening.

**Version rule.** The git tag must equal `version` in the **root** `package.json`; the job fails
otherwise. In an app that is the whole rule: bump the root version, commit, tag.
*Kit repository only:* the same step (`packages/kit-tools/bin/release-check.mjs --tag`, a no-op in an app) also
fails without `docs/upgrades/<tag>.md`, its `CHANGELOG.md` section and a matching
`.rocketflare.json` `kit.version` — a kit release with no porting note is a permanent gap in the
chain `/rf-upgrade` walks, and every copy has to step over it. `pnpm kit:release <version>` writes
all of that, so the gate passes by construction, and refuses a version whose `defaultPlugins` or
`.github/ci-plugins.json` entries no longer resolve at their pinned ref (D31, above).
**Released history is never rewritten** — a copy pins a kit commit and a force-push orphans it. One tag ships `apps/web` and `apps/cli` together — the `apps/*` and `packages/*` versions
are informational and are not checked. The kit itself has one
more step after the tag, which nothing automates: updating rocketflare.dev's changelog. A Claude Code `PreToolUse` hook
(`scripts/release-site-nudge.mjs`) reminds the agent of it on any commit that changes the root
`package.json` version, in the kit and in the plugins monorepo (which carries a copy).

Publishing the Release is the promotion gate (required reviewers are unavailable on private repos
on the free plan; add them to the `production` environment if the plan allows). Production does not
re-run the CI gate: it ships the tag staging validated. `RELEASE_VERSION` is a `[vars]` override at
deploy time, surfaced by `/auth/session`, the nav footer and `rocketflare status`: a tag
deploys as its version (`v1.2.3` in the footer), and so does a `workflow_dispatch` at a tag
(`gh workflow run deploy.yml --ref 1.2.3 -f environment=production`, a rollback), a `workflow_dispatch` from a branch as
`<branch>-<sha7>` (shown as it is), and `pnpm dev` reports `dev`, which the footer leaves out. Local
`pnpm run deploy[:staging]` (root → `apps/web`: `build[:staging]` + `wrangler deploy -c
dist/api/wrangler.json`) exist as escape hatches; CI is the path. `wrangler deploy` always runs
with `apps/web` as cwd and names the built config, `-c dist/api/wrangler.json` (from
`wrangler.toml`, or `wrangler.staging.toml` under `build:staging`), so its assets directory
(`dist/ui`) resolves — never call it from the root. Every one of these uploads runs through
`packages/kit-tools/bin/wrangler-deploy.mjs`, which passes `wrangler deploy` its arguments and
then reads the startup figure ("Worker startup" below).

### Worker startup

Cloudflare refuses an upload whose startup goes over 1 s of CPU (error 10021, "Script startup
exceeded CPU time limit"). One upload's "Worker Startup Time" varies 2–4× for the same build, so
the same code can pass at 400 ms and fail on the next upload. After each upload the deploy prints
one line:

- `✔ Worker startup: N ms …` — within the margin.
- `⚠ Worker startup: … max M ms over the last K uploads, above 50% of the 1000 ms limit` — the
  maximum of the last 5 uploads of this Worker (kept per Worker name, so staging and production
  apart, in `apps/web/.wrangler/startup-history.json`, gitignored) is above 500 ms. In CI nothing
  persists between runs, so the figure is read as one sample, and the warning is an annotation on
  the run.
- `✖ Worker startup went over … (10021)` — the upload was refused. A retry may pass, but the
  margin is the real problem.

The line never changes the deploy's exit code. On a warning or a refusal, measure with `pnpm
startup --cloud` (the median and the maximum of 8 uploads to a throwaway Worker), find what is
heavy with `pnpm startup`, and follow `.claude/rules/kit/worker-startup.md` (CONCEPTS §10,
"Worker startup"). Through an external deployer the upload is the deployer's, and nothing reads
the figure.

## Cloudflare API token scopes

An account-owned token (dashboard: Manage Account → API Tokens) works, and is the better choice
for the GitHub environment secrets: it is not tied to a person. A user token (My Profile → API
Tokens) works too. One token may serve both environments.

- Account — **Edit**: Workers Scripts, Workers KV Storage, Queues, Workers R2 Storage, and
  Hyperdrive (only under `postgres`). Workers Scripts covers the Workflow and the Durable Object:
  Cloudflare has no separate permission for either.
- Account — **Read**: Workers AI, Account Analytics (if used).
- Zone — **Edit**: DNS, on the zone holding the custom domains and the sending domain.
- Add if you use custom domains: Workers Routes — **Edit** and Zone — **Read** on that zone.
  Cloudflare's docs ask for Workers Routes Edit to add a custom domain.
- Add if you use `EMAIL_SENDER=cloudflare`: Email Sending — **Edit**.

The last three were part of a token known to provision and deploy; a deploy without each has not
been tried.

## Observability

- `[observability.logs] enabled = true, head_sampling_rate = 1, invocation_logs = true` in both
  files: structured `console`/pino output is retained in the Workers Logs dashboard, alongside one
  platform invocation line per request (method, URL, status, Ray ID, duration) — what tells "the
  Worker answered 403" from "Cloudflare did, before the Worker". Each counts toward the plan's log
  events; on a high-traffic app lower `head_sampling_rate` rather than turn invocation logs off.
  Invocation logs record each request's full URL, query string included, so treat access to
  Workers Logs (and any Logpush destination) as sensitive.
- `pnpm --filter @rocketflare/web exec wrangler tail [-c wrangler.staging.toml] [--format pretty]` streams live logs;
  `--status error` filters.
- `pnpm --filter @rocketflare/web exec wrangler deployments list`, `… wrangler workflows instances list <name>`,
  `… wrangler queues info <name>` for the async parts — `<app>-jobs-dlq[-staging]` holds every job
  that exhausted its retries (a failed `document.reembed` resumes when re-requested:
  `POST /api/ai/documents/reembed`; a failed document is retried from the Documents page).
- AI traces (D32): spans for every chat turn, agent run, tool call, retrieval, embeddings batch and
  AI job land in the tenant's `ai_spans` rows (read with `rocketflare traces list|show`) and, when a
  backend is configured, are exported as OTLP from `waitUntil`, never on the response path —
  § Tracing below. `ai_usage` in Postgres is the durable token ledger regardless of tracing.
  `ANALYTICS_ENGINE` request metrics are optional and fire-and-forget.
- Agent runs: `… wrangler workflows instances list rocketflare-agent-run[-staging]` / `describe <name>
  <instanceId>`. **The instance id is `agent_runs.instance_id`, which starts as the run id and is
  not always it**: a run parked on a human whose instance was lost is restarted as `<runId>-r1`,
  `-r2`… A row stuck `queued`/`running` whose instance is gone is settled on the next
  `GET /api/agents/runs/:id` — but only once it has been quiet for `RECONCILE_LIVENESS_MS` (30 s), so
  a run that is still emitting events is left alone rather than costing a Workflow subrequest per
  reader. A row stuck `awaiting_input` is settled by `expireParkedRun` on the same read, once every
  one of its asks is past `expiresAt`; a parked run whose asks are still in date is deliberately
  left waiting. There is no sweeper cron, which means both nets need somebody to open the run.

## Tracing (D32)

The local store needs nothing: every environment writes `ai_spans` and prunes it nightly. A
backend is ADDITIONAL and platform-wide (one per deployment, never per tenant). Vars go in BOTH
tomls (the parity test compares `[vars]` keys); headers are a secret. After any change, one chat
turn or agent run should appear in the backend within a minute.

| Backend | Set |
|---|---|
| Langfuse Cloud | nothing new — `LANGFUSE_PUBLIC_KEY` + `LANGFUSE_SECRET_KEY` select the `langfuse` preset, which sends OTLP/JSON to `<LANGFUSE_BASE_URL>/api/public/otel` with Basic auth and `x-langfuse-ingestion-version: 4`. A deployment that ran D16's ingestion client migrates by deploying. Optional `OBSERVABILITY_TRACE_URL = "https://cloud.langfuse.com/project/<id>/traces/{traceId}"` for the CLI's link-out |
| Self-hosted Langfuse | the two keys + `LANGFUSE_BASE_URL = "https://langfuse.example.com"` (or `OTEL_EXPORTER_OTLP_ENDPOINT` to the full `/api/public/otel` URL) |
| Phoenix (self-hosted) | `docker run -p 6006:6006 arizephoenix/phoenix` (or your deployment); `OBSERVABILITY_PRESET = "phoenix"`, `OTEL_EXPORTER_OTLP_ENDPOINT = "https://phoenix.example.com"`. The preset defaults to `http/protobuf` — Phoenix answers JSON with a 415. Auth, if enabled: secret `OTEL_EXPORTER_OTLP_HEADERS = authorization=Bearer%20<key>` |
| Any OTLP/HTTP collector | `OBSERVABILITY_PRESET = "generic"` (the default without Langfuse keys), `OTEL_EXPORTER_OTLP_ENDPOINT` (base URL; `/v1/traces` is appended), optionally `OTEL_EXPORTER_OTLP_PROTOCOL = "http/protobuf"`; headers via the secret |

Headers go in with `pnpm --filter @rocketflare/web exec wrangler secret put OTEL_EXPORTER_OTLP_HEADERS
[-c wrangler.staging.toml]`, or from `.provision.env` through `pnpm provision secrets <env>`. Values
are URL-encoded per the OTel spec. Prompts, completions and tool I/O are not captured unless
`OBSERVABILITY_CAPTURE_CONTENT = "true"`, which records them in BOTH the export and `ai_spans`
(names, models, tokens and latency are always kept). `OBSERVABILITY_SPAN_RETENTION_DAYS` bounds the local store only — the backend keeps its own
retention. Export failures are logged (`tracing: OTLP export returned a non-OK status`) and never
fail a request; `wrangler tail` is where to look.

## Troubleshooting

**Another Worker in the same account answers 404.** A deployed Worker's `fetch` to another
Worker on the same zone or account, its `workers.dev` URL included, is refused with Cloudflare's
error 1042 (https://developers.cloudflare.com/workers/observability/errors/). The caller sees a
plain 404 that is not the other Worker's own answer, while the same request from a laptop or
`pnpm dev` works. Fix it with a service binding (`[[services]] binding = "…" service = "<worker>"`)
and call the other Worker through it; add the block to both tomls, each pointing at its
environment's Worker. The alternative is `global_fetch_strictly_public` in both tomls'
`compatibility_flags`: it sends every `fetch` out over the public internet, as from outside
Cloudflare. The kit's tomls carry neither.

## Rollback

| Situation | Action |
|---|---|
| Bad Worker version, schema unchanged | `pnpm --filter @rocketflare/web exec wrangler rollback [-c wrangler.staging.toml]` — previous version, seconds. Or `wrangler rollback <version-id>` from `deployments list`. Agent runs in flight resume on the rolled-back code: a rollback that also rolls back an agent's `meta.version` applies its `onVersionChange` like any other version change |
| Need a specific earlier tag | Actions → Deploy → `production` from that tag, or publish a Release on the earlier tag. On the deployer path a tag whose release carries `launch-bundle-<tag>.tgz` redeploys those exact bytes (build once); an older one builds from the tag |
| Schema migration must be undone | migrations are forward-only: write a compensating migration, tag, and run the dance. `wrangler rollback` does not touch the database |
| A replanted app's role rename must be undone | `ALTER ROLE rocketflare_app RENAME TO <snake>_app;` as the migration owner, then redeploy the 0.x Worker: its policies and grants work again. The role is server-wide, so this acts on every database on that server (`docs/RLS.md` "After a replant") |
| Bad deploy right after switching a deployment to `neon` | `wrangler rollback` to the last `postgres` version — it restores that version's `HYPERDRIVE` binding, which is why the Hyperdrive configs are kept about a week (§ Database driver). Then switch the toml back with `pnpm provision cloudflare <env> --driver postgres` before the next deploy |
| RLS enforce misbehaving | `TENANT_SCOPE_MODE = "off"` in `[vars]` and redeploy — no migration (docs/RLS.md) |
| A Workflow hijacked by a name collision | fix the staging name, redeploy **both** workers (last deployer owns the name); stuck `agent_runs` rows settle on read (`GET /api/agents/runs/:id` → `reconcileRun` → `instance.status()`; `not_found` marks them `failed`) — except on the RESUME path, where `not_found` is recovered from by starting `<runId>-r1` rather than failing the run |
| Fact tables stale or wrong after a deploy | `GET /api/analytics/facts/status` (or `rocketflare analytics check-facts`) says which; fire the `15 * * * *` cron, or `rocketflare analytics refresh-facts` for one organisation. Rows are derived data — a rebuild is always safe; a schema change to a fact table is a normal forward migration followed by one rebuild. **First check the cron is in both tomls at all**: it is the analytics plugin's declaration, and an install that skipped that step leaves a task nothing ever dispatches |
| A dashboard renders empty / errors after a cube change | a cube member referenced by stored `analytics_pages.config` was renamed or removed — restore the member (names are frozen) or, per tenant, `POST /api/analytics/templates/recreate` (admin+) to re-copy the templates; user-created pages need a manual edit |
| Tenant AI keys unreadable after rotating `OAUTH_ENCRYPTION_KEY` | there is no re-encrypt path: admins re-enter the key in Settings → AI (the row keeps its label/model, `hasCredential` flips back); the platform `ANTHROPIC_API_KEY` is unaffected |

Verify any rollback with `/auth/session` (`releaseVersion`), `rocketflare status` and `wrangler tail`.
