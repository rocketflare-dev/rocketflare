# @rocketflare/kit-platform-cloudflare

Cloudflare's implementation of kit-core's `Platform` interface, and the classes Cloudflare
constructs. Every other kit package is written against neutral interfaces (`platform.storage`,
`platform.runs`, `platform.realtime`…); this package is the one place that reads a Worker binding
and turns it into one of them, and the one place that defines the Worker's entry handlers, its
Durable Object and its Workflow class.

**Not here:** the interface itself and what the app's host provides (`kit-core`'s `platform/`,
`packages/kit-core/src/platform/types.ts`); the run's durable body and every rule about a run
(`kit-agents`' `runtime/`); the jobs consumer, the cron dispatcher and the email dispatcher
(`kit-core`'s `jobs/` and `email/`, which these handlers call); the tomls and the Worker entry
(the app's `apps/web/wrangler.toml`, `apps/web/wrangler.staging.toml` and `apps/web/src/worker.ts`).
How the platform seam works: `docs/CONCEPTS.md`; the Cloudflare rules (bindings, two tomls, handler
shapes, local testing of the non-HTTP entry points): `.claude/rules/kit/cloudflare.md`.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-core`, `@rocketflare/kit-ai`,
`@rocketflare/kit-agents`.

Imported by: `@rocketflare/kit-testkit` and `@rocketflare/kit-evals` (its binding fakes and its
platform under test). The app imports it: `apps/web/src/kit.ts` builds its platform
with `cloudflarePlatform(env, config)`, and `apps/web/src/worker.ts` exports the handlers and
declares the two classes.

The kit packages are ordered kit-contracts, kit-core, kit-ai, kit-agents, kit-mcp,
kit-platform-cloudflare, kit-ui, kit-sdk, kit-cli. A package imports only packages earlier in that
order, and never the app. No neutral package imports this one: that is what keeps the rest of the
kit portable.

## Folders

| Folder | What lives there |
|---|---|
| (root) | flat: one adapter per Platform capability, the Workflow and Durable Object classes |
| `internal/` | `internal/invocation.ts`: one Worker invocation outside a request (a cron tick, an inbound message) as kit-core's `Invocation`, with config and platform built once from the app's host and the execution context's `waitUntil` behind a tracker |
| `testing/` | the binding fakes the test kit builds on |

The root modules, one concept each:

| Module | What |
|---|---|
| `platform.ts` | `cloudflarePlatform(env, config)`: the app's Worker bindings mapped to kit-core's neutral `Platform`. Called by the app's `apps/web/src/kit.ts` once per invocation: cheap closures, no I/O, never cached. Every member is built here; each answers `null` without its binding |
| `database.ts` | the database handle for one invocation: the driver and URL `DATABASE_DRIVER` selects (kit-core's driver seam, `packages/kit-core/src/db/client.ts`), with the `HYPERDRIVE` binding as the `postgres` driver's connection string |
| `ai.ts` | `ModelRuntime` and `DocumentConverter` over the Workers AI binding (`AI`, the toml's `[ai]`): the only file that reads `AI` for the kit |
| `jobs.ts` | `JobsQueue` over the `JOBS_QUEUE` producer binding (the binding already has the neutral shape) |
| `queue.ts` | the Worker's `queue` entry: `queueHandler(host)` turns a `MessageBatch` into the neutral `JobBatch` and hands it to kit-core's `processJobsBatch`, with the config and platform built once for the batch |
| `scheduled.ts` | the Worker's `scheduled` entry: `scheduledHandler(host)` reads the cron expression and hands it to kit-core's `relayScheduled` (the relay, else `dispatchScheduled` here) |
| `dispatch.ts` | the relay (#389): `cloudflareDispatch`, the platform's `dispatch` over the `SELF` service binding (a `fetch` to the Worker's own entry, so the work is placed near the database), and `withInternalDispatch(host, fetch)`, which answers `POST /__internal/dispatch` before the app, admitting only `INTERNAL_DISPATCH_SECRET` on the relay's host, `DISPATCH_HOST` (`dispatch.internal`) |
| `email.ts` | the Worker's `email` entry: `emailHandler(host)` runs kit-core's `dispatchEmail` |
| `mailer.ts` | `Mailer` over Cloudflare Email Sending, the `EMAIL` `send_email` binding, declared only for `EMAIL_SENDER = "cloudflare"` (`docs/DEPLOY.md` § Email sender) |
| `storage.ts` | `StorageService` over R2: the kit's file store (`FILES`) and any other bucket by its binding name |
| `internal/sigv4.ts` | AWS Signature Version 4 query-string presigning for R2's AWS-compatible API, over Web Crypto, so an upload URL signs the headers that make it a limit |
| `internal/rate-limits.ts` | `RateLimiter` and `Locks` over the `RATE_LIMIT_KV` namespace |
| `public-site-switches.ts` | `PublicSiteSwitches` over `RATE_LIMIT_KV`: each unit's value under `public-site-switch:<unit id>`, a stored key format that never changes |
| `realtime.ts` | `RealtimeHub` over the `NOTIFICATIONS_HUB` Durable Object namespace: one hub object per tenant, typed RPC for every send and close, `fetch` for the `/ws` upgrade |
| `notifications-hub.ts` | the `NotificationsHub` Durable Object, as a class factory (`createNotificationsHub`) |
| `internal/hub-headers.ts` | the identity headers the upgrade carries to the hub: a leaf, so `realtime.ts` names them without loading the Durable Object class |
| `runs.ts` | `RunEngine` over the `AGENT_RUN_WORKFLOW` binding, and the deployment's version id over `CF_VERSION_METADATA` |
| `agent-run.ts` | `createAgentRunWorkflow(host)`: the class factory behind the ONE Workflow class (below) |
| `step.ts` | `cloudflareStep(step)`: a Workflows `WorkflowStep` as kit-core's neutral `Step`, for the agent run's class and for a plugin's own Workflow (kit-sdk's `workflowCtxOn`) |

`worker-runtime.d.ts` beside `src/` holds the Workers runtime types this package compiles against
(its `tsconfig.json` names it); no other kit package sees them.

## Public, kit-internal and private

Every module has one of three tiers, and its path shows which:

- **Public:** listed in `package.json` `exports` and not under an `internal/` folder. The app
  imports it by name, `@rocketflare/kit-platform-cloudflare/<subpath>`
  (`@rocketflare/kit-platform-cloudflare/platform`). The kit records every public name and its
  signature, and changes one only through a deprecation.
- **Kit-internal:** listed in `exports` under an `internal/` folder
  (`@rocketflare/kit-platform-cloudflare/testing/internal/bindings`). Another kit package (or the
  kit's test kit) may import it; an app or a plugin never does.
- **Private:** not listed in `exports`, so it does not resolve by name at all. Only this package's
  own files import it, by a relative path.

An app or a plugin imports public subpaths only. An import containing `/internal/` is wrong outside
the kit, and an import of a private module does not resolve. A plugin never imports this package:
it reaches the platform through `kit-sdk`'s context.

## How it works

The app's `apps/web/src/worker.ts` exports `{ fetch, queue, scheduled, email }` from this package's
handlers, and declares the two classes Cloudflare constructs. Each handler builds the app's config
and this package's `Platform` once for the invocation and hands them to kit-core's neutral
dispatcher. Kit code below never sees a binding.

**The agent run's Workflow** (`agent-run.ts`). `createAgentRunWorkflow(host)` (an `EnvHost &
CoreHost`) returns `class extends WorkflowEntrypoint<E, AgentRunParams>`, whose `run()` builds
`host.config(env)` and `host.platform(env, config)` ONCE and hands both, with `host.units` and an
opener over `host.database`, to kit-agents' `runAgentRun`, adapting the `WorkflowStep` with
`cloudflareStep`. The run itself (claim, `execute#N`, `resume#N`, finish, and every rule about
them) is kit-agents' (`packages/kit-agents/src/runtime/README.md`).
`apps/web/src/worker.ts` declares `export class AgentRunWorkflow extends
createAgentRunWorkflow(kit) {}`: a class, never `export const` (the generated binding type would
become `any`). It is bound as `AGENT_RUN_WORKFLOW` in BOTH tomls: `name` is account-scoped (one per
environment), while `binding` and `class_name` are identical, which the parity test enforces. The
starting side (`create`, `get` → `status` / `terminate` / `sendEvent`) is `platform.runs`
(`runs.ts`); kit code never reads the binding. A fact about Workflows goes in the adapter, a rule
about the run in the body. `pnpm dev` (the Worker inside Vite) runs instances locally; inspect deployed ones with
`pnpm --filter @rocketflare/web exec wrangler workflows instances describe <workflow name> <runId>`.

`NotificationsHub` is the same pattern: `export class NotificationsHub extends
createNotificationsHub<AppBindings>() {}`, a class declaration for the same reason.

## Where a new thing goes

- **A new Platform capability:** first a neutral interface in kit-core (`packages/kit-core/src/platform/types.ts`) with a
  conformance suite, then its adapter here as one file named for the capability, built in
  `platform.ts` and answering `null` without its binding. Its binding goes in BOTH tomls.
- **A new binding read:** only in this package, in the adapter that owns it; never in kit code
  elsewhere.
- **A new Worker entry or class:** a handler or class factory here, exported or declared in
  `apps/web/src/worker.ts`, with the class bound in both tomls.
- **A new binding fake for tests:** `testing/internal/`.

## Rules you must not break

- **Kit code never reads a binding.** Each adapter is the only reader of its binding (`AI`,
  `HYPERDRIVE`, `FILES`, `RATE_LIMIT_KV`, `NOTIFICATIONS_HUB`, `AGENT_RUN_WORKFLOW`, `EMAIL`,
  `JOBS_QUEUE`, `SELF`); kit code holds `platform.*`. The Cloudflare side of each capability is tested in
  this package's `tests/config/platform-*.test.ts` (`platform-runs.test.ts` for the Workflow
  binding, `platform-jobs.test.ts` for the queue); the source guards that the neutral side never
  names its binding read across the kit's packages, so they are the kit repository's own tests.
- **Every adapter keeps its interface's promise:** the conformance suites
  (`apps/web/tests/config/platform-*-conformance.test.ts`) run against both this package and the
  neutral fakes, and a guard in the kit repository's own tests keeps them honest.
- **Never import `cloudflare:workers` outside this package.** The run's body is neutral.
- **A class Cloudflare constructs is declared with `class … extends`**, never `export const`.
- **Two tomls, one shape:** bindings, class names, `compatibility_*`, `[limits]` and crons are
  identical in `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`; only account-scoped
  names differ (`packages/kit-testkit/checks/config/wrangler-parity.test.ts`).
- **No `waitUntil` inside a Workflow step:** await everything, including nudges.

## Testing it

The package's tests live in it, under `tests/<project>/`, and run in the package projects
(`pkg-*`, the counterparts of `api`, `ui`, `config`) over the test kit's fixture app
(`packages/kit-testkit/kit-app/`), never over the checkout's app. A test reaches its own package by a
relative path (its private modules included), another kit package by name (a public or
`internal/` entry, never a relative path out), the test kit by `@rocketflare/kit-testkit/…`, and
the fixture app by `@kit-app/<module>` (never `@/…`). `devDependencies` names the kit packages the tests import beyond the
package's own dependencies. In the kit repository, kit-only
tests hold that list and the import rule. The API tests need the test database (`pnpm test` starts it).

`tests/api/` (the hub, the queue and cron entries, SigV4 uploads) and `tests/config/`
(each platform member, the database URL). The conformance runners that hold the platform to each capability's suite
stay in the app (`apps/web/tests/config/platform-*-conformance.test.ts`), with the toml parity
guard.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app the
gate never runs them, an edited package's included: they ran when the kit released it
(`docs/CONCEPTS.md` §13.6). To run them in an app (after editing the package, or after an upgrade merged a release into the edit): `pnpm test --kit kit-platform-cloudflare api config packages/kit-platform-cloudflare/tests`
(`all` names every package).
`@rocketflare/kit-tools/gate/test-tiers` answers which packages run.

- The fakes: `testing/internal/bindings.ts` (`Cloudflare.Env`-shaped test bindings: in-memory KV, a
  404 assets fetcher, the test database for the selected driver, a recording queue, an in-memory
  R2 bucket, a recording Durable Object namespace) and `testing/internal/cloudflare-workers.ts`,
  the stub `apps/web/vitest.config.ts` aliases `cloudflare:workers` to, since tests run under Node,
  not workerd.
- The app's `agent-run-workflow.test.ts` declares the class over the app's `kit` (as `worker.ts` does),
  instantiates it with `createTestEnv()` and `createFakeWorkflowStep(options)` and asserts on the
  rows. The fake's `waitForEvent` is a recorder: `{ events?, onWait? }` in, `{ step, calls, waits,
  names, queueEvent }` out. `onWait` stands in for the answer route (write the answer, flip the
  row, return a payload); an empty queue with no `onWait` rejects the way the platform's timeout
  does, which is how the expiry path is driven. `names` is every step name in call order.
- kit-agents' `agent-run-engine.test.ts` drives the body through the seam itself: a neutral
  `RecordingRunEngine` as `platform.runs` that SERVES the body (`serve(body)`: each wake, or an
  `evict(id)`, runs it again from the top and a completed step answers its record, as Workflows
  replays), with an env with no Workflow binding: start, park, the answer's wake, finish; an
  eviction while parked; cancel; the 429 and 503 gates; the factory's once-per-`run()` platform; and
  the class over Workflows' replaying step (`workflowStepOf`).
- All of them: `pnpm test api config packages/kit-platform-cloudflare/tests`.
- One file: `pnpm test config apps/web/tests/config/platform-runs-conformance.test.ts`.
- The package alone: `pnpm --filter @rocketflare/kit-platform-cloudflare typecheck`.
- By hand: `pnpm dev` runs the queue consumer, cron, R2, Workflows and the Durable Object
  locally (`.claude/rules/kit/cloudflare.md`, "Local testing of the non-HTTP entry points").
