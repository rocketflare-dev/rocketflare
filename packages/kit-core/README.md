# @rocketflare/kit-core

The multi-tenant server foundation every app runs: database, HTTP, identity, the organisation,
permissions, jobs and cron, events, email, files, observability, the platform interface. Every
other server package builds on it, and the app's routes call its services.

**Not here:** the wire shapes of the kit's routes, records and jobs (`kit-contracts`); models,
prompts, knowledge and chat (`kit-ai`, which also turns stored files into documents: `kit-core`
stores the bytes and the files index); agent runs, run budgets, the audit record and the readers of
traces (`kit-agents`: `kit-core`'s `observability/` writes spans, `kit-agents` reads them against
runs); the MCP server (`kit-mcp`); Cloudflare's implementation of the `Platform` interface
(`kit-platform-cloudflare`); React (`kit-ui`); what a domain or a plugin is handed (`kit-sdk`, which
wraps much of this package). The app's routes, pages and composition stay in `apps/web/src/`.

## Where it sits

Imports: `@rocketflare/kit-contracts`.

Imported by: `@rocketflare/kit-ai`, `@rocketflare/kit-agents`, `@rocketflare/kit-mcp`,
`@rocketflare/kit-platform-cloudflare`, `@rocketflare/kit-sdk`, and the tooling and the test and
eval kits, `@rocketflare/kit-tools`, `@rocketflare/kit-testkit`, `@rocketflare/kit-evals`.

The app imports it too: `apps/web/src/kit.ts` lists kit-core's unit first and passes the role
matrix to it, `apps/web/src/config.ts` composes its config slice, `apps/web/src/api/index.ts`
mounts its middleware and routers, and the app's routes call its services. The eval kit
(`apps/evals`) builds on it as well.

The kit packages are ordered kit-contracts, kit-core, kit-ai, kit-agents, kit-mcp,
kit-platform-cloudflare, kit-ui, kit-sdk, kit-cli. A package imports only packages earlier in that
order, and never the app. kit-core is one tightly connected package on purpose: its areas import
each other (sign-up creates tenants, removing a member ends sessions, the middleware authenticates
and the route helpers read what it set), so it is divided into folders, not into packages.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the standard files: unit, config, schema, relations |
| `activity/` | the organisation's activity log: the writer |
| `admin/` | the global admin console, the one cross-tenant surface |
| `config/` | the config builder every package declares its slice with, the config type registry, the var readers |
| `crypto/` | ids, random tokens, one-way hashes and the canonical JSON they hash |
| `db/` | the database client, tenant scoping, row-level security, the column helpers every table uses, the SQL supplements |
| `email/` | outbound transactional email and its outbox, the inbound email dispatcher, recipient addresses |
| `events/` | plugin events: the registry, emit, subscribers and delivery |
| `features/` | feature flags: the one check a gate makes, where a flag comes from, the stored half |
| `files/` | stored files and uploads: the files index, reading and deleting a file as a person, upload targets, the storage service |
| `home/` | the signed-in Home: the summary that gathers each unit’s sections |
| `http/` | the HTTP layer: router, route helpers, validation, pagination, typed errors, the Hono types |
| `http/middleware/` | every middleware, one file each, mounted in the order api/index.ts gives |
| `identity/` | who a person is and how they prove it: admission, profile, users |
| `identity/sign-in/` | the sign-in flows: magic link, OAuth/OIDC, dev and CLI login, SSO policy |
| `identity/sessions/` | cookie sessions and the session actions |
| `identity/api-keys/` | tenant API keys: verification and administration |
| `identity/providers/` | the OAuth/OIDC provider registry and linked provider identities |
| `identity/idp/` | IdP-managed tenancy and the identity events webhook |
| `jobs/` | the queue and cron: producer, consumer, the cron dispatcher, per-tenant tasks, who a job acts for |
| `notifications/` | in-app notifications |
| `observability/` | tracing, OTLP export, the span store, the logger |
| `org/` | the organisation's structure: the tenant, members, invitations, groups, domain grants and settings |
| `permissions/` | the role matrix and abilities, actors, and row visibility as SQL |
| `platform/` | the Platform interface the runtime implements, and what the host provides |
| `realtime/` | realtime nudges and the WebSocket router |
| `testing/` | neutral platform fakes other packages’ tests build on |
| `units/` | what kit-core reads from a unit, and the unit hooks |

A folder that owns tables keeps them in `<area>/tables/`, one file per table (kit-internal ones in
`<area>/internal/tables/`). Every area's kit-internal modules are in its own `internal/` folder.

## Public, kit-internal and private

Every module has one of three tiers, and its path shows which:

- **Public:** listed in `package.json` `exports` and not under an `internal/` folder. An app, a
  domain or a plugin imports it by name, `@rocketflare/kit-core/<subpath>`
  (`@rocketflare/kit-core/org/members`). The kit records every public name and its signature, and
  changes one only through a deprecation.
- **Kit-internal:** listed in `exports` under an `internal/` folder
  (`@rocketflare/kit-core/permissions/internal/abilities`). Another kit package may import it; an
  app or a plugin never does.
- **Private:** not listed in `exports`, so it does not resolve by name at all. Only this package's
  own files import it, by a relative path (the job handlers, the sign-in providers, the table files
  beside a public schema slice).

An app or a plugin imports public subpaths only. An import containing `/internal/` is wrong
outside the kit, and an import of a private module does not resolve. A plugin reaches most of this
package through `kit-sdk`, not directly.

This package's public modules, by folder:

- root: `unit`, `config`, `schema`, `relations`
- `activity/`: `activity` · `admin/`: `admin-console` · `config/`: `build`, `registry` · `db/`:
  `client`, `supplements` · `files/`: `files`, `upload-targets`, `uploads` · `home/`: `home` ·
  `jobs/`: `validated-jobs` · `notifications/`: `notifications` · `observability/`: `logger`, `telemetry` ·
  `realtime/`: `ws-router` · `units/`: `lazy-handler`, `live-record`, `units` · `platform/`: `host`, `types`
- `http/`: `api-prefixes`, `errors`, `lazy-router`, `pagination`, `route-helpers`, `router`, `types`,
  `validate`;
  `http/middleware/`: every middleware but `internal/`
- `identity/`: `admission`, `profile`, `providers`, `tables/users`; `identity/api-keys/`:
  `api-key-admin`; `identity/idp/`: `identity-events-router`; `identity/providers/`:
  `oauth-providers`; `identity/sessions/`: `cookies`, `session-actions`; `identity/sign-in/`:
  `cli-login`, `dev-login`, `login`, `magic-link-sign-in`, `oauth-sign-in`, `sso-policy`
- `org/`: `domain-grant-admin`, `group-admin`, `invitation-admin`, `invitations`, `members`,
  `tenancy` (`requireMultiTenant`), `tenant-admin`, `tables/tenants`
- `permissions/`: `roles`, `roles-table`, `unit-grants`

## How it works

**A request.** The app's `apps/web/src/api/index.ts` applies the middleware in `http/middleware/`
in a fixed order (errors, request id and logger, config, platform, units, contracts, security
headers, body limits, CORS, CSRF, the database client, public sites, tracing), then mounts each
router behind `authMiddleware`, which resolves the session or API key into `auth` and builds the
person's ability (`permissions/`). A route is thin: it validates (`http/validate.ts`), reads
`withAuthAndDb(c)` (`http/route-helpers.ts`), calls a service and returns. The service asserts its
own permission and does the work. Long work is a job (`jobs/`) or an agent run, never done inside
the request. The detailed order, and why each step sits where it does, is
`src/http/middleware/README.md`.

**A service's shape.** A service is a plain module called as `(db, cfg, logger, …args)`:
dependencies are passed, never imported as process globals, and no service reads `c.env`,
`process.env` or a module-level `config`.

- **Type `db` and `cfg` by the package the service is in, not the app.** A kit-core service takes
  `db: KitDatabase` (`@rocketflare/kit-core/db/client`) and `cfg: CoreConfig`
  (`@rocketflare/kit-core/config`), or a `Pick` of it; a kit-ai, kit-agents or kit-mcp service
  takes its package's view and config (`AiDatabase`/`AiConfig`, `AgentsDatabase`/`AgentsConfig`,
  `McpDatabase`/`McpConfig`), or a lower view when it reads only lower tables. The app's handle, a
  transaction on it and a higher view all fit with no cast, and `db.transaction(tx => …)` on a view
  gives the view. Where the service hands its handle or config outward, to code typed against the
  app's whole schema (a unit hook, a visibility resource's `setGroups`, a plugin's `ssoPolicy` or
  `loginMethods`, a public site's declaration, an entity type's resolver, the tool context
  `toolsFor` builds, an agent's `run(ctx)` context), it widens at that call with
  `asAppDatabase(tx)` / `asAppConfig(cfg)`, never a cast. A context the kit hands to app code
  (`HomeContext`, `PublicCaller`, a route's or job's context) keeps `Database` / `AppConfig`, and
  so does the app's own service code.
- **A binding is never read inside a service.** A capability is a parameter typed from the
  platform (`packages/kit-core/src/platform/types.ts`) or the registered bindings (`RegisteredBindings`,
  `@rocketflare/kit-contracts/registry/registry`). A service that **queues** takes the queue after
  the logger, `createInvitation(db, cfg, logger, jobs, input)`, `decideAccessRequest(db, cfg,
  logger, jobs, input)` (`jobs: JobsQueue | null`, the platform's member, never the whole
  `Platform`; the route passes `platformOf(c).jobs`, a job `ctx.platform.jobs`; `null` means no
  `JOBS_QUEUE`, and `enqueueJob` throws `JobsQueueNotConfiguredError`). A service that **nudges**
  takes `realtime?: Realtime` trailing (`updateTenant(db, tenantId, patch, realtime?)`,
  `notify(db, input, realtime?)`) or inside its `input` (`changeMemberRole`, `removeMember`,
  `acceptInvitation`). Storage comes in as `platformOf(c).storage` (`StorageService | null`, 503
  `storage_not_configured` without the binding); an upload resolves its target's bucket with
  `platform.bucket(binding, s3Name)` and signs through the store's `presignPut`, never a bucket
  binding, `createR2Storage` or `presignUrl` (those are kit-platform-cloudflare's).
- **The only paths to a binding** are the platform's members: `enqueueJob` → `platform.jobs`,
  the realtime nudges → `platform.realtime`, kit-ai's model resolver → `ai_configs` /
  `agent_models` / the `AI` binding, kit-agents' runs → `platform.runs`, and `sendEmail(cfg,
  logger, message, mailer?)` (`email/outbound.ts`) → `platform.mailer` (the `EMAIL` binding under
  `EMAIL_SENDER=cloudflare`). A caller with a platform in reach always passes it: without it a
  `cloudflare` deployment logs the mail instead of sending it.
- **A lock or a rate limit is the platform's store passed in**: `locks: Locks | null` (the route's
  `platformOf(c).locks`, required), and the service calls `operationLock` with the key, so the key,
  the 409 and the release on every path are the service's. A rate limit is the same,
  `rateLimiter: RateLimiter | null` (`recipientMailAllowed`, kit-ai's `testAiConfigAs`, the MCP
  server's context). Never the whole `Platform`, never a KV.

**Entry points a route calls.** The organisation's services (`org/group-admin.ts`,
`org/domain-grant-admin.ts`, `identity/api-keys/api-key-admin.ts`, `org/members.ts`,
`org/invitation-admin.ts`, `org/tenant-admin.ts`, `identity/profile.ts`,
`admin/admin-console.ts`) each take `{ db, tenantId, auth, … }` (never the Hono `Context`),
assert their CASL action from `auth.ability` first, then `requireUuid` on a raw path id (so 403
comes before 404), and return `{ items, total }` for a list. The plain helpers they call
(`org/internal/groups.ts`, `org/internal/domain-grants.ts`, `org/internal/domain-settings.ts`)
assert nothing and stay `(db, tenantId, …)` for other callers.

- Effects are arguments: `defer` (activity rows), `realtime` (nudges, after the write), and for a
  grant or settings change `audit`, a `GovernanceAuditWriter` (kit-agents' `recordAudit`), called
  with the transaction so the change and its record commit together. A kit-core service never
  imports kit-agents; the route hands the writer in.
- **Who acts.** A service that touches a tenant's rows gets the caller's `Actor` from the context
  it already takes (a scope's `auth` picks `'actor'` beside `'ability'`; a job or agent context
  carries `ctx.actor`) and adds a parameter typed `Actor` only where there is no context. Every
  record it writes names that actor: `recordActivityAs(db, input, auth.actor)` (never the
  deprecated `recordActivity`, which records none), `recordAudit({ …, actor })`. The actor
  argument is required: `null` is written only where no actor exists (a sign-in before an ability
  is built, the IdP's identity events, the seed), and the call says so.
- kit-ai's, kit-agents' and kit-mcp's entry points follow the same shape: kit-ai's
  `spend/usage.ts`, `prompts/prompt-admin.ts`, `models/agent-models.ts`, `chat/conversations.ts` and
  `knowledge/facts/facts-admin.ts`; kit-agents' `evals/traces.ts`, `evals/evals.ts`,
  `evals/feedback.ts` and `budgets/budgets.ts`; kit-mcp's `admin.ts`. A tenant flag the mount
  gates on is checked again before the action (`knowledge-facts`, `mcp`: 404 `feature_disabled`,
  as the mount answers).
- The inbox (`notifications/notifications.ts`: `listMyNotifications`, `countMyUnread`,
  `markMyNotificationsRead`) and the feed (`activity/activity.ts`: `listActivity`, `read
  ActivityEvent` held by the tenant role in the core matrix, `holdsIn`) follow the same shape.
- `org/members.ts` asserts in place (`listMembers({ db, tenantId, auth }, query)`, `changeMemberRole`
  and `removeMember` from `input.actor.ability`; `targetUserId` is the raw path id). The invitation
  and tenant entry points live beside their plain helpers (`org/invitation-admin.ts` over
  `org/invitations.ts`, `org/tenant-admin.ts` over `org/tenants.ts`), which other callers (seeds,
  the session answer, the accept flow) use unchecked. Owner-only is `isOwnerLevel`, never a CASL
  action; any other role rule is the matrix's (`holdsIn`, `seesAllRows`, `rolesThatCan`), never a
  role name (a kit-repository test lists the few comparisons that stay).
- What is about the whole account (`createTenantAs`, `listMyPendingInvitations`, `requestAccessAs`)
  asserts `assertAccountSession` (`identity/api-keys/internal/api-key-session.ts`, 403
  `insufficient_scope` for an API key) itself, as well as the route's `withAccountAuth`.
  `createApiKeyAs` asserts it too: only a signed-in session creates a key.
- **`admin/admin-console.ts` asserts `assertGlobalAdmin(auth)` first in every entry point**, the
  same 403 as `globalAdminMiddleware`, so a remounted or rewritten admin router exposes nothing;
  then `requireMultiTenant` (`org/tenancy.ts`), `requireFeatureKey`, `requireUuid` and the
  refusals. Support enter and leave take `refreshAuth` (the route's `() => resolveCookieAuth(c)`)
  to answer the session the change produced. `admin/internal/admin.ts`,
  `features/internal/features.ts` and `org/tenants.ts` stay the unchecked operations seeds, evals
  and tests call.

**The organisation's life cycle.**

- **Creating a tenant**: `onTenantCreated` (`org/internal/tenant-creation.ts`) runs after the
  commit: every unit's hook in the list it is handed (`units`, required: the route's `unitsOf(c)`,
  a job's `ctx.units`), each best-effort in its own try/catch and handed the new tenant's
  `features` (`newTenantFeatures(db, cfg, host, tenantId)`, resolved for that tenant once it has
  committed, never the creator's selected organisation's).
- **Hooks that are part of an operation**, `onTenantSuspended` and `onMembershipEnded`, run
  through `units/unit-hooks.ts` with no try/catch, at a fixed point (after the suspension's status
  write; inside the membership's transaction). That is how a kit-core service reaches the agents'
  runs and the MCP connections without importing them. The after-commit hooks,
  `afterMembershipEnded` (`runAfterMembershipEndedHooks`, once per act with every ending) and
  `onTenantStatusChanged`, are best-effort, each unit in its own try/catch, handed
  `afterCommitFor(unit, after)`: a platform whose jobs carry the unit's system stamp.
- **Deleting a tenant**: `deleteTenant` (`org/tenants.ts`) proves the queue binding
  (`requireJobsQueue`) before the `DELETE` (a deployment that cannot purge must fail while the
  tenant still exists), then, given the units, awaits every unit's `onTenantDeleting`
  (`runTenantDeletingHooks`, `units/unit-hooks.ts`: 10 s each, a refusal 409
  `tenant_deletion_refused`, a throw or timeout 409 `tenant_deletion_hook_failed` unless a global
  admin's `force`), then deletes and enqueues `tenant.purge` with the id and slug
  (`org/tenant-purge.ts`, `src/jobs/README.md`).

**Realtime** (`realtime/internal/realtime.ts`). The only caller of the hub: `nudge(realtime,
event)` (tenant-wide), `nudgeUser(realtime, userId, event)`, `nudgeUsers(realtime, userIds, event)`
and the `close*Sockets` helpers. A `Realtime` is `{ defer, hub }`; `hub` is the invocation's
`platform.realtime` (a `RealtimeHub`, `packages/kit-core/src/platform/types.ts`), built over the Durable Object
namespace by kit-platform-cloudflare's `realtime.ts`; this module never imports the Durable Object.
Every nudge goes through `realtime.defer` (`waitUntil`), is never awaited on the response path,
and is a no-op without a hub (`hub: null`). In a Workflow step there is no `waitUntil`: use
`createStepRealtime(hub, logger)` (kit-agents) and await `.settle()`; a queue handler uses
`collectingRealtime(ctx.platform?.realtime ?? null)` and awaits `.flush()`. Build events with
`realtimeEvent(type, tenantId, payload?)`. The event types and the query-key invalidation map
(`REALTIME_INVALIDATIONS`) are built by `@rocketflare/kit-contracts/registry/realtime` and
composed for the app in `packages/shared/src/realtime.ts`: add a type there, never in a route. The
payload is a nudge (`{ id }`, or `{ entity, id }` for `entity.changed`); the client re-queries.
Emit after the transaction commits (`acceptInvitation` defers its two nudges past the
`db.transaction`). `realtime/ws-router.ts` is the `/ws` router the app mounts.

**Feature flags** (`features/`).

- **One check**: `hasFeature(auth, name)` (`features/internal/flags.ts`, kit-internal) reads the request's
  resolved `features`, never the CASL ability. `@rocketflare/kit-sdk/auth` and the plugin API
  re-export this same function.
- **One seam**: `resolveFeatures(cfg, host, flagRows, { tenantId, userId })`
  (`features/internal/resolve.ts`) is the only place the two layers combine:
  `deploymentFeatures(cfg, units)` (`FEATURES_ENABLED` plus each unit's own
  `deploymentFeatures`; fail-closed, consulted only for an `environmentGated` flag) and the
  `feature_flags` / `tenant_feature_overrides` rollout. `host` (`HostSlice<'features'>`,
  `packages/kit-core/src/platform/host.ts`) carries the app's units and its contracts as one value: the request's
  `hostOf(c)`, a job's or plugin's `ctx`, `kit` in a script (the flag registry is
  `host.contracts.features`, never the composer). `tenantFeatures(db, cfg, host, …)`,
  `listFeatureFlags`, `updateFeatureFlag`, `memberAbility`, `requesterCan`, `runRequester`,
  `admitUser`, `onNoTenant` and `reconcileIdpClaims` take it the same way, and one reading the
  contracts alone keeps taking `contracts` (`setTenantOverride(db, contracts, …)`). A third source
  unions in there and no consumer changes. `[]` without a tenant.
- **Keys are code**: `CORE_FEATURES` and the metadata in `CORE_FEATURE_FLAGS`
  (`@rocketflare/kit-contracts/registry/features`). No migration; an orphaned row is inert
  (`listFeatureFlagRows` returns every row and the registry ignores a key it does not declare); no
  create endpoint by design.
- **`featureBucket` is a wire format**: changing the hash, separator or modulus reshuffles every
  live rollout (golden vectors in `packages/kit-core/tests/config/features.test.ts`). Never hash the
  percentage in: that is what keeps a rollout monotonic.
- The admin console's flag entry points sit behind `globalAdminMiddleware` in the app's
  `apps/web/src/api/routes/admin.ts`, over `admin/admin-console.ts` (which asserts again); the
  override entry points call `requireMultiTenant`, the list and `PATCH` do not.
  `GET /api/features` is the member-level effective list (and the CLI's: a bearer key cannot reach
  `/api/admin/*`).
- Never gate a surface on the ability (`access Feature:<name>`): read `auth.features`
  (`packages/kit-core/src/permissions/README.md`).

**Row visibility** is `packages/kit-core/src/permissions/internal/access.ts`: `accessScopeOf(auth)`, a resource's
predicate ANDed with the tenant predicate, never replacing it, and a hidden row answering the same
404 as an absent one. The whole of it, with the drizzle gotchas, is in
`packages/kit-core/src/permissions/README.md`.

**Area guides.** The areas with more to say than fits here have their own guide beside their code,
loaded with it:

- `src/permissions/README.md`: the role matrix, an app's own roles, conditions and the actor, the
  matrix table, domain grants, row visibility, adding a subject.
- `src/db/README.md`: opening a database, schema slices and views, the driver seam, row-level
  security, adding a kit table. `src/db/TABLES.md`: every kit table, by owning package.
- `src/http/middleware/README.md`: the middleware order and what each step sets, the error codes,
  adding a middleware.
- `src/jobs/README.md`: the producer and consumer, adding a job type, the handler contract, cron,
  and every kit job.

## Where a new thing goes

The rule: a thing goes in the area whose noun it is about, and an app's own thing goes in the app,
never here.

- **A new table:** `<area>/tables/<table>.ts` in the area that owns the concept, re-exported from
  `schema.ts` (`packages/kit-core/src/db/README.md`, "Adding a kit table"). An app's table goes in its domain
  (`.claude/rules/kit/database.md`).
- **A new service function:** the module of its concept (`org/members.ts` for members); an entry
  point a route calls follows "Entry points a route calls" above. A new concept with no module yet
  is a new module in its area, kebab-case, one concept per module.
- **A new route:** not here. A route is the app's (`apps/web/src/api/routes/`, or a domain's
  `server/`), calling a service here. A router the app mounts whole lives in its area and ends in
  `-router` (`realtime/ws-router.ts`).
- **A new job:** a handler module named after the job type in the area that owns the job, its
  variant in `kit-contracts`, its entry in `unit.ts` (`src/jobs/README.md`).
- **A new cron task:** a task on `unit.ts`'s `scheduledTasks` under an expression both tomls carry,
  hourly or slower.
- **A new config key:** `config.ts`, the slice of the lowest package that reads it.
- **A new middleware:** `http/middleware/<name>.ts`, inserted in `apps/web/src/api/index.ts` at the
  step whose inputs it needs (`src/http/middleware/README.md`).
- **A new permission subject:** `packages/kit-core/src/permissions/README.md`, "Adding a subject". A domain's or a
  plugin's noun is its own unit's `subjects` and `grants`, never this matrix.
- **A new platform capability:** a member of `Platform` in `packages/kit-core/src/platform/types.ts`, implemented in
  `kit-platform-cloudflare` and faked in `testing/`.
- **A new fake for tests:** `testing/`, kit-internal unless an app's tests need it.

## Rules you must not break

- **Tenant isolation.** Every query filters by `tenantId` from the auth context, never from the
  body or the query, and every tenant table calls `tenantIsolation()`
  (the rls-coverage kit check, `packages/kit-testkit/checks/api/rls-coverage.test.ts`). Cross-tenant SQL lives only in the admin console
  and the pre-tenant sign-in paths, each pinned in `packages/kit-testkit/checks/config/unscoped-allowlist.test.ts`.
- **The driver seam.** `packages/kit-core/src/db/client.ts` is the only place the `postgres` and `neon` drivers differ;
  raw results go through `rows()` / `affected()`, errors through `pgErrorCode()` /
  `isUniqueViolation()` (`packages/kit-testkit/checks/config/driver-results.test.ts`, and the conformance suite
  in the driver kit check, `packages/kit-testkit/checks/driver/`, under both drivers).
  Both drivers are peer dependencies: the app's `apps/web/package.json` names the versions the
  Worker bundles (`uiBuildReport`, in its `vite.config.ts`, dedupes them); the package's own tests use its
  `devDependencies`. An app pins a driver with a pnpm override, so the workspace holds one version
  (two would give `drizzle-orm` two copies).
- **Routes enqueue, never run.** Long work is a job or an agent run; side effects that outlive the
  response go through `defer` (`waitUntil`); concurrency is a database claim row, never a `Map`.
- **Errors are thrown** (`http/errors.ts`), never hand-rolled `c.json({ error })`;
  `http/middleware/error-handler.ts` is the one place they become the envelope `{ error,
  statusCode, code?, details? }`.
- **A security check never lives only in a route.** A service asserts its own ability and checks a
  raw id after it (403 before 404), so a rewritten route cannot drop it. Owner-only checks are
  `isOwnerLevel`, never `manage Tenant` (`packages/kit-core/tests/api/role-rules-backstops.test.ts`).
- **No platform in the neutral code.** Nothing here reads `process.env`, imports `node:*` or names a
  Cloudflare type; a binding reaches a service only as a platform member
  (`packages/kit-platform-cloudflare/tests/config/platform-jobs.test.ts` and the other `platform-*` tests).
- **Nothing reads the unit list at import.** Every reader takes the list as a required argument
  (`unitsOf(c)`, `ctx.units`); an `undefined` entry fails at the read as `UnitListError`
  (`packages/kit-core/tests/config/units-import-order.test.ts`).
- **A flag is configuration, not an ability.** Gate on `auth.features`, never on
  `access Feature:<name>`.
- **The matrix is checked at start.** `checkMatrix` refuses an app matrix that breaks the owner's
  governance or support's limits. An app proves its own matrix with the roles conformance suite
  (`@testkit/conformance/roles`, run by the roles kit check,
  `packages/kit-testkit/checks/api/roles-conformance.test.ts`).

## Testing it

The package's tests live in it, under `tests/<project>/`, and run in the package projects
(`pkg-*`, the counterparts of `api`, `ui`, `config`) over the test kit's fixture app
(`packages/kit-testkit/kit-app/`), never over the checkout's app. A test reaches its own package by a
relative path (its private modules included), another kit package by name (a public or
`internal/` entry, never a relative path out), the test kit by `@rocketflare/kit-testkit/…`, and
the fixture app by `@kit-app/<module>` (never `@/…`). `devDependencies` names the kit packages the tests import beyond the
package's own dependencies. In the kit repository, kit-only
tests hold that list and the import rule. The API tests need the test database (`pnpm test` starts it).

`tests/api/` (database-backed: members, invitations, groups, tenants, the sign-in
flows, jobs, cron, uploads, row-level security, the role pins in `tests/api/__pins__/`) and
`tests/config/` (pure: features, units, permissions). The database conformance suite runs as a
kit check (`packages/kit-testkit/checks/driver/`, under both drivers). Neutral fakes for other packages'
tests are in `src/testing/`.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app the
gate never runs them, an edited package's included: they ran when the kit released it
(`docs/CONCEPTS.md` §13.6). To run them in an app (after editing the package, or after an upgrade merged a release into the edit): `pnpm test --kit kit-core api config packages/kit-core/tests`
(`all` names every package).
`@rocketflare/kit-tools/gate/test-tiers` answers which packages run.

- All of them: `pnpm test api config packages/kit-core/tests`.
- One file: `pnpm test api packages/kit-core/tests/api/members.test.ts`.
- A pure test: `pnpm test config packages/kit-core/tests/config/features.test.ts`.
- The driver conformance suite: `pnpm test driver`.
- The package alone: `pnpm --filter @rocketflare/kit-core typecheck`.
