---
paths:
  - apps/web/src/api/**
  - apps/web/src/*/server/**
  - apps/web/src/worker.ts
  - apps/web/src/config.ts
  - packages/kit-core/src/**
  - packages/kit-ai/src/**
  - packages/kit-agents/src/**
  - packages/kit-mcp/src/**
  - packages/kit-sdk/src/**
  - packages/kit-contracts/src/**
  - packages/shared/src/**
---

# API Patterns

`apps/web/src/api/index.ts` builds the Hono app and exports `app` only; `apps/web/src/worker.ts` is
the Worker entry (`export default { fetch, queue, scheduled, email }` + the DO/Workflow classes).
Keep the classes out of `apps/web/src/api/index.ts`: that lets tests drive `app.request(req, env, ctx)` in Node.

## Read the package guide before you touch…

The server code is in the kit packages; each has a `README.md` (loaded with its files) and area
guides beside the code they describe.

- a middleware, the mount order, a body/CSP rule → `packages/kit-core/src/http/middleware/README.md`
- a service, the organisation, realtime, feature flags → `packages/kit-core/README.md`; roles,
  abilities, row visibility → `packages/kit-core/src/permissions/README.md`; a job type, the
  consumer or cron → `packages/kit-core/src/jobs/README.md`; tables and queries →
  `packages/kit-core/src/db/README.md`
- a model call, chat, a streaming route, ingest, retrieval → `packages/kit-ai/README.md` and its
  area guides (`packages/kit-ai/src/models/README.md`, `packages/kit-ai/src/knowledge/README.md`)
- agent runs, tools, interrupts, decisions → `packages/kit-agents/README.md`,
  `packages/kit-agents/src/runtime/README.md`, `packages/kit-agents/src/runs/README.md`; the
  Workflow class → `packages/kit-platform-cloudflare/README.md`
- knowledge facts, entity types, `/api/knowledge` → `packages/kit-ai/src/knowledge/facts/README.md`
- anything a plugin contributes, or the analytics plugin → `apps/web/src/plugins/KIT.md`
- the MCP server, its OAuth endpoints, connections → `packages/kit-mcp/README.md`; writing a tool
  for chat, agents or MCP → `.claude/rules/kit/tools.md`

## Middleware order (do not reorder casually — each step needs what the earlier ones set)

1. `app.onError(errorHandler)` / `app.notFound` — every later failure, config validation included,
   gets the JSON envelope; then `/cdn-cgi/*` → bare 404 before the logger
2. `requestIdMiddleware` + `requestLogger` (hono-pino) — a request id for everything after
3. `configMiddleware(kit.config)` — the app's loader over `c.env`; everything below reads `c.get('config')`, **never
   `c.env` for config**; then `platformMiddleware(c => kit.platform(c.env, c.get('config')))` —
   the request's `Platform` (`packages/kit-core/src/platform/types.ts`), read with `platformOf(c)`
4. `securityHeaders` — **returns a 101 untouched**; the `embeddable` opt-in is for a route that has
   PROVED the content type, never a path allowlist (a plugin route: `ctx.embeddable(type)`)
5. `apiBodyLimit` (1 MB) on `/api/*`, `jsonBodyLimit` on `/auth/*`, `/mcp`, `/oauth/*` and each plugin `apiPrefixes`
   entry outside `/api` — a file is an upload TARGET of `/api/uploads`, never a route taking the
   bytes; what lifts the cap: the Worker's own upload URL `/api/upload-content/:id` (no R2 key
   pair; the largest target in development, 10 MB deployed); a plugin public mount's
   `bodyLimitBytes` replaces it beneath its prefix
6. `cors` (before CSRF so preflights are answered; **bypassed for `Upgrade: websocket` and for
   `/mcp`, `/oauth/token`, `/oauth/revoke` and the OAuth `.well-known` documents**, which answer
   their own: any origin, no credentials) → `csrf`
   (cookie-only, no DB)
7. `databaseMiddleware(open)` — one client per request from `kit.database`, closed in `waitUntil`
   after everything the request deferred has settled
8. `tracerMiddleware` on `/api/*` and `/mcp` — the request's span recorder, flushed after the handler
9. Mounts, in registration order (`apps/web/src/api/index.ts`). **Without `authMiddleware`**, each
   proving the caller its own way: `/api/health|ready`; `/auth`; `/api/identity` (the signed
   identity events, `IDENTITY_WEBHOOK_SECRET`); `/api/invite` (the accept needs a cookie); the
   local upload URL; `/mcp`, `/oauth` and `/.well-known` (OAuth only, `packages/kit-mcp/`);
   `/api/admin/*` (`globalAdminMiddleware`); `/ws` (resolves the cookie: a browser cannot set
   headers on an upgrade); unit `publicMounts` under `/api/hooks/<id>` and each public outside
   mount (per-IP rate limit, the handler proves the caller before it touches a row). **Every other
   entry gets `authMiddleware`**: the mount table, then unit authed mounts and
   authed outside mounts, last (Hono matches in registration order, so a unit can never shadow a
   kit prefix). An outside mount (`outsideMounts`: an exact path below `/api` another party
   fixes, with a reason) overlapping a kit route (read from the routes of the app built over the kit's units alone, `kitApiPrefixes`), another unit's prefix or
   another outside path stops the app at load (`assertOutsideMounts`). A plugin claiming `/mcp`, `/oauth` or
   `/.well-known/oauth-*` stops the app at load (`assertNoReservedPluginPaths`)
10. `app.all('*')` ASSETS catch-all, with a JSON 404 for `/api|/auth|/ws|/mcp|/oauth`, the three OAuth discovery documents and every `API_PREFIXES`
    entry (an unauthenticated `/cubejs-api/*` is a 401 envelope, never `index.html`)

**Auth is per mount, not global**: the public surface stays enumerable and small. A new authed
router is a `['/api/x', xRouter]` entry in the mount table — never auth inside a route file.

## Routes are thin

- `createRouter()` (`packages/kit-core/src/http/router.ts`; a domain or a plugin takes it from `@rocketflare/kit-sdk/http`) — never `new Hono()` bare; no `declare module 'hono'`
- **A security check never lives in a route**: routes are scaffold an app may rewrite. The sign-in flows are `packages/kit-core/src/identity/sign-in/` (`oauth-sign-in`, `magic-link-sign-in`, `cli-login`, `dev-login`, and `identity/sessions/session-actions`): a route reads the request, hands the flow narrow arguments (`{ db, config,
  logger, sso }`, `cookieJar(c)`, the headers, `() => resolveCookieAuth(c)`) and applies the
  `AuthRedirect` it answers. Nothing outside `apps/web/src/api/routes/` imports from a route file, tests included
- **A sign-in path asks the SSO policy before it admits anyone.** The route binds `sso` and hands it
  to the flow, which checks every address the sign-in involves (`ssoAllows`,
  `packages/kit-core/src/identity/sign-in/sso-policy.ts`). A new sign-in path that skips it breaks
  every tenant's SSO requirement
- Validate with `validate('json'|'query'|'param', schema)` (`packages/kit-core/src/http/validate.ts`) over a schema from the contracts (`@rocketflare/kit-contracts`, or the app's `packages/shared/src/`); never `zValidator` directly; a bad input is the
  shared 400 `validation_failed`, its `error` naming the failing fields (`Invalid json: name: …`)
  and `details` the zod issues. An app whose screens show the message as it comes may opt into
  `VALIDATION_MESSAGES: 'fields'` in `coreConfig({ … })` (`1 field is not valid — Email: …`);
  a plugin's test asserts the `code` and `details`, not the wording, which the app chooses
- **A domain's or a plugin's route reads everything through `requestCtx(c)`**
  (`@rocketflare/kit-sdk/http`): the auth, `db`, `guard`, `uuid`, `defer`, `enqueue`, `nudge`,
  `emit` and the typed errors. Never `c.get('auth'|'session'|'db'|'tracer')` by hand:

  ```ts
  router.post('/things', validate('json', createThingSchema), async c => {
    const ctx = requestCtx(c)
    ctx.guard('create', THING_SUBJECT)
    const row = await createThing(ctx.db, ctx.tenantId, ctx.valid<CreateThing>('json'))
    ctx.defer(() => recordActivityAs(ctx.db, { tenantId: ctx.tenantId, userId: ctx.userId, type: 'thing.created', subjectType: THING_SUBJECT, subjectId: row.id }, ctx.actor))
    ctx.nudge(THING_ENTITY, row.id)
    return c.json(row, 201)
  })
  ```

  The kit's own routes (`apps/web/src/api/routes/`) use the kit-internal form, `withAuthAndDb(c)`
  and `guardPermission(c, …)`. Either way a capability a service needs is passed from the route
  as an argument (the queue as `platformOf(c).jobs`, `null` without `JOBS_QUEUE`, so `enqueueJob`
  throws `JobsQueueNotConfiguredError`), never read inside the service
- **Better: authorise in the service, not the route.** A service a route calls asserts its own
  CASL action from the `ability` it is passed (`assertCan`, the same 403), and the route passes
  `auth` and guards nothing, so a rewritten route cannot drop the check. Such a service takes a
  raw path id and checks it with `requireUuid` AFTER the ability, keeping the 403-before-404 order
  (`apps/web/src/api/routes/agents.ts` is the model). Owner-only actions are an explicit
  `role === 'owner'` (`guardOwner(c)` / `isOwnerLevel(auth)`), never `manage Tenant`
- Throw typed errors from `packages/kit-core/src/http/errors.ts`; never `c.json({ error }, 4xx)` by hand. The
  envelope is `{ error, statusCode, code?, details? }`, owned by `packages/kit-core/src/http/middleware/error-handler.ts`
- Lists: `paginationQuerySchema` → `{ items, pagination: { page, pageSize, total, totalPages } }`
  (`@rocketflare/kit-contracts/pagination`); success bodies are bare domain objects
- `TENANCY_MODE=single`: multi-tenant-only operations (`create-org`, `delete-org`, `/select-tenant`)
  call `requireMultiTenant` (`packages/kit-core/src/org/tenancy.ts`, in the service when
  there is one) → 404 `tenancy_mode_single`; don't inline it. Its route contract declares
  `MULTI_TENANT_ONLY` in `errors`, which the route conformance suite expects in a single-mode app
- `uuidParam(c, 'id')` for a `:id` — a non-UUID is a 404, never a DB error
- A unit's own rate limit is route middleware, `rateLimit({ name, limit, window, key? })`
  (`@rocketflare/kit-sdk/http`): `window` in seconds, counted per person (per IP
  on a public mount) unless `key(c)` says otherwise, in a bucket `rl:unit:<unitId>:<name>:…` no
  kit limit or other unit shares → 429 `rate_limited` with `Retry-After`; a no-op without a limiter
- The app's units and contracts: `unitsOf(c)` for a service reading the units alone,
  `contractsOf(c)` for one reading the contracts alone, and `hostOf(c)` (`packages/kit-core/src/http/middleware/host.ts`)
  for one reading both — it takes one `host: HostSlice<K>` (`packages/kit-core/src/platform/host.ts`), never the two
  as separate parameters; a deps object spreads it (`{ db, ...hostOf(c) }`)
- **Feature flags gate at the MOUNT, and never through CASL.** `requireFeature('x')` is the optional
  third element of a mount entry (`['/api/thing', thingRouter, requireFeature('thing')]`) → **404
  `feature_disabled`** (a 403 confirms it exists); a session with no organisation gets 403
  `no_tenant` there like any tenant route, unless the deployment does not ship the feature. Never `access Feature:x` — a global admin's
  `manage all` satisfies it. **The nav is not the only door**: a surface with no nav entry, and
  above all a hook that CREATES rows, gates on `features` itself. A service behind a gated mount checks the
  flag again BEFORE its CASL action (`hasFeature(auth, …)` from `@rocketflare/kit-sdk/auth` → the same 404:
  kit-ai's `packages/kit-ai/src/knowledge/facts/facts-admin.ts`, kit-mcp's `packages/kit-mcp/src/admin.ts`), so a remounted router exposes nothing

## Tenancy and visibility

- Every domain query filters by `tenantId` from the auth context — never from the body or query
  (`.claude/rules/kit/database.md`)
- **Row VISIBILITY is a predicate too.** `accessScopeOf(auth)` → `visibleDocuments(scope)` (`packages/kit-ai/src/knowledge/documents/document-visibility.ts`, or a resource's registry predicate) is **ANDed with the tenant predicate and never replaces it**, and a
  hidden row answers the SAME 404 as an absent one. Never a CASL condition (the role matrix's
  conditions on runs, documents and files are `packages/kit-core/src/permissions/README.md`'s); never a new
  `if (kind === …)` branch — a restrictable resource is a `visibilityResources(units)` entry
  (drizzle gotchas: the same guide, "Row visibility")

## Contracts come first

A new or changed surface starts as a zod schema: the kit's in `@rocketflare/kit-contracts`
(`packages/kit-contracts/src/`), an app's own in `packages/shared/src/` (a domain's under
`packages/shared/src/<domain>/`), imported by the route (`validate()`), the UI (`api.get(..., {
schema })`) and the CLI (the one fetch site is `packages/kit-cli/src/api.ts`): schema → route → CLI
command. Never a response type in a route file. `packages/shared` is **private** and never imports
`apps/web` or `apps/cli`.

**A route a kit client calls has a route contract** (`packages/kit-contracts/src/routes/<area>.ts`, `defineRoute`), and its conformance suite (`packages/kit-testkit/src/conformance/routes/<area>.ts`) holds
the route to it: the answer parses, each declared error has its status and code, a signed-in route
refuses no credentials. The route keeps its own path string; adopting the contract is two lines:
`validate('query', listMembersRoute.query)` and `c.json(body satisfies RouteResponse<typeof
listMembersRoute>)`. Changing what a contracted route answers changes the contract or fails the suite.

## Streaming routes

Streams speak AG-UI through kit-ai's `packages/kit-ai/src/chat/chat-turn.ts` (write: chat) or
kit-agents' `packages/kit-agents/src/runs/run-stream.ts` (read: a run's tail); rules in those
packages' guides. Two
hold for any stream: everything that can fail (resolve, authorise, validate, writes) happens as JSON
**before** the first frame; inside the stream use `streamDatabase(c)` for every write, await it and
the tracer flush, and close it in `finally` — the request's `db` closes in `waitUntil` once the
Response is returned, and there is no `defer` after it. **Never `streamSSE`.**

## Background work: a route enqueues, never runs

| Work | Use |
|---|---|
| fire-and-forget, < 30 s | `enqueueJob` / `enqueueJobs` (`packages/kit-core/src/jobs/internal/producer.ts`) over `platformOf(c).jobs` — in a job, `ctx.platform.jobs` |
| multi-step, retries, minutes+ | `AGENT_RUN_WORKFLOW` via `enqueueRun` — never an agent's `run()` |
| periodic | `[triggers] crons` → a unit's `scheduledTasks`, dispatched over `kit.units` (`packages/kit-core/src/jobs/internal/scheduled.ts`) |

- Cron: each task try/caught, one DB client per run. A plugin declares the TASK, the kit's tomls
  the EXPRESSION — a task under an expression no toml carries never runs. A task behind a feature
  flag names it (`perTenantTask(name, fn, { feature })`, or `feature` on an `allTenants` task):
  the kit skips the organisations where it is off, and the whole task where the deployment does
  not ship it; never check the flag per organisation in the task
- Missing `JOBS_QUEUE` → `JobsQueueNotConfiguredError`, never a silent inline fallback. The
  **magic-link email stays inline** — a person is waiting on it
- A job is enqueued AS someone: after auth, `platformOf(c).jobs` stamps every envelope with the
  request's person, and the consumer re-derives their access when it runs (refusing the job of one
  who lost it — `LOST_ACCESS_POLICY`, `packages/kit-core/src/jobs/internal/job-actor.ts`). So enqueue through
  `platformOf(c).jobs` (or a context's `enqueue`), never a platform captured before auth, and never
  set `actor` on an envelope yourself (`packages/kit-core/src/jobs/README.md`)
- A record names who acted: `recordActivityAs(db, input, auth.actor)` (`@rocketflare/kit-sdk/events`),
  `recordAudit({ …, actor })`. A service takes the actor from
  the context it is handed (`auth.actor`, `ctx.actor`), never rebuilds one
  (`packages/kit-core/README.md`, "Entry points a route calls")
- Side effects that can outlive the response (email, activity, tracing flush, DO nudge, `sql.end()`)
  go through `c.executionCtx.waitUntil` — `defer()` from `withAuth` in a route — never awaited
  inline and never dropped. Concurrency is a DB claim row, never a `Map`

## Reads in an invocation

- **A fact every invocation reads goes through the invocation cache** (tenant status, unit
  settings, feature flags, the AI resolution): kit code reads it through kit-core's
  `db/internal/request-memo.ts`, a domain or a plugin through `rememberForRequest` /
  `forgetForRequest` from `@rocketflare/kit-sdk/db`. The key starts with the tenant id, every write
  to the fact forgets it, and it is never a module-level `Map` (`docs/CONCEPTS.md` §1, "The
  invocation cache"; `org/internal/tenant-status.ts` is the shape).
- **Reads that do not depend on each other start together** (`Promise.all`), above all before a
  model call, in a step's prelude and in middleware, and are judged in their gates' order after
  (`enqueueRun` in kit-agents' `runs/internal/runs.ts`). A gate that throws its own refusal goes
  through kit-core's `inOrder` (the first rejection in list order wins) and a read
  awaited later, or never, through `started` (`db/internal/in-order.ts`). Prove it with the test
  kit's `roundTrips` (`fixtures/statements`), never a timing.
- **No query per row in a loop**: group the ids and read each table once with `IN (…)`.

## Realtime, AI, services and config

- Routes never touch the hub: `packages/kit-core/src/realtime/internal/realtime.ts` is the **only** caller, through the
  `Realtime` (`{ defer, hub }`, `hub` = `platformOf(c).realtime`). A route hands `realtime` to the service, which nudges **after** the transaction commits — "DB is the
  truth, WebSocket is a nudge"

- Feature code never imports an AI SDK, reads `ai_configs` / `agent_models` or decrypts a key —
  kit-ai's `packages/kit-ai/src/models/internal/resolve.ts` is the only seam; 503 `ai_not_configured` is thrown before any row is
  written or any stream opens. **Never log or return a credential** (`hasCredential`,
  `redactSecrets`). A prompt is a registry entry (the kit's in `CORE_PROMPT_REGISTRY`, an agent's or a unit's in its
  unit's `prompts`), never a string in a route. The app's own text for a kit prompt, or text
  appended to prompts, is `src/app-prompts.ts` (`AppPrompts`: `defaults`, `appendix`), never an
  edit to `CORE_PROMPT_REGISTRY`
- Services are plain modules `(db, cfg, logger, …args)` — dependencies are passed, never read from
  `c.env`, `process.env` or a module-level `config` (`packages/kit-core/README.md`, "A service's
  shape")
- `apps/web/src/config.ts` composes the packages' config slices (each package's `config.ts`:
  `packages/kit-core/src/config.ts`, `packages/kit-ai/src/config.ts`, and kit-agents' and kit-mcp's), the app's own `appConfig` and the units' `config` shapes
  into one schema over `Cloudflare.Env`; `loadConfig(env)` (`kit.config`) is memoised per env
  object, called at the top of `fetch`, `queue` and `scheduled`. A new kit var goes in the slice of
  the lowest package that reads it; an app's own in `appConfig`. Kit code types config as
  `AppConfig` from `packages/kit-core/src/config/registry.ts` (or its package's slice) and never imports
  `apps/web/src/config.ts`. `APP_ENV` is the environment
  discriminator — `NODE_ENV` exists only in test scripts
- **Module-evaluation order is the trap the type system cannot see.** A module that read the
  plugin barrel at module scope would, in a cycle, leave one side `undefined` — a crash at import,
  not a compile error. A plugin or a domain imports kit packages only, never the app's assembly, so
  nothing it imports reaches back for the unit list: `apps/web/src/units/server.ts` joins the list
  once, at import, and `src/kit.ts` holds it. An `undefined` entry fails at that join as
  `UnitListError` naming the list and position (`packages/kit-core/tests/config/units-import-order.test.ts`).
  No kit module reads a unit list at import: every reader takes the list as a required argument
  (`unitsOf(c)`, `ctx.units`), and a registry a unit's code imports back is a FUNCTION over the
  list (`visibilityResources(units)`)

## Workers runtime

- **`process.env` is forbidden in `apps/web/src/` and in every kit package's server code** — bindings are on `c.env`, config on
  `c.get('config')`
- `nodejs_compat` is on, but the request path stays free of Node-only APIs: no `pg`, `ws`,
  `node:fs`, `node:child_process`, `pg-boss`, `@opentelemetry/sdk-node`. `Buffer`,
  `AsyncLocalStorage` and `node:crypto` hashing work, but prefer WebCrypto / `TextEncoder`
- `pnpm web build` (ending in a dry-run `wrangler deploy`) catches what `tsc` cannot — `.claude/rules/kit/cloudflare.md`
