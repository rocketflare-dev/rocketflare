---
paths:
  - apps/web/src/api/**
  - apps/web/src/worker.ts
  - apps/web/src/config.ts
  - apps/web/src/kit-config/**
  - packages/shared/src/**
---

# API Patterns

`apps/web/src/api/index.ts` builds the Hono app and exports `app` only; `apps/web/src/worker.ts` is
the Worker entry (`export default { fetch, queue, scheduled, email }` + the DO/Workflow classes).
Keep the classes out of `api/index.ts` — it lets tests drive `app.request(req, env, ctx)` in Node.

## Read the nested doc before you touch…

- a middleware, the mount order, a body/CSP rule → `src/api/middleware/CLAUDE.md`; a route file
  or an endpoint's codes → `src/api/routes/CLAUDE.md`
- a service, realtime, visibility, feature flags → `src/api/services/CLAUDE.md`
- a model call, chat, a streaming route, ingest, retrieval → `src/api/services/ai/CLAUDE.md`
- agent runs, tools, interrupts, decisions → `src/api/services/agents/CLAUDE.md`; the Workflow
  class → `src/api/workflows/CLAUDE.md`; a job type or consumer → `src/api/queues/CLAUDE.md`
- knowledge facts, entity types, `/api/knowledge` → `src/api/services/knowledge/CLAUDE.md`
- anything a plugin contributes, or the analytics plugin → `apps/web/src/plugins/CLAUDE.md`
- the MCP server, its OAuth endpoints, connections → `src/api/services/mcp/CLAUDE.md`; writing a
  tool for chat, agents or MCP → `.claude/rules/kit/tools.md`

## Middleware order (do not reorder casually — each step needs what the earlier ones set)

1. `app.onError(errorHandler)` / `app.notFound` — every later failure, config validation included,
   gets the JSON envelope; then `/cdn-cgi/*` → bare 404 before the logger
2. `requestIdMiddleware` + `requestLogger` (hono-pino) — a request id for everything after
3. `configMiddleware(kit.config)` — the app's loader over `c.env`; everything below reads `c.get('config')`, **never
   `c.env` for config**; then `platformMiddleware(c => kit.platform(c.env, c.get('config')))` —
   the request's `Platform` (`src/platform/types.ts`), read with `platformOf(c)`
4. `securityHeaders` — **returns a 101 untouched**; the `embeddable` opt-in is for a route that has
   PROVED the content type, never a path allowlist (a plugin route: `ctx.embeddable(type)`)
5. `apiBodyLimit` (1 MB) on `/api/*`, `jsonBodyLimit` on `/auth/*`, `/mcp`, `/oauth/*` and each plugin `apiPrefixes`
   entry outside `/api` — a file is an upload TARGET of `/api/uploads`, never a route taking the
   bytes; what lifts the cap: the Worker's own upload URL `/api/upload-content/:id` (no R2 key
   pair; the largest target in development, 10 MB deployed), a plugin's DEPRECATED `uploadPaths`
   (10 MB + 64 KB, non-JSON) and `uploadLimits` (one exact path, ≤ 50 MiB); a plugin public mount's
   `bodyLimitBytes` replaces it beneath its prefix
6. `cors` (before CSRF so preflights are answered; **bypassed for `Upgrade: websocket` and for
   `/mcp`, `/oauth/token`, `/oauth/revoke` and the OAuth `.well-known` documents**, which answer
   their own: any origin, no credentials) → `csrf`
   (cookie-only, no DB)
7. `databaseMiddleware(open)` — one client per request from `kit.database`, closed in `waitUntil`
   after everything the request deferred has settled
8. `tracerMiddleware` on `/api/*` and `/mcp` — the request's span recorder, flushed after the handler
9. Mounts, in order: `/api/health|ready` → `/auth` → `/api/identity` (signed events, no session) →
   `/api/invite` → `/mcp` (no `authMiddleware`: an OAuth access token is its only credential,
   resolved by the route; `routes/mcp.ts`) → `/oauth` and `/.well-known` (the authorization server:
   no `authMiddleware`, each step resolves what it needs — the cookie at authorize/consent, the
   form at token/revoke; `routes/oauth.ts`) → `/api/admin/*` behind `globalAdminMiddleware` → `/ws` (no `authMiddleware`; the
   route resolves the cookie) → plugin `publicMounts` under `/api/hooks/<id>` (no auth, per-IP rate
   limit) → the mount table, each entry with `authMiddleware` → **plugin authed mounts, last** (Hono
   matches in registration order, so a plugin can never shadow a kit prefix). A plugin claiming
   `/mcp`, `/oauth` or `/.well-known/oauth-*` stops the app at load (`assertNoReservedPluginPaths`)
10. `app.all('*')` ASSETS catch-all, with a JSON 404 for `/api|/auth|/ws|/mcp|/oauth`, the three OAuth discovery documents and every `API_PREFIXES`
    entry (an unauthenticated `/cubejs-api/*` is a 401 envelope, never `index.html`)

**Auth is per mount, not global**: the public surface stays enumerable and small. A new authed
router is a `['/api/x', xRouter]` entry in the mount table — never auth inside a route file.

## Routes are thin

- `createRouter()` (`utils/routes/router.ts`) — never `new Hono()` bare; no `declare module 'hono'`
- **A security check never lives in a route**: routes are scaffold an app may rewrite. The sign-in
  flows are `src/api/auth/` (`oauth-sign-in`, `magic-link-sign-in`, `cli-login`, `dev-login`,
  `session-actions`): a route reads the request, hands the flow narrow arguments (`{ db, config,
  logger, sso }`, `cookieJar(c)`, the headers, `() => resolveCookieAuth(c)`) and applies the
  `AuthRedirect` it answers. Nothing outside `routes/` imports from a route file — tests included
- Validate with `validate('json'|'query'|'param', schema)` (`utils/routes/validate.ts`) over a
  schema from `@rocketflare/shared/<module>` — never `zValidator` directly; a bad input is the
  shared 400
- `const { db, tenantId, user, cfg, logger, defer, realtime, tracer } = withAuthAndDb(c)` is the
  **only** way to read auth in a route (`withAuth(c)` is the tenant-free variant). Never
  `c.get('auth'|'session'|'db'|'tracer')` by hand. A capability a service needs is passed from the
  route as an argument: the queue as `jobs: platformOf(c).jobs` (`middleware/platform.ts`; `null`
  without `JOBS_QUEUE`, so the service's `enqueueJob` throws `JobsQueueNotConfiguredError`); the
  bindings not on the platform yet (`FILES`, `AI`, `AGENT_RUN_WORKFLOW`) from `c.env`
- Authorise with `guardPermission(c, action, subject)` (`middleware/permissions.ts`; `can(c, …)` to
  branch) — or, better, not in the route at all: **a service a route calls asserts its own CASL
  action from the `ability` it is passed (`assertCan(auth.ability, action, subject)`,
  `utils/core/ability.ts`, the same 403), and the route passes `auth` and guards nothing**, so a
  rewritten route cannot drop the check. Such a service takes a raw path id and checks it with
  `requireUuid` AFTER the ability, keeping the 403-before-404 order (`routes/agents.ts`, `ai-documents.ts`, `ai-config.ts`, `files.ts`, `groups.ts`, `domain-grants.ts`, `keys.ts`, `members.ts`, `invitations.ts`, `tenant.ts` and `admin.ts` are the models — the admin services assert the global-admin flag themselves, `assertGlobalAdmin`; an effect from a HIGHER layer — the agents audit writer — is passed in like `defer`). Owner-only actions use `guardOwner(c)` / `isOwnerLevel(auth)` — an explicit
  `role === 'owner'`, never `manage Tenant`
- Throw typed errors from `utils/core/errors.ts`; never `c.json({ error }, 4xx)` by hand. The
  envelope is `{ error, statusCode, code?, details? }`, owned by `middleware/error-handler.ts`
- Lists: `paginationQuerySchema` → `{ items, pagination: { page, pageSize, total, totalPages } }`
  (`@rocketflare/shared/pagination`); success bodies are bare domain objects
- `TENANCY_MODE=single`: multi-tenant-only operations (`create-org`, `delete-org`, `/select-tenant`,
  `/admin/tenants` list) call `requireMultiTenant` (`utils/core/tenancy.ts`, in the service when
  there is one) → 404 `tenancy_mode_single`; don't inline it
- `uuidParam(c, 'id')` for a `:id` — a non-UUID is a 404, never a DB error
- The app's units and contracts: `unitsOf(c)` for a service reading the units alone,
  `contractsOf(c)` for one reading the contracts alone, and `hostOf(c)` (`middleware/host.ts`)
  for one reading both — it takes one `host: HostSlice<K>` (`platform/host.ts`), never the two
  as separate parameters; a deps object spreads it (`{ db, ...hostOf(c) }`)
- **Feature flags gate at the MOUNT, and never through CASL.** `requireFeature('x')` is the optional
  third element of a mount entry (`['/api/thing', thingRouter, requireFeature('thing')]`) → **404
  `feature_disabled`** (a 403 confirms it exists). Never `access Feature:x` — a global admin's
  `manage all` satisfies it. **The nav is not the only door**: a surface with no nav entry, and
  above all a hook that CREATES rows, gates on `features` itself. A service behind a gated mount checks the
  flag again BEFORE its CASL action (`hasFeature(auth.features, …)` → the same 404:
  `knowledge/facts-admin.ts`, `mcp/admin.ts`), so a remounted router exposes nothing

## Tenancy and visibility

- Every domain query filters by `tenantId` from the auth context — never from the body or query
  (`.claude/rules/kit/database.md`)
- **Row VISIBILITY is a predicate too.** `accessScopeOf(auth)` → `visibleDocuments(scope)`
  (`services/ai/document-visibility.ts`, or a resource's registry predicate) is **ANDed with the tenant predicate and never replaces it**, and a
  hidden row answers the SAME 404 as an absent one. Never a CASL condition (the role matrix's
  conditions on runs, documents and files are `permissions/CLAUDE.md`'s); never a new
  `if (kind === …)` branch — a restrictable resource is a `visibilityResources(units)` entry
  (drizzle gotchas: `src/api/services/CLAUDE.md`)

## Contracts live in `packages/shared` (`@rocketflare/shared`)

A new or changed surface starts as a zod schema in `packages/shared/src/<module>.ts`, imported as
`@rocketflare/shared/<module>` by the route (`validate()`), the UI (`api.get(..., { schema })`) and
the CLI (`apps/cli/src/api.ts`): schema → route → CLI command. Never a response type in a route
file. `packages/shared` is **private** and never imports `apps/web` or `apps/cli`.

**A route a sealed client calls has a route contract** (`packages/shared/src/routes/<area>.ts`,
`defineRoute`), and its conformance suite (`apps/web/tests/kit/conformance/routes/<area>.ts`) holds
the route to it: the answer parses, each declared error has its status and code, a signed-in route
refuses no credentials. The route keeps its own path string; adopting the contract is two lines:
`validate('query', listMembersRoute.query)` and `c.json(body satisfies RouteResponse<typeof
listMembersRoute>)`. Changing what a contracted route answers changes the contract (and its row in
`docs/ledger/kit-contracts.json`) or fails the suite.

## Streaming routes

Streams speak AG-UI through `services/ai/chat-turn.ts` (write: chat) or
`services/agents/run-stream.ts` (read: a run's tail) — rules in those directories' CLAUDE.md. Two
hold for any stream: everything that can fail (resolve, authorise, validate, writes) happens as JSON
**before** the first frame; inside the stream use `streamDatabase(c)` for every write, await it and
the tracer flush, and close it in `finally` — the request's `db` closes in `waitUntil` once the
Response is returned, and there is no `defer` after it. **Never `streamSSE`.**

## Background work: a route enqueues, never runs

| Work | Use |
|---|---|
| fire-and-forget, < 30 s | `enqueueJob` / `enqueueJobs` (`services/jobs.ts`) over `platformOf(c).jobs` — in a job, `ctx.platform.jobs` |
| multi-step, retries, minutes+ | `AGENT_RUN_WORKFLOW` via `enqueueRun` — never an agent's `run()` |
| periodic | `[triggers] crons` → a unit's `scheduledTasks`, dispatched over `kit.units` (`api/scheduled.ts`) |

- Cron: each task try/caught, one DB client per run. A plugin declares the TASK, the kit's tomls
  the EXPRESSION — a task under an expression no toml carries never runs
- Missing `JOBS_QUEUE` → `JobsQueueNotConfiguredError`, never a silent inline fallback. The
  **magic-link email stays inline** — a person is waiting on it
- A job is enqueued AS someone: after auth, `platformOf(c).jobs` stamps every envelope with the
  request's person, and the consumer re-derives their access when it runs (refusing the job of one
  who lost it — `LOST_ACCESS_POLICY`, `services/job-actor.ts`). So enqueue through
  `platformOf(c).jobs` (or a context's `enqueue`), never a platform captured before auth, and never
  set `actor` on an envelope yourself (`src/api/queues/CLAUDE.md`)
- A record names who acted: `recordActivityAs(db, input, auth.actor)` (`@/plugins/api`; the older
  `recordActivity` records no actor), `recordAudit({ …, actor })`. A service takes the actor from
  the context it is handed (`auth.actor`, `ctx.actor`), never rebuilds one
  (`src/api/services/CLAUDE.md`)
- Side effects that can outlive the response (email, activity, tracing flush, DO nudge, `sql.end()`)
  go through `c.executionCtx.waitUntil` — `defer()` from `withAuth` in a route — never awaited
  inline and never dropped. Concurrency is a DB claim row, never a `Map`

## Realtime, AI, services and config

- Routes never touch the hub: `services/realtime.ts` is the **only** caller, through the
  `Realtime` (`{ defer, hub }`, `hub` = `platformOf(c).realtime`). A route hands `realtime` to the service, which nudges **after** the transaction commits — "DB is the
  truth, WebSocket is a nudge"

- Feature code never imports an AI SDK, reads `ai_configs` / `agent_models` or decrypts a key —
  `services/ai/resolve.ts` is the only seam; 503 `ai_not_configured` is thrown before any row is
  written or any stream opens. **Never log or return a credential** (`hasCredential`,
  `redactSecrets`). A prompt is a registry entry (the kit's in `CORE_PROMPT_REGISTRY`, an agent's or a unit's in its
  unit's `prompts`), never a string in a route
- Services are plain modules `(db, cfg, logger, …args)` — dependencies are passed, never read from
  `c.env`, `process.env` or a module-level `config` (`src/api/services/CLAUDE.md`)
- `apps/web/src/config.ts` composes the packages' config slices (`kit-config/core.ts`,
  `services/{ai,agents,mcp}/config.ts`), the app's own `appConfig` and the units' `config` shapes
  into one schema over `Cloudflare.Env`; `loadConfig(env)` (`kit.config`) is memoised per env
  object, called at the top of `fetch`, `queue` and `scheduled`. A new kit var goes in the slice of
  the lowest package that reads it; an app's own in `appConfig`. Kit code types config as
  `AppConfig` from `kit-config/registry.ts` and never imports `src/config.ts`. `APP_ENV` is the environment
  discriminator — `NODE_ENV` exists only in test scripts
- **Module-evaluation order is the trap the type system cannot see.** A module that read the
  plugin barrel at module scope would, in a cycle, leave one side `undefined` — a crash at import,
  not a compile error. So nothing reads the units list at import: `api/index.ts` builds the app
  from `kit.units` on its first request (`createApp(units)`), every reader takes the list as a
  required argument (`unitsOf(c)`, `ctx.units`), and an `undefined` entry fails at the read as
  `UnitListError` naming the list and position (`tests/config/units-import-order.test.ts`). A
  registry a plugin's code imports back is a FUNCTION over the list (`visibilityResources(units)`), and a
  value a plugin needs moves to a leaf (`services/access-sql.ts`) and is re-exported. `@/plugins/api`
  itself reaches the barrel only through the modules `tests/config/plugin-api-load-order.test.ts`
  allows, after `http.ts` and `ai.ts` — or a second plugin evaluates mid-cycle and finds
  `createRouter` undefined (why the pure RRF helpers live in `services/ai/fusion.ts`)

## Workers runtime

- **`process.env` is forbidden in `apps/web/src/`** — bindings are on `c.env`, config on
  `c.get('config')`
- `nodejs_compat` is on, but the request path stays free of Node-only APIs: no `pg`, `ws`,
  `node:fs`, `node:child_process`, `pg-boss`, `@opentelemetry/sdk-node`. `Buffer`,
  `AsyncLocalStorage` and `node:crypto` hashing work, but prefer WebCrypto / `TextEncoder`
- `pnpm web build:api` (dry-run bundle) catches what `tsc` cannot — `.claude/rules/kit/cloudflare.md`
