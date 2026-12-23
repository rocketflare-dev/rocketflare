---
paths:
  - apps/web/wrangler*.toml
  - apps/web/src/worker.ts
  - apps/web/src/kit.ts
  - apps/web/.dev.vars.example
  - packages/kit-platform-cloudflare/**
  - packages/kit-core/src/platform/**
  - packages/kit-core/src/jobs/internal/scheduled.ts
  - packages/kit-agents/src/runtime/internal/agent-run-body.ts
  - apps/web/src/plugins/worker-exports.ts
  - packages/kit-tools/src/provision/**
---

# Cloudflare Workers

One Worker holds the API, the UI, the `NotificationsHub` Durable Object, the `AgentRunWorkflow` and the
queue, cron and email handlers (`apps/web/src/worker.ts`). Deploying and provisioning: `docs/DEPLOY.md`.
Each binding's implementation: `packages/kit-platform-cloudflare/README.md`. Run wrangler as
`pnpm --filter @rocketflare/web exec wrangler …`, never at the root.

## Two tomls, one shape

- `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml` are standalone: `[env.*]` does not
  inherit bindings. They differ only in `name`, `routes`, `workers_dev`, `[vars]` values, resource ids
  and account-scoped names. `packages/kit-testkit/checks/config/wrangler-parity.test.ts` holds it
- After editing a toml, run `pnpm types` and commit `apps/web/worker-configuration.d.ts`
- **A Workflow `name`, queue, R2 bucket and Analytics Engine dataset are unique per Cloudflare
  account: staging's end in `-staging`.** With a shared Workflow name, one environment's instances run
  against the other's database and nothing errors. `binding` and `class_name` stay identical
- The queue consumer matches by the prefix `<APP_SLUG>-jobs`: rename the queue in both tomls and
  `src/brand.ts` together. Never bind a consumer to the dead-letter queue, which has the same prefix
- **A top-level route prefix outside `/api` joins `[assets] run_worker_first` in both tomls**, or a
  navigation to it (an `<object>`, an `<a download>`) gets `index.html`. No app test can see this
- A cron needs its expression in both tomls and a task under the same expression, or it never runs and
  nothing reports it. Hourly at most by default, at a fixed minute: more often never lets the Neon compute suspend
- `[[migrations]]` tags are append-only. Never renumber or rewrite one: it loses the namespace and its
  data. Removing a class is a step a person takes
- **Do not move `compatibility_date` to 2026-11-17 or later without choosing a module registry**:
  the date alone switches it, and the new one has started this bundle slower. Set `new_module_registry` in
  both tomls once `pnpm startup --cloud --registry new` reads no worse than `--registry legacy`
- `[limits]` is in both files or neither
- Never hand-type a resource id: `pnpm provision` patches the tomls and keeps their comments

## Config and bindings

- `[vars]` is public. A secret goes in `.dev.vars` locally and `wrangler secret put` deployed
- **Decide what a missing binding does, and say so in the service's header**: no-op where nothing is
  lost (rate limits, nudges, trace export); a typed error where silence would lose data (`JOBS_QUEUE`,
  `FILES`, `AGENT_RUN_WORKFLOW`)
- `sweepLostRuns` settles agent runs nobody reads: move its hour with `sweepCron` in `src/kit.ts` and both
  tomls. The kit's other hourly tasks move with it
- The app's own telemetry joins in `src/kit.ts`: a `Telemetry` on the platform, `instrument` on the database
  opener. Never edit a package for a vendor
- The `AI` binding bills the account on every call, locally too. `DEV_WORKERS_AI=off` in `.dev.vars`
  turns it off in development; never comment out the `[ai]` block for that
- **A `fetch` to another Worker on the same zone or account gets a bare 404, only once deployed.** Use a
  service binding, `[[services]]` in both tomls
- Smart Placement moves only `fetch` near the database, so the consumer and cron hand their work to
  the Worker's own `fetch` (the relay). It needs both the `SELF` service binding and
  `INTERNAL_DISPATCH_SECRET`; without them jobs run in-process

A `Platform` member without its binding is `null`:

| Member | Without its binding |
|---|---|
| `jobs` | enqueueing throws `JobsQueueNotConfiguredError` |
| `runs` | starting a run is 503 `agent_runs_not_configured` |
| `storage` | 503 `storage_not_configured` |
| `realtime` | nudges do nothing |
| `rateLimiter`, `locks` | **nothing is limited, and a locked operation simply runs** |
| `ai`, `converter` | the next model tier; no PDF or Word conversion |
| `mailer` | the mail is logged |

## Queues, Workflows and Durable Objects

- **Messages and step results hold ids and statuses, never content**: Cloudflare stores them outside the
  database's region. Content goes in a row first
- Export `AgentRunWorkflow` and `NotificationsHub` as classes from `worker.ts`, never as `const`: the
  generated binding type becomes `any`
- `cpu_ms` is per `step.do`; wall clock is unlimited, so a long run needs a longer `timeout`, not more
  steps. Never one step per model turn: what is outside a step is replayed. Memory is 128 MiB: page
  through large tables
- **A step name is its identity**: a repeated name returns the first one's recorded result. A name in a
  loop carries its round (`execute#0`, `resume#0`)
- No `waitUntil` in a step: collect nudges with `createStepRealtime` and await `settle()`. One database
  client per step, closed in `finally`
- An event type passed to `waitForEvent` uses `[A-Za-z0-9_-]` only. A `.` is refused, only in production
- An instance is gone after the plan's retention, and when the dev server restarts. `expireParkedRun`
  and the restart on `not_found` recover it: never remove them
- The hub is stateless, uses the hibernation API and RPC, and is reached only as `platform.realtime`
- **A long SSE read has one invocation's budget** (1,000 subrequests on Paid): one `streamDatabase(c)`
  for its life, nothing in the loop that costs a subrequest, and it closes when a run parks
- Inbound mail: no handler for an address rejects it; a handler that throws makes the sender retry

## Runtime limits

- **Nothing random, timed or fetched while a module loads** (`crypto.randomUUID()`, `setTimeout`,
  `fetch`): development and the tests allow it, and Cloudflare refuses the deploy (10021). Make the
  value on first use
- Banned in `src/`: `pg`, `ws`, `node:fs`, `node:child_process`, `node:http`, `process.env`. Allowed:
  `Buffer`, `AsyncLocalStorage`, `node:crypto` hashing
- **The tests stub `cloudflare:workers`, so an import mistake passes them.** After changing `worker.ts`,
  `kit.ts` or a binding, start `pnpm dev` and call the path
- Run `pnpm web build` after adding a dependency: its dry-run deploy finds what `tsc` cannot. Start-up
  cost: `.claude/rules/kit/worker-startup.md`

## A plugin's resources

A plugin never edits a toml. It declares `bindings`, `crons`, `apiPrefixes` and `vars` in `plugin.json`,
and `pnpm provision cloudflare <env>` writes them into both files; then run `pnpm types`. A type it
refuses (`d1`, `vectorize`, `analytics_engine`) is added to both files by hand.

## Running the entry points locally

`pnpm dev` runs everything in workerd on one port (`DEV_PORT`; change `APP_URL` with it). Stop it with
`pnpm dev:stop`, never by killing a pid.

```bash
# A cron:
curl "http://localhost:3000/cdn-cgi/handler/scheduled?cron=0+4+*+*+*"
# Inbound mail:
curl -X POST 'http://localhost:3000/cdn-cgi/handler/email?from=a@x.test&to=b@y.test' --data-binary @m.eml
# Deployed logs, and one Workflow instance:
pnpm --filter @rocketflare/web exec wrangler tail [-c wrangler.staging.toml]
pnpm --filter @rocketflare/web exec wrangler workflows instances describe rocketflare-agent-run <runId>
```

A queue has no local trigger: call a route that enqueues, or `processJobsBatch` in a test.
