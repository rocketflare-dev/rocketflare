---
paths:
  - apps/web/src/plugins/*/server.ts
  - apps/web/src/plugins/*/api/**
  - packages/plugin-*/src/**
---

# A plugin's server slots (`ServerPlugin`)

The server half of the plugin seam (`apps/web/src/plugins/KIT.md` holds the rest: the barrels,
the boundaries, namespacing, skills and tests; `.claude/rules/kit/plugin-ui.md` the browser half).
Paths below are under `apps/web/src/`; the reference plugin's engine is
`packages/plugin-example-feature/` ("the package's").

- **Its routes are kit routes in every respect, thin ones** — `createRouter()`, `validate()` with a
  contract from its own shared entry, then ONE call to a service of the plugin taking the request
  context WHOLE (`listThingsAs(ctx: RequestCtx, …)`, never a `Pick`) and the raw path id; the
  service guards its own subject, checks the id's shape after the role, finds the row, applies any
  own-row rule, in that order, and throws typed errors (`ctx.notFound()`…; `NotFoundError`… from
  `@rocketflare/kit-sdk/errors` in a tool or job). A rewritten route cannot drop a check (`plugin check`:
  `fat-route`). Only REGISTRATION differs: `mounts` (`['/api/<id>', router, middleware?]`),
  attached in the scaffold's `server.ts` (`apps/web/src/plugins/KIT.md`).
  `plugins/example-feature/api/routes.ts` + the package's `src/services/notes.ts` are the pattern.
- **Sort its files** (manifest `scaffold` / `entries`, `docs/CONCEPTS.md` §16): the scaffold
  (`apps/web/src/plugins/KIT.md`, plus `scaffold.assembly`) reaches the engine only through
  `entries`; the rest is engine.
- **A feature flag gates the MOUNT, not each route** — `requireFeature('<id>')` as the third element
  (404 `feature_disabled`); never `access Feature:<id>` (global admins' `manage all` passes it). An
  agent behind the flag declares `meta.feature: '<id>'`: `GET /api/agents` omits it, and every
  start where it is off is the same 404 — a person's (the session's features), and a job's or an
  event's `ctx.startAgentRun`, an event trigger or a `ctx.spawn` child (the organisation's).
- **An agent only the unit's own routes start** declares `meta.startedBy: 'unit'`: `GET
  /api/agents` omits it and `POST /api/agents/runs` / `/runs/batch` answer 403 `agent_unit_only`
  to anyone but a run admin of the unit, so a member's `create AgentRun` cell opens the unit's
  `ctx.startAgentRun` and not the Agents page. Background starts are unaffected. Such an agent
  declares no `bindable`: a form's stored choice is not its unit's code, so the picker never lists
  it, `startBoundAgent` answers 403 `agent_not_bindable`, and `plugins.test.ts` refuses the pair.
- **A prefix outside `/api`** goes in `apiPrefixes` (else the SPA catch-all answers `index.html`)
  and needs `[assets] run_worker_first` in BOTH tomls (provision writes it); in development the
  Worker runs inside Vite, so the same entry routes it there with nothing to proxy.
- **Unauthenticated routes live under `/api/hooks/<id>`** (`publicMounts`; no
  session, no gate), unless another party fixes the path — see "outside mounts" below. The handler (`const ctx: PublicCtx = publicCtx(c)`, no tenant) PROVES the
  caller — `verifyState` over a token it minted with `signState`, a stored per-subscription secret,
  the provider's signature; every failure the same 401 — then uses only the tenant that proof
  carried, re-checks its flag with `ctx.features(tenantId)` (no `requireFeature` without auth) and
  answers by `ctx.enqueue`. A callback completing a flow an admin started re-checks them with
  `memberCan(ctx, { tenantId, userId }, action, subject)` — membership, role, block and tenant
  status as of now — right after `verifyState`, because a signed state outlives a demotion. Rate-limit / body-cap overrides: `/rf-plugin` reference.
- **A path another party fixes is an outside mount, declared** — a vendor's webhook URL set in
  its console (`POST /api/<vendor>/webhook`), a path an older client calls: `outsideMounts: [{
  path, router, access: 'public' | 'authed', reason }]` (in `withRoutes` or the engine; a domain
  in `defineDomain`), never a hand-mounted router in `api/index.ts` and never a mount tuple outside
  `/api/<id>`. An exact path below `/api`; `access: 'public'` gets the public-mount guard
  (`rateLimit`, `bodyLimitBytes`) and `publicCtx`, and its handler proves the caller as above;
  `access: 'authed'` gets auth, the unit's door and kill switch, and its `gate`. The app refuses
  one on a kit route, another unit's prefix or another outside path when it is built;
  `plugin check` lists each as a warning with its reason. `docs/CONCEPTS.md` §16, "Outside mounts".
- **`publicSites` answers whole hosts** for anonymous readers: its router takes everything on a
  host from `hosts(config)`, so the app's `/api/*` and `/auth/*` do not exist there. Return `null`
  from `hosts` on bad config (dormant, plain 503). `cache.generation` and `csp` run on cache hits,
  so neither touches Postgres; `csp` also gets the pathname, for a path that must carry less than
  the rest of the host (a page's own `PUBLIC_SITE_PAGE_CSP_HEADER` can only add). A `connectSrc` or
  `formAction` entry that is a path is pinned to the request's origin. Find the owner with `resolveOwnerTenant(db, config, slug)`, and branch
  on `TENANCY_MODE` only there and in the config parser. Declare the hosts var in the manifest
  (`"publicSites": { "hostsVar": "SITES_HOSTS" }`). Site scripts and styles load from
  `/site-assets/` only: the admin bundle in `/assets/` is outside the public CSP.
  `docs/CONCEPTS.md` §16 has the rules.
  One page that embeds something adds its own sources with `PUBLIC_SITE_PAGE_CSP_HEADER` (JSON,
  `PublicSiteCsp`); the middleware applies it on hits and misses and strips it.
- **A fact its code reads on every invocation** goes through `rememberForRequest`, keyed
  `<tenantId>:<id>:…` and forgotten by its writes; reads that do not depend on each other start
  together; no query per row: `.claude/rules/kit/api.md`, "Reads in an invocation".
- **Its server code is in every isolate's startup** (whatever its slots reach statically): a
  library one route or job uses is loaded with `import()` there, nothing heavy runs at module
  scope, and a mount whose routes pull heavy code is given as a loader
  (`() => import('./api/routes').then(m => m.router)`), a heavy handler as
  `lazyHandler(() => import('./jobs/sync'), 'handleSync')` (`@rocketflare/kit-sdk/units`).
  `pnpm build` names a never-at-startup library and prints the plugin's code bytes
  (`.claude/rules/kit/worker-startup.md`).
- **`appOwned` manifest paths are the developer's**: `plugin upgrade` leaves them alone, and
  `plugin remove` needs `--force-app-owned` to delete files changed or added there.
- **The app's own package changed its wiring** (it gained or dropped a scaffold assembly): run
  `pnpm plugin add packages/plugin-<id>` again. Installed, it re-wires that package's barrel lines
  from its manifest and writes nothing else; never edit a barrel by hand. A barrel laid out
  otherwise than the writer writes it (a stray blank line, lines out of order) is re-written too,
  and the plan says what moved.
- **It signs people in through `identityFor(c, '<id>').signIn(...)` and provisions through
  `provisionFor(ctx, '<id>')`, never by writing a session** — no `user_sessions` row, cookie,
  `admitUser` or `tenant_users` write of its own. Both trust the caller about the tenant — prove it
  first. `linkByEmail: true` ONLY for a domain the connection proved it owns, or one tenant's IdP
  can sign in as anyone; without it the seam refuses to claim or CREATE any address no link
  covers (`account_exists`), and a `BOOTSTRAP_ADMIN_EMAILS` address is refused always. A
  suspended tenant answers 403 `tenant_suspended` from every tenant-taking method. `loginMethods` `startPath` must be under `/api/hooks/<id>/`. Semantics
  (leaver vs block, `single` mode, error codes): `rf-plugin/reference.md` § Identity and SSO.
- **An auth flow's own state (an OAuth connect's state, PKCE verifier, return path) is a flow
  cookie**: `setFlowCookie(cookieJar(c), '__Host-<id>_<name>', value)`, then `readFlowCookie` /
  `clearFlowCookie` on the callback (`@rocketflare/kit-sdk/http`). The name must start
  `__Host-<id>_` (your unit's id): another unit's prefix, a bare name and the kit's session and
  OAuth-state cookies throw, and the jar reads no other cookie. `docs/CONCEPTS.md` §16.
- **`ssoPolicy`** answers `{ required: true, methodId }` only for a domain your connection proved; a
  throw fails CLOSED. A plugin with several tenants' connections sets `connectionId` on the answer
  and passes the same id to `signIn`, or another tenant's connection satisfies the claim. Set
  `tenantId` on the answer too: while the plugin is off for that organisation the kit drops the
  claim (and `signIn({ tenantId })` refuses with `domain_unavailable`), so its admins sign in the
  kit's way and turn it back on. Host side: **every sign-in path asks the policy before it admits** — a new
  path that skips it is a hole in every customer's SSO requirement. kit-sdk's `identityFor` takes
  the check as a value (`SsoCheck`), by default the policy over the request's units. Worked
  examples: `plugins/example-feature/api/sso.ts`, the package's `src/services/sso-policy.ts`, and the
  kit's own in kit-core's `identity/sign-in/sso-policy.ts`.
- **`emailHandlers` claim a recipient LOCAL PART** (`receipts` takes `receipts+tag@…`, `*` is the
  catch-all; two plugins on one part fail `plugins.test.ts`). The host rejects unclaimed mail and
  turns a throw into a sender retry, never a bounce; the handler (`emailCtx`, no tenant — an
  address is not an organisation) parses MIME, checks the sender, resolves the tenant, stores and
  enqueues. Its `message` is Cloudflare's `ForwardableEmailMessage` itself (the plugin API's
  `EmailHandler`); kit-core dispatches only the neutral `InboundEmail` part. Routing the address to
  the Worker is a per-zone Cloudflare step, in no toml.
- **Events are declared, then emitted after the write.** Declare `events: { '<id>.x.y':
  schema }` in the shared entry AND list the names in `plugin.json` `"events"`; `await ctx.emit(name,
  { payload, idempotencyKey: '<thing>:<id>' })` once the row is stored (a request/run context is
  tenant-bound; a background one takes `tenantId`). Keep the payload to ids and what subscribers
  need, and never log it. Subscribe with `eventHandlers` (`eventCtx(ctx)`; idempotent on
  `event.id` — delivery is at-least-once); start agents with `triggers` / `bindable` on the agent
  (`eventTrigger` / `eventBinding`), and a picker's stored choice with `eventCtx(ctx).startBoundAgent`
  — never an agent key from a visitor's payload. Worked example: the package's `src/events/`.
- **`ctx.startAgentRun`** (`JobCtx`, `CronCtx`, `EmailCtx`, `PublicCtx`; `RequestCtx` as the
  person, reaching only its unit's, core's and `dependsOn` agents) starts a run through the route's
  own gates; each refusal throws. A unit's route answers an ask on, or cancels, a run of its OWN
  agents with `ctx.answerAgentRun(runId, answer)` / `ctx.cancelAgentRun(runId)`: guard the route
  first (`ctx.guard`), because that guard is the only permission asked (CONCEPTS §16). A run a
  unit's record shows active past the unit's own deadline is settled now with
  `settleAgentRun(ctx, runId)` (kit-sdk `agent-runs`; its own, core and `dependsOn` agents), never
  by writing `agent_runs`. All four need the unit's own route: on a core route (no unit stamped)
  each is 403 `agent_outside_unit`; an `AiError` a person reads is `describeAiError(err)`. **A job always passes an
  `idempotencyKey` naming the work** (`receipt:<documentId>`, never the message id). Never insert
  into `agent_runs` or call `AGENT_RUN_WORKFLOW`. It finds the agent in the app's agents as the
  context's `units` carry them (the agents unit's directory): a context a test assembles with a
  list of its own (`units: []`) throws `AgentDirectoryMissingError` when it starts a run, so build
  it with the `@testkit/unit` builders, which pass the app's. A run about one of your records passes
  `subject: { type: '<id>:<name>', id }` (the type your query-key root uses): the kit nudges
  that root on each state change of the run, to those who may see it. One active
  run per record is `concurrencyKey: '<type>:<id>'` — a subject alone locks nothing.
- **"After this run, run that one" is a trigger on the kit's `KIT_RUN_SETTLED_EVENT`**
  (`@rocketflare/kit-contracts/plugins/api`): `eventTrigger(KIT_RUN_SETTLED_EVENT, { where: run =>
  run.agentKey === … && run.status === 'succeeded', input: run => …, subject? })`. The kit
  starts it as the settled run's requester, about its subject, once per settle, refused as that
  person's own start would be, and stops a chain at `RUN_FOLLOW_UP_MAX_DEPTH`. You hear the
  settles of your own unit's runs and of the units you `dependsOn`; the payload is identifiers
  only (read the run by id for more). Worked example:
  `example-sales/server/lead-follow-up-agent.ts`.
- **Inside an agent, `ctx.nudge('<id>:<name>', id?)`** tells open tabs a record the run changed
  moved (tenant-wide, like `RequestCtx.nudge`); a name outside your `<id>:` throws. `ctx.subject`
  is the run's record, or `null`.
- **A streamed answer is `return streamChat(c, { promptKey, feature, message, tools, … })`**
  (`@rocketflare/kit-sdk/chat`), never a hand-built stream: `promptKey` is one of YOUR `prompts` (its owner is
  the namespace), `feature` is `<id>` / `<id>:x` / `<id>.x`, `tools` is a BUILDER called inside the
  stream with a `StreamChatToolCtx` (the stream's `db` + `emit`), and every CUSTOM event goes
  through `emit('<id>.x', value)` — another name, or `kit.`, ends the run with `RUN_ERROR`
  `invalid_custom_event`. Validate the body and do anything else that can fail BEFORE calling it.
  Test it with `scriptPlatformChat(env, turns)` (`@testkit/integration`), never a mocked resolver.
  One typed answer, no stream: `ctx.ai.structured({ promptKey, feature, input, schema })`.
- **A route serving a PDF or raster image a page frames calls `ctx.embeddable(row.contentType)`** —
  the type from YOUR row, before any 304 early return; only an `EMBEDDABLE_MIME_TYPES` type or an
  `EMBEDDABLE_IMAGE_MIME_TYPES` raster image (never SVG) is let through
  (`SAMEORIGIN` + `frame-ancestors 'self'` for that response). Never a header of your own.
- **A file upload is an `uploadTargets` entry** (`PluginUploadTarget`, `<id>.<name>`, ≤ 5 GiB,
  `uploadTargetIssues`), never a route taking the bytes — no body above 1 MB reaches the Worker.
  Its `permission: { action, subject }` is REQUIRED and the host checks it before `prepare` (as
  core checks `create File`). `prepare` makes any further check and validates `fields` before the
  URL is signed; a key it answers must sit under `tenants/<tenantId>/<id>/` and contain the
  `uploadId` (else 500 `upload_key_invalid`) — omit `key` for the default; `confirm` gets the stored
  object's key, size and type (already checked against the declaration) and `read()`, and answers
  the response. The client is `api.upload('<id>.<name>', file, { fields })` (UI) /
  `upload('<id>.<name>', file, { fields })` (CLI). CONCEPTS §16. **A multipart route keeps the
  1 MB body cap** — a larger file is a 413 before the route's own `bodyLimit` runs (`pnpm plugin
  check` warns: `upload-body-cap`); move it to `uploadTargets`. **Files that belong to a record
  of the unit's own**: give the target an `owner` (`PluginFileOwner`: `canRead(db, scope, fileId)`,
  `deleteRefusal`) and record each row in `confirm` with `recordStoredFile({ scope: <target id>,
  … })`. `/api/files/:id` then answers 404 to a reader `canRead` refuses (GET and DELETE) and
  `deleteRefusal`'s 409 to a DELETE by one it admits; the unit's own route deletes the record,
  the bytes and the row.
- **Storage is `ctx.storage()`** (keyed `tenants/<tenantId>/<id>/…`, so `tenant.purge` removes it),
  never `env.FILES` with a hand-built prefix.
- **Knowledge goes through `ingestDocument` / `ingestDocumentFile`**, never a `documents` insert:
  `source: '<id>:<kind>'` + the upstream `externalId` so a re-sync upserts; `deleteIngestedDocument`
  for upstream deletes. Visibility defaults to the whole organisation — one person's data passes the
  owner's `userId` + `visibility: 'groups'` + `groupIds: []`. Pass `reviewerUserId` (the person
  who connected the source) so the facts extracted from it reach someone who can judge them —
  without one they go to the document's owner (tenant admins see every review item either way); a
  plugin's document is `origin: 'integration'`, the lowest fact trust. A plain ingest (no
  `externalId`) whose text matches a tenant-wide document of the same `source` answers that
  document with `deduplicated: true`. Declare `requires.surfaces:
  ["feature-knowledge"]`. **A unit's own collection**: `domain: '<your id>'` (the namespace of
  `source`, else 400 `invalid_domain`) puts the document in your unit's collection, read only by
  people who may open your unit — its access mode, grants and kill switch (CONCEPTS §1) — on top of
  `visibility`. That, not a `knowledgeSources(scope)` keyed on `scope.bypass`, is how "HR-only"
  knowledge is written; `example-hr`'s `POST /policies` is the example.
- **Platform knowledge** (content about the APP, readable by every tenant): `ingestPlatformDocument`
  / `prunePlatformDocuments` from a `JobCtx` / `CronCtx` only (`kind` brands them; an `EmailCtx`
  is a type error), `source: '<your id>:<kind>'`, embedded synchronously by the platform embedder.
  It throws `PlatformEmbeddingsError` with nothing written when there is none and returns
  `unchanged` for the same text, so a cron can resync everything cheaply. Find it with
  `searchKnowledge(ctx, { platformSources })`, or declare `knowledgeSources(scope)` so the kit's
  `search_knowledge` tool covers it. **Never tenant data**: every organisation reads it.
- **Search only your documents**: `searchKnowledge(ctx, { query, filters })` with a
  `KnowledgeFilter` (`sources`, `sourcePrefixes: ['<id>:']`, `contentTypes`, dates), or give an
  agent `knowledgeSearchTool(ctx, { name: '<id>_search_…', description, filters })` from your
  `tools`: a narrowed `search_knowledge` the model cannot widen. Filters only narrow; tenant and
  visibility still apply. `example-hr/server/tools.ts` is the example.
- **List and read your documents** (a reader over a synced source): `listKnowledgeDocuments(ctx,
  { sourcePrefix: '<id>:', limit? })` (no text; the prefix is required) and
  `readKnowledgeDocumentText(ctx, id)` (`null` when absent, hidden or not converted yet), from
  `@rocketflare/kit-sdk/knowledge`, under `ctx.scope`: a hidden document is simply absent.
- **Response headers**: `responseHeaders: { 'X-<Thing>': '…' }` on the plugin or domain, added to
  Worker responses that lack the name. The kit's security headers, cookies, caching and CORS
  names are refused at start; noindex is the app's `NO_INDEX`, not a plugin's job.
- **CSP sources**: `cspSources: { scriptSrc: ['https://js.vendor.example'], frameSrc: […] }` on
  the plugin or domain adds https origins to the kit's policy (`scriptSrc`, `styleSrc`, `imgSrc`,
  `fontSrc`, `connectSrc`, `frameSrc`), page-wide. Origins only: a keyword (`'unsafe-inline'`, a
  nonce, a hash), a wildcard, `data:`, `blob:`, `http:`, a path, or a source another unit or the
  app names is refused at start (`docs/CONCEPTS.md` §3, "Security headers and the CSP").
- **`knowledgeEntityTypes`** — a FIELD, not a barrel (still six): `EntityTypeRegistration`s
  from `@rocketflare/kit-sdk/knowledge`, `type` `<id>.<name>`, snake_case fact keys whose value schemas render as
  JSON schema (`z.iso.date()`, never `z.date()`), and optionally one of YOUR tables with
  `labelColumn` (the default trigram resolver) or your own `resolve` filtering by
  `scope.access.tenantId`. `knowledgeEntityTypes()` throws on a bad one. Worked example:
  the package's `src/knowledge/entity-types.ts`.
- **`jobHandlers`** keep the kit's handler contract (own DB client, await everything, throw to
  retry). A job whose payload carries a `tenantId` is acked unrun while that tenant is not
  `active` (suspended or deleted), so work that must happen on suspension belongs in
  `onTenantStatusChanged`, not in a job (kit-core's `packages/kit-core/src/jobs/README.md`).
- **`tools(ctx)`** (`agentTools`, its old name, is warned by `plugin check`) is
  bound to the caller's `AgentToolContext` (its `AccessScope`: read what the
  REQUESTER may read, never a `tenantId` it chose). A tool that writes is offered on
  `ToolCtx.can('manage', YOUR_SUBJECT)`, never on `scope.bypass`, which is row visibility.
  `ToolCtx.requester` (`{ userId, role, isAdmin, groups, domainRoles? }`, null with nobody behind the run) is
  already resolved: scope by it, never query for it. `ToolCtx.units` feeds `extensions(ctx, key)`.
  A tool that fetches a URL declares a source rule (`egressGuard: { urlInput: 'url', urlFrom: ['user',
  '<search tool>'] }`) and the KIT refuses or asks for any URL the person did not write and the
  search did not return; a tool that sends only to a provider the organisation contracted records
  why (`egressAccepted: '<reason>'`). Never check provenance in the handler — the kit's judge is
  the one a plugin cannot skip (`.claude/rules/kit/tools.md` "The trifecta"). Appended after the kit's three knowledge tools;
  `[]` for a tenant without it; a throw is logged and skipped. A test pinning the tool list must be
  a prefix assertion; any test over a SHARED registry asserts only the plugin's own entries
  (`expectOwnContributions` from `@testkit/unit`). Each tool says where it is offered — `surfaces: ['chat' | 'agents' | 'mcp']`,
  absent = all, filtered by `toolsFor(surface, ctx)` — and how an MCP client sees it in `mcp: {
  title?, annotations?, outputSchema?, scope? }` (defaults from `sideEffects`: `mcp:read` and
  read-only, or `mcp:write` and destructive). Terminal and approval-gated tools never reach `mcp`.
  **Name it `<namespace>_<verb>`**: 1–64 of `A–Z a–z 0–9 _ -` (no `.` — the chat models refuse it),
  never a core tool's or another plugin's name — the builder drops such a tool and `plugin check`
  fails it. Never "Rocketflare" in its `title`/`description` (a client shows the deployment's name).
- **MCP needs nothing else**: no mount, no auth, no token check — `/mcp` resolves the person and
  hands the tool the same `ToolCtx`. Never mount on `/mcp`, `/oauth/*` or `/.well-known/oauth-*`
  (refused at load and by `plugin check`). **Prove it scopes over MCP** with `callMcpTool(db, tool,
  { as, tenant })` from `@testkit/integration` as a member of a second organisation (and outside
  a group, for group-visible rows) — `example-feature`'s "over MCP" cases are the template; the
  full safe-tool checklist is `.claude/rules/kit/tools.md`.
- **`grants` are ADDITIVE over its OWN subjects** (declared in `SharedPlugin.subjects`), applied
  after the kit's matrix and the kit units' own, in unit order (`buildAbility(ctx, units)` over the
  request's `kit.units`); never `cannot` — that would change what every role may do. They run on
  the person's role IN THIS UNIT, which a domain grant may raise (`member` → `admin`,
  `docs/CONCEPTS.md` §1): `ctx.can` on your subjects follows it, while `ctx.isAdmin` / `ctx.role`
  stay the tenant's. `ctx.unitRole` / `ctx.isUnitAdmin` (`RequestCtx`, `DetachedCtx`, `ToolCtx`)
  carry the effective role; use `ctx.isUnitAdmin` for unit-level power that grants should reach.
  In a function another unit calls, decide with `ctx.can` on your own subjects — `isUnitAdmin`
  there names the CALLER's unit. Grants are keyed by role, and an app may add roles
  (`docs/ROLES.md`): an added role runs the entry of its `unitGrantsAs` built-in role unless you
  name it, and `ctx.isAdmin` / `isUnitAdmin` are the role property `seesAllRows`, not a role name.
  A CONFINED added role (`confinedTo`, an outside party's) never reaches your routes unless the app
  lists your prefix: the kit answers 403 `role_confined` before your handler, and refuses its API
  keys and MCP tokens; never open a route to it in your router. Never compare `ctx.role` with a built-in name to decide a power; ask `ctx.can`. A plugin cannot
  offer a role or narrow a built-in one.
- **A function another unit calls is `definePublic(MY_ID, async (caller, …) => …)`** (every
  function a domain's `public.ts` or a plugin's server entry exports — the boundary check fails
  one that is not, in both), except a sync function whose written return type is Drizzle's
  `SQL` (a pure SQL builder), which is `definePublicSql(MY_ID, (…): SQL => …)`: sync, unchanged,
  tagged for the runtime publish check (`units.test.ts`). The
  inventory lists each one with its callers from `units/public-functions.json`: run
  `node packages/kit-tools/bin/unit-doors.mjs` after adding, removing or importing one. Such a
  call is not gated by your grants or access mode (the caller's door decided), but an admin may
  turn your unit OFF for an organisation, and then your code must not run: the wrapper throws
  `DomainUnavailableError` (404 `domain_unavailable`, from `@rocketflare/kit-sdk/auth`), which a caller that
  can do without you catches with `instanceof`. The host stops everything else for you while you are off or closed to a
  person — your mounts, UI doors, agents, tools on every surface, queued jobs and event handlers.
  **A cron task is `perTenantTask(name, ctx => …)`**: the kit calls it once per organisation and
  never where you are off; a task that must span every organisation (a cleanup) is a plain
  `{ name, run, allTenants: true }` and skips what it does for each organisation in
  `ctx.tenantsOff` itself — the only opt-out. A task that is neither does not compile
  (`ScheduledTask` requires the choice); one cast past the type is refused whenever you are off
  for any organisation (`UnitTaskUndeclaredError`); `units.test.ts` fails it, app-owned plugins
  included. **A public mount** has no
  organisation at its door, so once the handler has proved one it calls
  `await ctx.requireOn(tenantId)`; `memberCan` and `provisionFor(…)`'s tenant methods already do
  (`docs/CONCEPTS.md` §1, "Domain access and the kill switch").
- **`hooks.onTenantCreated` / `onTenantDeleted` / `onTenantStatusChanged` / `onUnitToggled` / `seed` / `seedDemo` are post-commit, idempotent,
  best-effort**, try/caught after the kit's own — nothing a tenant NEEDS may arrive only that way.
  `seed` runs on every `pnpm seed` (reference data the plugin needs), `seedDemo` only with
  `--demo`; both get a namespaced `demoId` (fixed ids + `onConflictDoNothing`) and
  `setFeature(key, enabled?, tenantId?)` — the per-organisation override that shows a plugin
  behind its own flag after a plain seed. `onTenantCreated` and the seed context carry `units`.
- **`onTenantStatusChanged(db, tenantId, status, env, after)`** runs after a suspend / reactivate
  (`setTenantSuspended`), each failure logged and swallowed — invalidate anything the plugin
  serves or caches for the tenant outside the auth middleware (public pages, KV, edge caches), or
  queue what the change should cause.
- **`afterMembershipEnded(db, endings, after)`** runs AFTER a removal, a leave, a block or a
  provider's sync has committed, once per act with every ending, each failure logged and
  swallowed — the place to queue an email or a job about it (never for a `support` row). Both
  hooks' `after` is `{ platform, config, logger }`, its jobs stamped with THIS unit's system actor,
  so a job queued into another organisation is not refused for the person who acted.
- **`onUnitToggled(db, tenantId, enabled, env)`** runs in `waitUntil` after an admin switched THIS
  unit off or on for one organisation (only when the switch moved), each failure logged and
  swallowed — drop (or warm) what the unit serves for that tenant outside the doors. The kit's own
  public-site cache needs nothing: the switch is part of its key.
- **`onMembershipEnded(tx, { userId, tenantId?, reason, actorUserId? })` and
  `onTenantSuspended(db, tenantId, ctx)` are PART OF THE OPERATION**, not best-effort: in list
  order after the kit's own (its MCP revocation, its idle-run cancel), with no try/catch.
  `onMembershipEnded` runs INSIDE the transaction that removed the membership (`tenantId` set) or
  set a block (`tenantId` absent); a throw rolls it back, so write on `tx` only, no network call.
  `actorUserId` is absent for a provider's sync. A global admin's `support` row ending (leaving
  support, losing global admin) runs it too, as `member_removed`. `onTenantSuspended` runs after the status write,
  before every `onTenantStatusChanged`; a throw fails the suspension. For a per-person grant or
  open work that must end WITH the operation, never at a later sweep.
- **`onTenantDeleting(db, tenant, env)` is asked BEFORE the cascade, and it can stop the
  delete.** Both delete routes await it with the tenant's rows still there, in list order, 10 s
  each: export or archive the unit's rows, or clean up what the cascade will not reach. Return
  `{ refuse: '<reason>' }` to refuse on purpose (409 `tenant_deletion_refused`, your reason shown,
  no override); a throw or a timeout blocks the delete (409 `tenant_deletion_hook_failed`) until a
  global admin forces past it. Idempotent, and a later unit may still stop the delete: nothing
  irreversible outside Postgres here, that is `onTenantDeleted`'s job.
- **`onTenantDeleted` is for state the FK cascade cannot reach** (its tables are already gone): run
  from `tenant.purge` with the tenant id and `env`. **DO state is purgeable only because instance
  names are DERIVED** — declare a FINITE key set derived from the tenant id and loop it
  (`NotificationsHub`'s `idFromName(tenantId)`); one DO per ROW cannot be purged. A purge-intent
  ledger is **deferred until somebody needs it**.
- `visibilityResources` — its predicate is ANDed onto the tenant one and counted in 409
  `group_in_use`. `rlsExcludedTables` / `unscopedAllowlist` — its entries in the two enforcement
  tests, keyed as the kit keys its own (path under `apps/web/` → reason).
- Cross-plugin registries go through `extensions` (`Record<string, readonly unknown[]>`); the owning
  plugin narrows with zod and fails loudly.
- **An edit to a plugin package is not finished until its manifest is regenerated**: after any
  change to its files (a typecheck fix included), `pnpm plugin export packages/plugin-<id>`
  rewrites `uses` and `release.json`, which `plugin check` and `plugin export --check` hold. A
  signature changed in one plugin's published entry breaks the plugins importing it: typecheck
  the workspace (`pnpm typecheck`), not the one package, and re-export each one you then fix.
