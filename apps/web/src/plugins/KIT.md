# The plugin seam

A plugin is a **git repository copied into an app**, never an npm package; this is the contract for
writing one. Design: `docs/CONCEPTS.md` §16 · importable symbols: `docs/plugin-surface.json`, by
job in the `/rf-plugin` reference ("What you want to do") · example: `example-feature/` ·
**`/rf-plugin`** for anything procedural (add, upgrade, remove, `check`).

The seam is **six barrel lines** — install writes them, remove deletes them; nothing else in the
host ever names a plugin.

| Barrel | Exports | Read by |
|---|---|---|
| `packages/shared/src/plugins/index.ts` | `SHARED_PLUGINS` / `sharedPlugins` | `packages/shared/src/units.ts` (`SHARED_UNITS`: plugins, then the app's domains; `CONTRACT_UNITS`: the example agents' unit, then those), which the five composers hand to the kit's builders and `config.ts` and `prompts.ts` read |
| `server.ts` | `SERVER_PLUGINS` / `serverPlugins` | `src/units/server.ts` (`serverUnits`), composed into `kit.units` (`src/kit.ts`), which every reader is handed — never kit-core's `db/internal/rls.ts` (a cycle) |
| `ui.ts` | `UI_PLUGINS` / `uiPlugins` | `src/units/ui.ts` (`uiUnits`), assembled by `src/ui/kit.ts` (`kitUi`, gated by domain) and read through it — `useKitUi()` in `SideNav`, `SettingsLayout`, `Home`; `kitUi.units` in `App.tsx`, `agents/forms/index.ts`; its query families merged into `kitUi.queryKeys` |
| `schema.ts` | one `export *` per plugin | `db/schema/index.ts` (a duplicated name is TS2308) |
| `worker-exports.ts` | one `export *` per plugin | `src/worker.ts`, the only place Cloudflare resolves a `class_name` from |
| `apps/cli/src/plugins/index.ts` | `CLI_PLUGINS` / `cliPlugins` | `cli.ts` |

- **The two `export *` barrels carry an empty marker** (`export {}`) — never delete it: with no
  plugin line the file becomes a SCRIPT and its importer fails TS2306.
- **Two names per barrel, not style**: the `as const` TUPLE in a type position (`SERVER_PLUGINS`),
  the widened list in a loop (`serverPlugins`) — an EMPTY tuple indexes to `never`.
- `ServerPlugin<S>` / `UiPlugin<S>` are generic over the plugin's `SharedPlugin`: `jobHandlers`,
  `agents`, `prompts`, `agentForms` must cover exactly the keys it declared. Only the merge is cast.

## Plugin or app domain?

A **plugin** is a reusable capability that works across domains and across apps; this app's own
concepts and logic go in an **app domain** instead (`apps/web/src/<id>/`, `defineDomain`, one
hand-written line in `src/app.ts` and its twins — `docs/CONCEPTS.md` §20). An app-owned plugin
stays a plugin unless its owner moves it with the recipe in `docs/CONCEPTS.md` §20 (copy the trees,
`pnpm plugin remove --apply --allow-dirty`, `defineDomain`). Both are units: same slots, same namespaces, and one boundary check
(`scripts/lib/units.mjs`) — a plugin never imports a domain, never shares a domain's id, and never
defines a table in a domain's namespace. A reader takes the server list as a required
argument (`unitsOf(c)` on a request, `ctx.units` elsewhere — a plugin context carries it as
`PluginContext.units`), the UI reads the assembly's units (`useKitUi().units`, `kitUi.units`); a new registry does the same, never the plugin barrel.
The closed sets (job variants, agent keys, flags) come the same way, as `PluginContext.contracts`
(`contractsOf(c)` on a request); a context a plugin builds by hand without it gets the app's from
the `@/plugins/api` wrappers, as it gets `platform` and `units`.

## Boundaries — what a plugin imports, and what it may never do

- **Exactly four published entries** — `src/plugins/<id>/index.ts`, `<id>/ui/index.ts`,
  `packages/shared/src/plugins/<id>/index.ts`, `apps/cli/src/plugins/<id>/index.ts`. **No deep
  import across a plugin boundary**, in either direction, except the six barrel lines.
- **A plugin imports the host only from a DECLARED entry, and receives everything else as injected
  context.** Server: `@/plugins/api` — `const ctx: RequestCtx = requestCtx(c)` in a route, `jobCtx`
  / `cronCtx` / `toolCtx` / `workflowCtx` / `publicCtx` / `emailCtx` elsewhere, `HookCtx` /
  `SeedCtx` in hooks, `DetachedCtx` for a callback that outlives the handler. Two things cannot be
  injected and are entries instead: `@/db/schema/kit` for a table file (imported by RELATIVE path —
  drizzle-kit bundles it and resolves no tsconfig alias) and the split UI kit.
  `@testkit/{integration,unit}` is for its tests; `@/host/<id>/…` (its OWN id) for the host files it
  seeded. `tests/helpers/plugins.ts` enforces it. **Annotate
  the context explicitly**: `ctx.notFound()` narrows (`never`) only on an explicitly typed target,
  so `const ctx = requestCtx(c)` leaves the row possibly undefined. **Every context carries
  `ctx.platform`** (the neutral `Platform`): its queue, store, hub, models and run engine are what
  `enqueue`, `storage()`, `nudge` and the helpers use, never `env` — `ctx.env` is for the plugin's
  own bindings. The plugin SDK is the sealed package `@rocketflare/kit-sdk`
  (`packages/kit-sdk/README.md`), which imports nothing from `@rocketflare/kit-platform-cloudflare`;
  `api/index.ts`, `api/peers.ts` and `api/ui.ts` here are the app's, over it (the env-taking `createStepRealtimeFor`
  and `workflowCtx`, `listAgents`, and the platform for a context assembled by hand). A context a
  plugin's test assembles by hand still works there: `toolCtx` supplies the platform a tool context
  left out (`AgentToolContext.platform` is optional in the published type only, deprecated, required
  at 1.0), and `agentCtx` judges the tool loop of an agent context with no admission exactly as the
  runtime judges a run's (trifecta, autonomy limit, audit), never runs it open. `ctx.apiKeyId` names the API
  key a Bearer request came in on (`null` for a browser session; never the secret) — key a
  per-client limit or audit line on it, because `ctx.userId` is the key's CREATOR and every key
  one person made shares it.
- **Who acts is `ctx.actor`** (`Actor`, exported here): on every context the kit builds, a tool's
  `ToolCtx` included (the chatting person, the MCP client's person, a run's requester or its unit).
  Read it and pass it on (`recordActivityAs(db, input, ctx.actor ?? null)`); never build one. It is
  optional on the published types only so a hand-built test context compiles; required at 1.0.
  `recordActivity` is deprecated (no actor recorded) and `plugin check` warns where it is used.
- **Module-evaluation order is the one trap the type system cannot see.** The app's unit
  lists (`src/units/server.ts`, `src/units/ui.ts`), `src/kit.ts`, `api/index.ts` and
  `api/services/agents/registry.ts` read the barrels at MODULE SCOPE; a plugin module reading one of their values at its own module scope
  closes a cycle and one side holds `undefined` — a crash at import. Avoid it with **`import type`**
  for anything only a type (`AgentToolContext`, `Tool`) and by **naming the file directly** rather
  than a barrel that re-exports the plugin (the module that defines the value, not `db/schema`).
- **Its shared module imports no composer at runtime** (the five above): two zod modules in a cycle
  crash at module evaluation. Whole-declaration `import type` is fine; `import { type X } from` is
  not (`tests/config/shared-imports.test.ts`). Host side, for the same reason: **a registry a plugin
  composes into is a FUNCTION over the list, not a const** (`visibilityResources(units)`); a VALUE a plugin needs moves
  to a leaf (kit-core's `permissions/internal/access-sql.ts`).
- **A plugin declares `relations()` for its OWN tables only** — a second `relations()` on a core
  table silently strips `with:` from that table's queries app-wide (`schema.ts` header).
- **It ships no migration** — the HOST generates it. Its `migrations/` holds plain-SQL DATA
  fragments (backfills), never DDL — a foreign snapshot makes the next `db:generate` drop app
  tables.
- **It edits no toml, no `package.json` and never `src/worker.ts`.** Bindings, crons, `[vars]` and
  dependencies are declared in `plugin.json`; `pnpm provision cloudflare <env>` writes BOTH tomls
  (`.claude/rules/kit/cloudflare.md`). What it needs from the dev server and the build (a Vite dev
  proxy, an alias, a site-host catch-all, a watcher or a build step of its own) is its manifest's
  `dev` block, which the kit reads at start-up — it never edits a kit file, and `coreEdits` is
  refused (`docs/CONCEPTS.md` §16). A DO / Workflow class is re-exported (nothing else) from
  `src/plugins/<id>/worker-exports.ts` and named in `workerExports`.
- **It never renames anything across releases** — expand/contract only; drizzle-kit's rename prompt
  has no non-interactive answer, so a rename stops an unattended install dead.
- **It composes, never redefines** — core tables, auth, tenancy, cross-cutting middleware are CORE
  changes. A tenant credential goes through `sealSecret` / `openSecret`, never its own crypto.
- **Compatibility is OBSERVED, not versioned**: a top-level `minKit` floor (bare `X.Y.Z`) and
  `uses` + `hashes` (written by `pnpm plugin export`, **never by hand**), checked as
  `uses \ ledger` and each hash against this kit's row. `plugin check` re-derives `uses` from your
  source: an import past the declared entries fails (`@rocketflare/kit-sdk/ai` is the SDK file behind
  the barrel — import from `@/plugins/api`), and once your manifest carries `hashes`, an import it does
  not record fails too: re-export.
- **Changed a member of a declared entry** (`plugins/api/**`, `@/plugins/types`, `@/db/schema/kit`,
  shared/CLI plugin APIs, `@testkit/*`)? Run `node scripts/plugin-api-doc.mjs`, commit its output.

## Namespacing

The id is `^[a-z][a-z0-9-]*$`, never contains `rocketflare` (the rename rewrites it), never a barrel
filename or `api` (the host's dir), and everything carries it. Tables are prefixed with the id's
first hyphen-separated segment (`example-feature` → `example_*`; longer is fine — the CHECK is that
no two installed plugins declare one table name); job types `<id>.verb`; CASL subjects;
prompt/agent/feature keys; query-key roots `<id>:…`; `/api/<id>`; public routes `/api/hooks/<id>`;
the CLI command `<id>`; skills `<id>` / `<id>-<what>`; AG-UI CUSTOM events `<id>.` — **never
`kit.`**, the core namespace.

## Server slots (`ServerPlugin`)

- **Its routes are kit routes in every respect, thin ones** — `createRouter()`, `validate()` with a
  contract from its own shared entry, then ONE call to a service of the plugin taking the request
  context WHOLE (`listThingsAs(ctx: RequestCtx, …)`, never a `Pick`) and the raw path id; the
  service guards its own subject, checks the id's shape after the role, finds the row, applies any
  own-row rule, in that order, and throws typed errors (`ctx.notFound()`…; `NotFoundError`… from
  `@/plugins/api` in a tool or job). A rewritten route cannot drop a check (`plugin check`:
  `fat-route`). Only REGISTRATION differs: `mounts` (`['/api/<id>', router, middleware?]`), spread
  LAST. `example-feature/api/routes.ts` + `services/notes.ts` are the pattern.
- **Sort its files** (manifest `scaffold` / `entries`, `docs/CONCEPTS.md` §16): routes, pages, nav,
  CLI commands and the tests driving them are scaffold, reached through two `mounts`; the rest is
  engine, reached from the scaffold only through `entries`. `example-feature/plugin.json`.
- **A feature flag gates the MOUNT, not each route** — `requireFeature('<id>')` as the third element
  (404 `feature_disabled`); never `access Feature:<id>` (global admins' `manage all` passes it).
- **A prefix outside `/api`** goes in `apiPrefixes` (else the SPA catch-all answers `index.html`)
  and needs `[assets] run_worker_first` in BOTH tomls (provision writes it) and a Vite dev-proxy
  entry, which every `apiPrefixes` entry gets from the `dev` reader without a word.
- **Unauthenticated routes live under `/api/hooks/<id>` and nowhere else** (`publicMounts`; no
  session, no gate). The handler (`const ctx: PublicCtx = publicCtx(c)`, no tenant) PROVES the
  caller — `verifyState` over a token it minted with `signState`, a stored per-subscription secret,
  the provider's signature; every failure the same 401 — then uses only the tenant that proof
  carried, re-checks its flag with `ctx.features(tenantId)` (no `requireFeature` without auth) and
  answers by `ctx.enqueue`. A callback completing a flow an admin started re-checks them with
  `memberCan(ctx, { tenantId, userId }, action, subject)` — membership, role, block and tenant
  status as of now — right after `verifyState`, because a signed state outlives a demotion. Rate-limit / body-cap overrides: `/rf-plugin` reference.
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
- **`appOwned` manifest paths are the developer's**: `plugin upgrade` leaves them alone, and
  `plugin remove` needs `--force-app-owned` to delete files changed or added there.
- **It signs people in through `identityFor(c, '<id>').signIn(...)` and provisions through
  `provisionFor(ctx, '<id>')`, never by writing a session** — no `user_sessions` row, cookie,
  `admitUser` or `tenant_users` write of its own. Both trust the caller about the tenant — prove it
  first. `linkByEmail: true` ONLY for a domain the connection proved it owns, or one tenant's IdP
  can sign in as anyone; without it the seam refuses to claim or CREATE any address no link
  covers (`account_exists`), and a `BOOTSTRAP_ADMIN_EMAILS` address is refused always. A
  suspended tenant answers 403 `tenant_suspended` from every tenant-taking method. `loginMethods` `startPath` must be under `/api/hooks/<id>/`. Semantics
  (leaver vs block, `single` mode, error codes): `rf-plugin/reference.md` § Identity and SSO.
- **`ssoPolicy`** answers `{ required: true, methodId }` only for a domain your connection proved; a
  throw fails CLOSED. A plugin with several tenants' connections sets `connectionId` on the answer
  and passes the same id to `signIn`, or another tenant's connection satisfies the claim. Set
  `tenantId` on the answer too: while the plugin is off for that organisation the kit drops the
  claim (and `signIn({ tenantId })` refuses with `domain_unavailable`), so its admins sign in the
  kit's way and turn it back on. Host side: **every sign-in path asks the policy before it admits** — a new
  path that skips it is a hole in every customer's SSO requirement. kit-sdk's `identity.ts` takes
  the check as a value (`SsoCheck`); the barrel `plugins/api/index.ts` binds it from `units/sso`
  with `await import` (a static import reads the plugin barrel, a cycle). Worked examples:
  `example-feature/api/sso.ts`, `example-feature/services/sso-policy.ts`, and the kit's own in
  kit-core's `identity/sign-in/sso-policy.ts`.
- **`emailHandlers` claim a recipient LOCAL PART** (`receipts` takes `receipts+tag@…`, `*` is the
  catch-all; two plugins on one part fail `plugins.test.ts`). The host rejects unclaimed mail and
  turns a throw into a sender retry, never a bounce; the handler (`emailCtx`, no tenant — an
  address is not an organisation) parses MIME, checks the sender, resolves the tenant, stores and
  enqueues. Its `message` is Cloudflare's `ForwardableEmailMessage` itself (the plugin API's
  `EmailHandler`); kit-core dispatches only the neutral `InboundEmail` part. Routing the address to
  the Worker is a per-zone Cloudflare step, in no toml.
- **Events (D42) are declared, then emitted after the write.** Declare `events: { '<id>.x.y':
  schema }` in the shared entry AND list the names in `plugin.json` `"events"`; `await ctx.emit(name,
  { payload, idempotencyKey: '<thing>:<id>' })` once the row is stored (a request/run context is
  tenant-bound; a background one takes `tenantId`). Keep the payload to ids and what subscribers
  need, and never log it. Subscribe with `eventHandlers` (`eventCtx(ctx)`; idempotent on
  `event.id` — delivery is at-least-once); start agents with `triggers` / `bindable` on the agent
  (`eventTrigger` / `eventBinding`), and a picker's stored choice with `eventCtx(ctx).startBoundAgent`
  — never an agent key from a visitor's payload. Worked example: `example-feature/events/`.
- **`ctx.startAgentRun`** (`JobCtx`, `CronCtx`, `EmailCtx`, `PublicCtx`) starts a run from the
  background through the route's own gates; each refusal throws. **A job always passes an
  `idempotencyKey` naming the work** (`receipt:<documentId>`, never the message id). Never insert
  into `agent_runs` or call `AGENT_RUN_WORKFLOW`. It finds the agent in the app's agents as the
  context's `units` carry them (the agents unit's directory): a context a test assembles with a
  list of its own (`units: []`) throws `AgentDirectoryMissingError` when it starts a run, so build
  it with the `@testkit/unit` builders, which pass the app's. A run about one of your records passes
  `subject: { type: '<id>:<name>', id }` (the type your query-key root uses): the kit then nudges
  that root on each of the run's state changes, to the people who may see the run. One active
  run per record is `concurrencyKey: '<type>:<id>'` — a subject alone locks nothing.
- **"After this run, run that one" is a trigger on the kit's `KIT_RUN_SETTLED_EVENT`**
  (`@rocketflare/shared/plugins/api`): `eventTrigger(KIT_RUN_SETTLED_EVENT, { where: run =>
  run.agentKey === … && run.status === 'succeeded', input: run => …, subject? })`. The kit
  starts it as the settled run's requester, about its subject, once per settle, refused as that
  person's own start would be, and stops a chain at `RUN_FOLLOW_UP_MAX_DEPTH`. You hear the
  settles of your own unit's runs and of the units you `dependsOn`; the payload is identifiers
  only (read the run by id for more). Never emit a `kit.` event: it is refused. Worked example:
  `example-sales/server/lead-follow-up-agent.ts`.
- **Inside an agent, `ctx.nudge('<id>:<name>', id?)`** tells open tabs a record the run changed
  moved (tenant-wide, like `RequestCtx.nudge`); a name outside your `<id>:` throws. `ctx.subject`
  is the record the run is about, or `null`.
- **A streamed answer is `return streamChat(c, { promptKey, feature, message, tools, … })`**
  (`@/plugins/api`), never a hand-built stream: `promptKey` is one of YOUR `prompts` (its owner is
  the namespace), `feature` is `<id>` / `<id>:x` / `<id>.x`, `tools` is a BUILDER called inside the
  stream with a `StreamChatToolCtx` (the stream's `db` + `emit`), and every CUSTOM event goes
  through `emit('<id>.x', value)` — another name, or `kit.`, ends the run with `RUN_ERROR`
  `invalid_custom_event`. Validate the body and do anything else that can fail BEFORE calling it.
  Test it with `scriptPlatformChat(env, turns)` from `@testkit/integration`, never a `vi.mock` of
  the resolver.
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
  the response. The client is `api.upload('<id>.<name>', file, { fields })`. CONCEPTS §16.
  `uploadPaths` / `uploadLimits` (a multipart route taking the bytes) still work but are
  DEPRECATED: never add one; move an existing one to `uploadTargets`. **A multipart route with
  neither keeps the 1 MB body cap** — a larger file is a 413 before the route's own `bodyLimit`
  runs (`pnpm plugin check` warns: `upload-body-cap`). Until it moves, its client is the
  deprecated `api.postForm(url, formData, { schema })` (UI) / `postForm(path, form)` (CLI).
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
- **`knowledgeEntityTypes`** (D43) — a FIELD, not a barrel (still six): `EntityTypeRegistration`s
  from `@/plugins/api`, `type` `<id>.<name>`, snake_case fact keys whose value schemas render as
  JSON schema (`z.iso.date()`, never `z.date()`), and optionally one of YOUR tables with
  `labelColumn` (the default trigram resolver) or your own `resolve` filtering by
  `scope.access.tenantId`. `knowledgeEntityTypes()` throws on a bad one. Worked example:
  `example-feature/knowledge/entity-types.ts`.
- **`jobHandlers`** keep the kit's handler contract (own DB client, await everything, throw to
  retry). A job whose payload carries a `tenantId` is acked unrun while that tenant is not
  `active` (suspended or deleted), so work that must happen on suspension belongs in
  `onTenantStatusChanged`, not in a job (kit-core's `packages/kit-core/src/jobs/README.md`).
- **`tools(ctx)`** (the old name `agentTools` still works and draws a `plugin check` warning) is
  bound to the caller's `AgentToolContext` (its `AccessScope`: read what the
  REQUESTER may read, never a `tenantId` it chose). A tool that writes is offered on
  `ToolCtx.can('manage', YOUR_SUBJECT)`, never on `scope.bypass`, which is row visibility.
  `ToolCtx.requester` (`{ userId, role, isAdmin, groups, domainRoles? }`, null with nobody behind the run) is
  the caller's own role and groups, already resolved — scope by it, never query for them. A tool
  that fetches a URL declares a source rule (`egressGuard: { urlInput: 'url', urlFrom: ['user',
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
  Never compare `ctx.role` with a built-in name to decide a power; ask `ctx.can`. A plugin cannot
  offer a role or narrow a built-in one.
- **A function another unit calls is `definePublic(MY_ID, async (caller, …) => …)`** (every
  function a domain's `public.ts` or a plugin's server entry exports — the boundary check fails
  one that is not, in both). The
  inventory lists each one with its callers from `units/public-functions.json`: run
  `node scripts/unit-doors.mjs` after adding, removing or importing one. Such a
  call is not gated by your grants or access mode (the caller's door decided), but an admin may
  turn your unit OFF for an organisation, and then your code must not run: the wrapper throws
  `DomainUnavailableError` (404 `domain_unavailable`, from `@/plugins/api`), which a caller that
  can do without you catches with `instanceof`. The host stops everything else for you while you are off or closed to a
  person — your mounts, UI doors, agents, tools on every surface, queued jobs and event handlers.
  **A cron task is `perTenantTask(name, ctx => …)`**: the kit calls it once per organisation and
  never where you are off; a task that must span every organisation (a cleanup) is a plain
  `{ name, run, allTenants: true }` and skips what it does for each organisation in
  `ctx.tenantsOff` itself — the only opt-out. A task that is neither does not compile
  (`ScheduledTask` requires the choice); one cast past the type is refused whenever you are off
  for any organisation (`UnitTaskUndeclaredError`). **A public mount** has no
  organisation at its door, so once the handler has proved one it calls
  `await ctx.requireOn(tenantId)`; `memberCan` and `provisionFor(…)`'s tenant methods already do
  (`docs/CONCEPTS.md` §1, "Domain access and the kill switch").
- **`hooks.onTenantCreated` / `onTenantDeleted` / `onTenantStatusChanged` / `onUnitToggled` / `seed` / `seedDemo` are post-commit, idempotent,
  best-effort**, try/caught after the kit's own (a suspension cancels the idle runs first; that and
  the MCP revocation on a membership's end are kit-unit hooks a plugin cannot declare) — nothing a tenant NEEDS may arrive only that way.
  `seed` runs on every `pnpm seed` (reference data the plugin needs), `seedDemo` only with
  `--demo`; both get a namespaced `demoId` (fixed ids + `onConflictDoNothing`) and
  `setFeature(key, enabled?, tenantId?)` — the per-organisation override that shows a plugin
  behind its own flag after a plain seed.
- **`onTenantStatusChanged(db, tenantId, status, env)`** runs after a suspend / reactivate
  (`setTenantSuspended`), each failure logged and swallowed — invalidate anything the plugin
  serves or caches for the tenant outside the auth middleware (public pages, KV, edge caches).
- **`onUnitToggled(db, tenantId, enabled, env)`** runs in `waitUntil` after an admin switched THIS
  unit off or on for one organisation (only when the switch moved), each failure logged and
  swallowed — drop (or warm) what the unit serves for that tenant outside the doors. The kit's own
  public-site cache needs nothing: the switch is part of its key.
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

## UI (`UiPlugin`, entry `src/plugins/<id>/ui/index.ts`)

- **Nothing in the shell names a plugin** — `App.tsx` (routes and `PluginHeaderSlot`), `SideNav`,
  `SettingsLayout`, `Home.tsx` and `agents/forms` (`CORE_AGENT_FORMS` + each plugin's
  `agentForms`) read the app's UI assembly (`ui/kit.ts`, `useKitUi()`), which also merges the query families.
- **The UI entry ships in the MAIN bundle**, so it wires and nothing else. `routes` are per tier
  (`shell`, `noTenant`, `public`, and `workspace`: inside `Layout`, tenant and `guard` still
  enforced, icon-rail nav, no padding, the page fills the viewport under the header with `h-full`)
  and every `Component` is `lazy(() => import('./pages/X'))` — every
  dynamic `import()` inside `lazy`. Runtime imports are limited to `react`,
  `@heroicons/react/24/outline`, `@rocketflare/shared/*`, `@/plugins/types`,
  `@/plugins/api/ui-wiring` (type-only are free; `useNavGuard` and `featureGuard` come through
  `@/plugins/api/ui-wiring`: the old `@/ui/…` paths of the kit's UI moved into `@rocketflare/kit-ui`); `tests/config/plugins.test.ts`
  enforces both.
- **The UI kit is two modules.** `@/plugins/api/ui-wiring` (`NavItem`, `NavGroup`, `NavGuard`,
  `TabConfig`, `QuickLink`, `useNavGuard`, `featureGuard`) is the entry's kit module;
  `@/plugins/api/ui` (`components/shared`, `showToast`, `SideNav` for a REAL-nav test…) is for a
  lazy PAGE.
- **`nav` is a list of GROUPS** spliced by `composeNav` into the app's nav (`ui/nav.ts`, built from `KIT_NAV`): `before: '<label>'`
  inserts before that core group, no `before` lands above "Organisation", an unknown label appends;
  `filterNavConfig` applies the same guards. Entries may nest (`/<id>`, `/<id>/stock`): one item
  is active at a time, the visible one with the longest matching path (`activeNavTarget`), so a
  parent lights only on pages no deeper entry covers. `settingsTabs(ctx)` append after the kit's; a tab
  (`PluginSettingsTab`) may carry a `guard` — the same `NavGuard`, checked by the host — so
  `{ feature: '<id>' }` hides it in an organisation without the feature, which `can` cannot
  (a plugin's grants hold in every organisation).
- **`header` items** (`{ id, Component: lazy(...), guard?, order?, placement?: 'center' | 'end' }`)
  go in the top bar via `PluginHeaderSlot` — `center` for a search box, `end` (default) before the
  kit's widgets; sorted by `order`, plugin id, item id; each in its own `Suspense` + error
  boundary, so a throw renders nothing. Keep one compact at every width (an icon button below
  `sm`); a palette or drawer it opens is its own lazy chunk. Guard it with the same const as the
  route it serves.
- **`homeCards`** (`{ id, Component: lazy(...), guard?, order? }`) are Home's "what needs doing"
  section, above the quick links, via `PluginHomeCards` — same ordering and isolation as `header`.
  A card with nothing to ask renders `null`. The core quick links are data in
  `pages/home-links.ts`: the plugin UI kit must never import the Home PAGE
  (`tests/config/plugin-ui-kit-graph.test.ts`), or `apps/evals` compiles Home's whole graph.
- **`useNavigationEntries()`** (`@/plugins/api/ui`, so from a lazy page or palette) lists every
  destination the reader may open: composed nav, settings tabs (`pages/settings/tabs.ts` + plugins'
  `settingsTabs`) and Home links, each through `useNavGuard`, first entry per path wins.
- **`extensions`** on `UiPlugin` is the browser's cross-plugin registry (plain data — it ships in the
  main bundle); the key's owner reads `uiExtensions(key)` from `@/plugins/api/ui` and narrows it.
- **`listAgents()`** (`@/plugins/api`) is the agent catalogue (`{ key, title, description }`) for a
  plugin that searches agents; guard it with `read AgentRun` yourself.
- A route's guard, its nav item's and its `homeLinks` entry's are ONE const declared beside them
  (`EXAMPLE_FEATURE_GUARD`), so no link points at a page its reader cannot open. `homeLinks` go
  AHEAD of the core Home links, un-deduplicated.
- **`queryKeys` roots start with `<id>:`** (checked), and **the root IS the `entity` string of the
  server's `entity.changed` nudge**, declared once (`EXAMPLE_NOTES_ENTITY` in `shared.ts`), so
  `invalidationsFor()` covers it with no socket code. Its own hooks read its `query-keys.ts`, never
  the app's merged `kitUi.queryKeys` (it must work installed alone or fifth); a root another unit,
  the kit or the app already declares stops the app at start (`QueryKeyRootCollisionError`).
- **Heavy dependencies stay in its lazy chunk** — never reached from the entry, `components/shared`,
  `App.tsx`, `SideNav` or an eager hook. Compare `pnpm web build:ui` output before and after
  touching an import. A registry the browser reads is a separate file from the one composing other
  plugins' contributions (that one reads the server barrel and drags `postgres` into the UI bundle).
- **CSS:** its pages are scanned by `index.css`'s `@source "../plugins/**/ui/**/*.{ts,tsx}"`; a
  library's precompiled CSS needs no scan line and is imported beside the library in its lazy
  component, never added to `index.css`.

## Skills and tests a plugin owns

- **Agent skills live at `skills/<dir>/` in the plugin repo, declared in `"skills"`** — never under
  its own `.claude/`, which is never copied. Anything a person must SET UP or OPERATE deserves one
  (`/rf-plugin` §6; `.claude/skills/example-feature/`).
- **Hooks for the host's coding agent are `"claudeHooks"`** (`{ "Stop": [{ "command", "timeout"? }] }`),
  merged into `.claude/settings.json` by `plugin add`, replaced by `upgrade`, removed exactly by
  `remove`. The command is only `node "$CLAUDE_PROJECT_DIR/.claude/skills/<dir>/<script>.mjs"`
  (plain flags allowed) over a script a declared skill ships — never `pnpm`, `cd`, `&&`.
- **Content the developer owns is `"hostFiles"`** (`[{ "path", "from" }]`): seeded once into
  `docs/<id>/`, `apps/web/public/<id>/` or `apps/web/src/host/<id>/`, never touched by `upgrade`,
  left by `remove`. Plugin code reads the last as `@/host/<id>/…` — its own id only. Never put
  something the plugin must keep in step there: the developer may have edited or deleted it.
- **A tenant-isolation test** under `src/plugins/<id>/tests/api/` for every tenant-scoped table — a
  second organisation that can neither list, read nor delete the first's rows. The host cannot write
  it; `plugin check` only proves it exists. Every tenant table calls `tenantIsolation()`. A plugin
  with its own query surface (the analytics plugin's cubes) owns the test that proves it scopes.
- **A cron test fires its tick scoped to the plugin**: `runCron(cron, env, ctx, { unit: '<id>',
  tenants: [tenant.id] })` from `@testkit/integration` dispatches the expression the manifest
  declares through the host's real dispatcher, runs only this plugin's tasks, and only for the
  organisations named. Unscoped, a tick runs every installed unit's tasks for every organisation
  in the shared test database — seconds, for work the test never asserts.
- Analytics plugin conventions (dashboards, cubes, fact tables), once installed:
  `analytics/CLAUDE.md` and the ones beneath it.


## Adding a SLOT (a field on `ServerPlugin` / `UiPlugin` / `SharedPlugin` / `CliPlugin`)

The field in `plugins/types.ts` (or the shared/CLI one), with a doc comment saying what it merges
into and what the host does NOT do; the consumer reads the widened list (a CLOSED set becomes `X =
[...CORE_X, ...plugin X]`); **then, not optional**, a case in `tests/config/plugins.test.ts` (or the
registry's core test) as a pure helper over a FIXTURE — a rule that runs only when a plugin is
installed proves nothing — and `docs/CONCEPTS.md` §16 + the matching `.claude/rules/kit/*.md`, same
commit. Never a slot that lets a plugin revoke a grant (`cannot`), write a migration or edit a toml.
