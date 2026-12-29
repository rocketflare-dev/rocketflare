---
paths:
  - apps/web/src/plugins/*/server.ts
  - apps/web/src/plugins/*/api/**
  - apps/web/src/*/server/**
  - apps/web/src/*/index.ts
  - apps/web/src/*/public.ts
  - packages/plugin-*/src/**
  - packages/plugin-*/plugin.json
  - packages/plugin-*/scaffold/**/api/**
  - apps/web/src/app.ts
  - apps/web/src/kit-checks.ts
---

# A unit's server slots (a domain's or a plugin's)

A domain (`defineDomain`) and a plugin (`ServerPlugin`) have the same slots and the same rules. Signatures:
`docs/plugin-api.md`. Examples: a domain's file per need in `.claude/rules/kit/domains.md`, and `packages/plugin-example-feature/` with
`apps/web/src/plugins/example-feature/`. Declaring a domain, and reaching another unit:
`.claude/rules/kit/domains.md`. A plugin's barrels, boundaries and namespacing: `apps/web/src/plugins/KIT.md`.
Writing an agent: `.claude/rules/kit/agents.md`.

## Routes

- **A route is thin**: `createRouter()`, `validate()`, one call to a service taking the request context
  whole and the raw id. The service guards its subject, checks the id's shape, finds the row, applies
  any own-row rule, in that order
- A feature flag gates the mount, `requireFeature('<id>')`, never `access Feature:<id>`, which global
  admins' `manage all` passes
- **An unauthenticated route lives under `/api/hooks/<id>` (`publicMounts`) and proves its caller** (a
  signed state, a stored secret, the provider's signature); every failure is the same 401. Use only
  the tenant the proof carried, call `ctx.requireOn(tenantId)`, re-check the flag with
  `ctx.features(tenantId)`, and answer by `ctx.enqueue`. Re-check a person with `memberCan` right after
  `verifyState`: a signed state outlives a demotion. A state works again until it expires (10 minutes by
  default): a callback that must run once records that it ran
- **Where an organisation turned the unit off**, its routes answer 404 `domain_unavailable`, its pages and
  tools vanish, and its runs, jobs, events and cron tasks skip that organisation, global admins included
- A path another party fixes is an `outsideMounts` entry with its reason, never a hand-mounted router. One
  that overlaps another route stops the app at start
- A prefix outside `/api` goes in `apiPrefixes`, and in `run_worker_first` in both tomls (provision
  writes it)
- `publicSites` answers whole hosts. `hosts` returns `null` on bad config; `cache.generation` and `csp`
  run on cache hits, so neither touches Postgres; scripts load from `/site-assets/` only. A cached request
  reaches the router without cookies, and only a plain 200 is stored. Two units claiming one
  host fail the gate; at run time the second claim, or one on the app's own host, is ignored and logged
- **A public host's organisation comes from the config**: name the var in `publicSites.hostsVar`, build `hosts`
  from `publicSiteHosts(config, '<VAR>')`, and read the owner with
  `resolvePublicSiteTenant(ctx.db, ctx.config, ctx.site)` (all `@rocketflare/kit-sdk/public`), never with your
  own query. Null means refuse: the tenant is gone or suspended, or under `multi` the entry names no tenant
  id. An owner named by slug (`resolveOwnerTenant(db, config, slug)`) still works and is deprecated: a slug
  can be renamed and taken by someone else. The entries: `.claude/skills/rf-plugin/reference.md`, "Public site hosts"
- **A page that differs for a signed-in visitor** (`publicSites.visitors`) sets `PUBLIC_SITE_BY_VISITOR_HEADER` on the
  anonymous answer, and every 404 is `no-store` and alike: without the header, the visitor gets the anonymous page. `publicCtx(c).visitor` carries no ability, so scope every query by its `tenantId` and `attrs`. How: "Public
  site hosts" there
- A route that serves a framed PDF or image calls `ctx.embeddable(row.contentType)` before any 304.
  `responseHeaders` and `cspSources` add headers and exact https origins; a kit header, a wildcard or `'unsafe-inline'` stops the
  app at start. The app copies a unit's `cspSources` into the policy in `apps/web/src/ui/public/_headers`, which the SPA
  shell is served with (the `shell-headers` kit check prints the line)

## Permissions

- **`grants` are additive, over your own subjects; never `cannot`.** Decide with `ctx.can`, never by
  comparing `ctx.role` with a name: an app adds roles. `ctx.isUnitAdmin` follows a domain grant,
  `ctx.isAdmin` does not
- **A function another unit calls is `definePublic(MY_ID, async (caller, …) => …)`** (a pure SQL builder:
  `definePublicSql`). Inside it use `ctx.can`: `isUnitAdmin` names the caller's unit. A caller that can
  do without you catches `DomainUnavailableError`. After adding, removing or importing one, run
  `node packages/kit-tools/bin/unit-doors.mjs`
- `visibilityResources`, `rlsExcludedTables` and `unscopedAllowlist` declare your entries in the kit's
  checks, each with a reason

## Signing people in

- Only through `identityFor(c, '<id>').signIn(…)` and `provisionFor(ctx, '<id>')`, never by writing a
  session, cookie or membership. **Both trust you about the tenant: prove it first**
- `linkByEmail: true` only for a domain the connection proved it owns, or one tenant's provider can
  sign in as anyone
- An outside person joins by `identityFor(c, '<id>').register(…)` on a public site host or `.invite(…)` from a
  signed-in page, under an external role your shared entry offers. **The kit does not ask whether the caller may
  invite, revoke or remove: check it first.** Write their profile in `onExternalMemberAdmitted`, never before: until
  the link is used nobody has proved the address
- `ssoPolicy` answers `required` only for a proved domain, with `tenantId`, and `connectionId` when
  tenants have their own connections. **Every new sign-in path asks the policy before it admits**, and
  a policy that throws refuses the sign-in
- A phone or desktop app of the plugin's is a `nativeSignIn` entry: the kit asks the person, checks the session and
  sets the cookie. Never hand a session token over in a body or a URL
- An auth flow's state is a flow cookie: `setFlowCookie(cookieJar(c), '__Host-<id>_<name>', value)`
- Codes and semantics: `.claude/skills/rf-plugin/reference.md`, "Identity and SSO"

## Agents, events and jobs

- Start a run with `ctx.startAgentRun`, and answer, cancel or settle one with `ctx.answerAgentRun`,
  `ctx.cancelAgentRun` and `settleAgentRun`; never write `agent_runs`. Guard the route first: that
  guard is the only permission asked
- **A job passes an `idempotencyKey` naming the work** (`receipt:<documentId>`), never the message id. A key
  never expires: vary it to run the same work again.
  `subject` links the run to a record and locks nothing; `concurrencyKey` allows one active run per
  record
- `startAgentRun` starts your own agents, the kit's and those of a unit in `dependsOn`, as the signed-in
  person; the others act on your own agents' runs. An agent only your routes start has no `bindable`
- **Emit an event after the write**: `ctx.emit(name, { payload, idempotencyKey })`, declared in the
  shared entry and in `plugin.json`. Payloads are ids. Handlers are idempotent on `event.id`. Never
  take an agent key from a visitor's payload. A handler that throws a 4xx `ApiError` (408 and 429 aside) is
  logged and not retried; any other throw retries
- **A job handler runs at least once**: make it idempotent. **Never rename a job type or an event**: queued
  messages and stored rows hold the old name. A changed payload is a new type
- A job runs only while its tenant is active and, if a person queued it, while they still have access:
  work owed on suspension or removal goes in a hook
- **Email**: build it with `emailShell`, `emailButton` and `escapeHtml` (`@rocketflare/kit-sdk/email`), and
  escape what you put in the body. Call `queueEmail` after your transaction commits, or
  `writeEmail({ ...ctx, db: tx }, …)` inside it and `enqueueEmail(ctx, ref)` after: a job can run before its
  row is visible, and drop it
- **A cron is `perTenantTask(name, ctx => …)`**. Only a task that must span organisations is
  `allTenants: true`, and it skips `ctx.tenantsOff` itself
- `emailHandlers` claim a local part. An address is not an organisation: check the sender, resolve the
  tenant, store, enqueue
- A streamed answer is `return streamChat(c, { … })`, with everything that can fail done before it and
  your `promptKey`; a typed one is `ctx.ai.structured(…)`. Tools: `.claude/rules/kit/tools.md`
- A model loop you cannot replace with `streamChat` (a library's own agent) runs inside
  `(await openChat(c, { unitId })).run(…)`, on the client it hands you: never resolve a model or record
  usage yourself, or the caps and the ledger miss it
- `ctx.nudge('<id>:<name>', id?)` refreshes open tabs

## Traces and logs

What nobody can see running cannot be fixed. Agent runs, chat, every tool call, `ctx.ai.structured`, knowledge searches and
integrations' requests are traced for you. The rest is yours, in the change that adds the work:

- **A job that asks a model, calls a service or has several steps opens a trace**: `withAgentTrace('<type>', { tracer:
  ctx.tracer ?? noopTracer, tenantId, kind: 'job', spanName: 'invoke_workflow <type>' }, run)` from
  `@rocketflare/kit-sdk/observability`, where `ctx` is the handler's own argument (`jobCtx(ctx)` carries no tracer). Without one, a tool call or a search inside it records nothing
- **Work on private text is traced too, with `content: false` on its trace**: that it ran, what it called and how it failed, never
  what was read, asked or answered
- **A step of your own is a `traceStep`** (a call to a service or a model with no client of the kit's, a slow computation),
  recorded only under an open trace. Name it for the code, never for the data
- **A failure is an error on its span**: throw, or give the tool `failureType`, which reads the answer and returns a word
  of yours. A caught failure that ends as success is not found by anyone
- **Log what a person would ask about later**, once: what was refused, given up or changed state, through `ctx.logger`,
  with a fixed message and ids, counts and states as fields. Never what a person typed, a name, an address, a secret or a vendor's
  own words, in a log line, a span's name or its attributes
- An app that filters its telemetry lists each new name in that filter. Look at the trace once before calling the work
  done: `/rf-traces`

## Files and knowledge

- An upload is an `uploadTargets` entry, never a route taking the bytes (1 MB body cap). `prepare`
  validates before the URL is signed. A file that belongs to your record needs an `owner`, and
  `recordStoredFile` in `confirm`
- Storage is `ctx.storage()`, never `env.FILES`: its prefix is what `tenant.purge` removes
- Knowledge goes through `ingestDocument` / `ingestDocumentFile` with `source: '<id>:<kind>'` and an
  `externalId`, never a `documents` insert. **Visibility defaults to the whole organisation**: one
  person's data passes `userId`, `visibility: 'groups'`, `groupIds: []`. `domain: '<id>'` limits it to
  people who may open your unit, admins included. Pass `reviewerUserId`
- `ingestPlatformDocument` writes what every organisation reads: never tenant data
- **Records you index declare `knowledgeDescription`**: one sentence saying what they are and which questions
  they answer. It joins chat's and agents' prompt whenever `search_knowledge` is offered to someone who may
  open your unit; without it chat does not know your records are there
- `knowledgeEntityTypes`, the facts read from documents: `.claude/rules/kit/knowledge-facts.md`, before you
  write a key
- **Things people look up by name are `searchLists`**, shown in the search box and on `/search`: `kind` is
  `<id>.<name>`, and `find(ctx, { q, limit, signal })` runs as the reader. Filter by `ctx.tenantId` and by what
  they may see, and escape the pattern (`containsPattern`)

## Hooks

- Best-effort, after the commit, idempotent: `onTenantCreated`, `onTenantDeleted`,
  `onTenantStatusChanged`, `afterMembershipEnded`, `onUnitToggled`, `seed`, `seedDemo`. Nothing a tenant
  needs may arrive only this way. Reactivating a suspended organisation restarts nothing: its cancelled
  runs and dropped jobs stay so
- **Queue an email or a job about a removal, a block or a suspension from the after-commit hook**
  (`afterMembershipEnded`, once per act with every ending, never for a `support` row;
  `onTenantStatusChanged`), through its `after.platform`: those jobs run as your unit, so they are not
  refused for the person who acted
- **Part of the operation, and a throw fails it**: `onMembershipEnded` (inside the transaction: write on
  `tx`, no network), `onExternalMemberAdmitted` (the same, for the plugin that offers the role; `event.profile` is
  untrusted input and often absent, so parse it; name the tenant in every query, since RLS may be off) and `onTenantSuspended`. Use them for access that must end with the operation
- `onTenantDeleting` runs before the cascade and may `{ refuse: '<reason>' }`, a 409 nothing overrides; one
  that throws or outlives 10 s is a 409 a global admin may force past. Do nothing irreversible outside
  Postgres there. `onTenantDeleted` is for state the cascade cannot reach: derive a Durable
  Object's name from the tenant id, or it can never be purged

## Queries and cost

- Every query filters by the context's `tenantId`. Raw SQL goes through `rows()` / `affected()`, a pattern from
  input through `containsPattern(q)` (`@rocketflare/kit-sdk/db`), and session state (`SET LOCAL`) only inside a
  transaction. The rest: `.claude/rules/kit/database.md`, "Queries"
- A fact read on every invocation goes through `rememberForRequest`, keyed `<tenantId>:<id>:…` **and by everything
  else its value depends on, the person or the site's visitor included**, and is forgotten by its writes. No query per row (`.claude/rules/kit/api.md`)
- Server code is in every isolate's start-up: load heavy code lazily
  (`.claude/rules/kit/worker-startup.md`)

## Packaging

- The scaffold reaches the engine only through the manifest's `entries`. `plugin upgrade` leaves
  `appOwned` paths alone
- **After any edit to a plugin package, run `pnpm plugin export packages/plugin-<id>`**, then
  `pnpm typecheck` for the workspace: other plugins import its entries
- After changing which assemblies an app-owned package has, run `pnpm plugin add packages/plugin-<id>`
  again. Never edit a barrel by hand
