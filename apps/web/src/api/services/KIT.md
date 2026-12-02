# Services

Plain modules; routes validate → authorise → call a service → respond. AI lives in `ai/`
(`ai/CLAUDE.md`), agent runs in `agents/` (`agents/CLAUDE.md`).

## Shape

- Signature `(db, cfg, logger, …args)` — dependencies are passed, never imported as process
  globals. No service reads `c.env`, `process.env` or a module-level `config`
- **Type `db` and `cfg` by the package the service is in, not the app.** A kit-core service takes
  `db: KitDatabase` (`@/db/client`) and `cfg: CoreConfig` (`@/kit-config/core`), or a `Pick` of
  it; an `ai/` or `knowledge/` service takes its kit-ai context's view (`AiSpendDatabase`,
  `AiInferenceDatabase`, `AiKnowledgeDatabase`, `AiDatabase`) and `AiConfig` (`ai/config.ts`); an
  `agents/` service `AgentsDatabase` and `AgentsConfig` (`agents/config.ts`), an `mcp/` one
  `McpDatabase` and `McpConfig` (`mcp/config.ts`) — or a lower view when it reads only lower tables. The app's handle, a transaction on it and a higher view all fit with no cast, and
  `db.transaction(tx => …)` on a view gives the view. Where the service hands its handle or config
  OUTWARD, to code typed against the app's whole schema (a unit hook, a visibility resource's
  `setGroups`, a plugin's `ssoPolicy` or `loginMethods`, a public site's declaration, an entity
  type's resolver, the tool context `toolsFor` builds, an agent's `run(ctx)` context), widen at that call with `asAppDatabase(tx)` / `asAppConfig(cfg)`, never a
  cast. A context the kit hands to app code (`HomeContext`, `PublicCaller`, a route's or job's
  context) keeps `Database` / `AppConfig`, and so does the app's own service code
- A binding (KV, Queue, R2, AI) is a parameter typed from the bindings (`RegisteredBindings`,
  `@rocketflare/shared/kit/registry`: the app's `Cloudflare.Env`), and a new READ of one off `env`
  outside the shell is refused in the kit repository (its `binding-read` ratchet). A service that
  **queues** takes the queue after the logger — `createInvitation(db, cfg, logger, jobs, input)`,
  `decideAccessRequest(db, cfg, logger, jobs, input)` (`jobs: JobsQueue | null`, the platform's
  member, never the whole `Platform`; the route passes `platformOf(c).jobs`, a job
  `ctx.platform.jobs`; `null` = no `JOBS_QUEUE`, and `enqueueJob` throws
  `JobsQueueNotConfiguredError`). A service that **nudges** takes `realtime?: Realtime` trailing
  (`updateTenant(db, tenantId, patch, realtime?)`, `notify(db, input, realtime?)`) or inside its
  `input` (`changeMemberRole`, `removeMember`, `acceptInvitation`)
- Storage routes pass the seam in: `platformOf(c).storage` → `StorageService | null`, 503
  `storage_not_configured` without the binding; an upload resolves its target's bucket with
  `platform.bucket(binding, s3Name)` and signs through the store's `presignPut` — never a bucket
  binding, `createR2Storage` or `presignUrl` here (those are `platform/cloudflare/storage.ts`)
- The only paths to a binding: `jobs.ts` (`enqueueJob`) → the platform's queue (`platform.jobs`,
  never the binding), `realtime.ts` (`nudge*`) →
  the platform's hub (`platform.realtime`, never the binding), `ai/resolve.ts` → `ai_configs` / `agent_models` / `AI`, `agents/runs.ts` →
  the platform's run engine (`platform.runs`, never the binding), `email.ts`
  (`sendEmail(cfg, logger, message, mailer?)`) → the platform's sender (`platform.mailer`, the
  `EMAIL` binding under `EMAIL_SENDER=cloudflare`). A caller with a platform in reach always passes
  it: without it a `cloudflare` deployment logs the mail instead of sending it
- **Deleting a tenant**: `deleteTenant` proves the queue binding (`requireJobsQueue`) BEFORE the
  `DELETE` — a deployment that cannot purge must fail while the tenant still exists — then enqueues
  `tenant.purge` with the id and slug (`../queues/CLAUDE.md`)
- `utils/db/tenant-helpers.ts` `onTenantCreated` is post-commit: every unit's hook in the list it is
  handed (`units`, required — the route's `unitsOf(c)`, a job's `ctx.units`), each best-effort in
  its own try/catch and handed `features`. The hooks that are PART of an operation —
  `onTenantSuspended`, `onMembershipEnded` — run through `unit-hooks.ts` with no try/catch, at a
  fixed point (after the suspension's status write; inside the membership's transaction): that is
  how a core service reaches the agents' runs and the MCP connections without importing them

## Org entry points a route calls (`group-admin.ts`, `domain-grant-admin.ts`, `api-keys.ts`, `members.ts`, `invitation-admin.ts`, `tenant-admin.ts`, `profile.ts`, `admin-console.ts`)

- Each takes `{ db, tenantId, auth, … }` (never the Hono `Context`), asserts its CASL action
  from `auth.ability` FIRST, then `requireUuid` on a raw path id — so 403 before 404 — and returns
  `{ items, total }` for a list. The plain helpers they call (`groups.ts`, `domain-grants.ts`,
  `domain-settings.ts`) assert nothing and stay `(db, tenantId, …)` for other callers
- Effects are arguments: `defer` (activity rows), `realtime` (nudges, after the write), and for a
  grant or settings change `audit` — a `GovernanceAuditWriter`, the agents layer's `recordAudit`,
  called with the transaction so the change and its record commit together. A core service never
  imports `agents/`; the route hands the writer in
- **Who acts**: a service that touches a tenant's
  rows gets the caller's `Actor` from the context it already takes — a scope's `auth` picks
  `'actor'` beside `'ability'` (`Pick<AuthContext, 'ability' | 'actor'>`), a job or agent context
  carries `ctx.actor` — and adds a parameter typed `Actor` only where there is no context. Every
  record it writes names that actor: `recordActivityAs(db, input, auth.actor)` (never the
  deprecated `recordActivity`, which records none), `recordAudit({ …, actor })`. The actor
  argument is required: `null` is written only where no actor exists — a sign-in before an
  ability is built, the IdP's identity events, the seed — and says so at the call
- `group-admin.ts` imports `access.ts` (`countGroupGrants`) and so lives apart from `groups.ts`,
  which `access.ts` imports: putting the refusal in `groups.ts` would close a module cycle
- The AI, agents and MCP layers follow the same shape: `ai/{usage,prompt-admin,agent-models,conversations}.ts`,
  `knowledge/facts-admin.ts`, `traces.ts`, `evals.ts`, `feedback.ts`, `budgets.ts`, `mcp/admin.ts`
  (each listed in its directory's CLAUDE.md). A tenant flag the mount gates on is checked again
  BEFORE the action (`knowledge-facts`, `mcp`: 404 `feature_disabled`, as the mount answers)
- The inbox (`notifications.ts` `listMyNotifications` / `countMyUnread` /
  `markMyNotificationsRead`) and the feed (`activity.ts` `listActivity`, `read ActivityEvent`
  held by the tenant role in the core matrix, `holdsIn`) follow the same shape
- `members.ts` asserts in place (`listMembers({ db, tenantId, auth }, query)`, `changeMemberRole`
  / `removeMember` from `input.actor.ability`; `targetUserId` is the RAW path id). The invitation
  and tenant entry points live beside their plain helpers (`invitation-admin.ts` over
  `invitations.ts`, `tenant-admin.ts` over `tenants.ts`), which other callers (seeds, the session
  answer, the accept flow) use unchecked. Owner-only is `isOwnerLevel` — never a CASL action;
  any other role rule is the matrix's (`holdsIn`, `seesAllRows`, `rolesThatCan`), never a role name
  (`tests/kit-only/role-name-comparisons.test.ts`)
- What is about the whole account (`createTenantAs`, `listMyPendingInvitations`, `requestAccessAs`)
  asserts `assertAccountSession` (`auth/api-key-session.ts`, 403 `insufficient_scope` for an API
  key) itself, as well as the route's `withAccountAuth`
- A lock is the platform's lock store passed in (`locks: Locks | null`, the route's
  `platformOf(c).locks`, REQUIRED); the service calls `operationLock` with the key, so the key, the
  409 and the release on every path are the service's. A rate limit is the same:
  `rateLimiter: RateLimiter | null` (`recipientMailAllowed`, `testAiConfigAs`, the MCP server's
  `McpServerContext`). Never the whole `Platform`, never a KV
- **`admin-console.ts` asserts `assertGlobalAdmin(auth)` FIRST in every entry point** — the same
  403 as `globalAdminMiddleware`, so a remounted or rewritten admin router exposes nothing — then
  `requireMultiTenant` (`utils/core/tenancy.ts`), `requireFeatureKey`, `requireUuid` and the
  refusals. Support enter/leave take `refreshAuth` (the route's `() => resolveCookieAuth(c)`) to
  answer the session the change produced. `admin.ts`, `features.ts` and `tenants.ts` stay the
  unchecked operations seeds, evals and tests call

## Realtime (`realtime.ts`)

- The **only** caller of the hub: `nudge(realtime, event)` (tenant-wide),
  `nudgeUser(realtime, userId, event)`, `nudgeUsers(realtime, userIds, event)` and the
  `close*Sockets` helpers. A `Realtime` is `{ defer, hub }`; `hub` is the invocation's
  `platform.realtime` (a `RealtimeHub`, `src/platform/types.ts`), built over the namespace in
  `src/platform/cloudflare/realtime.ts` — this file never imports the Durable Object
- Every nudge goes through `realtime.defer` (`waitUntil`), is never awaited on the response path and
  is a no-op without a hub (`hub: null`). In a Workflow step there is no `waitUntil`: use
  `createStepRealtime(hub, logger)` and await `.settle()`; a queue handler uses
  `collectingRealtime(ctx.platform?.realtime ?? null)` and awaits `.flush()`
- Build events with `realtimeEvent(type, tenantId, payload?)`. Types and the query-key invalidation
  map (`REALTIME_INVALIDATIONS`) live in `@rocketflare/shared/realtime` — add a type there, never in
  a route. The payload is a nudge (`{ id }`, or `{ entity, id }` for `entity.changed`); the client
  re-queries
- Emit **after** the transaction commits (`acceptInvitation` defers its two nudges past the
  `db.transaction`)

## Visibility (`access.ts`)

- `accessScopeOf(auth)` → `{ tenantId, userId, groupIds, bypass, domains }` (`bypass` =
  `seesAllRows`, the role property; `domains` = `auth.domains`, the units whose knowledge collections it reads —
  applied to admins too; absent reads `core` only unless `bypass`, which is maintenance).
  A prompt's read rule is `prompt-visibility.ts` (`canSeePrompt`), not a predicate: the registry is code.
  A resource's predicate is **ANDed with the tenant predicate and never replaces it**; a hidden row
  is the SAME 404 as an absent one. `fullAccessScope(tenantId)` is for maintenance paths only
- A restrictable resource is a `VisibilityResource` (`{ key, noun, usageKey, predicate, setGroups,
  grantRows, countGrants }`) on a unit's `visibilityResources`: documents are the kit AI unit's
  (`ai/document-visibility.ts`: `documentVisibility`, `visibleDocuments`), then each plugin's
  `ServerPlugin.visibilityResources`, composed by `visibilityResources(units)` over the list the
  caller holds (`visibilityResourceFor(units, kind)` for one; no units, no resource).
  `setResourceGroups` / `grantsForResources` / `countGroupGrants` dispatch through it — never an
  `if (kind === …)` branch; an unknown kind throws. The 409 `group_in_use` count includes every one
- Drizzle: the EXISTS subquery uses a LITERAL alias (a column object renders with whatever table
  alias is in scope where the fragment lands — wrong rows, still compiles), and a raw predicate
  cannot go into `db.query.X.findFirst` (it renames the table) — use `db.select()`
- A value a plugin needs at module scope lives in the leaf `access-sql.ts` and is re-exported here,
  or the plugin barrel cycle leaves it `undefined` at import

## Feature flags (`features.ts`, `../../permissions/features.ts`)

- **One seam**: `resolveFeatures(cfg, host, flagRows, { tenantId, userId })` is the only place the
  two layers combine — `deploymentFeatures(cfg, units)` (`FEATURES_ENABLED` plus each unit's own
  `deploymentFeatures`; fail-closed, consulted only for an `environmentGated` flag) and the
  `feature_flags` / `tenant_feature_overrides` rollout. `host` (`HostSlice<'features'>`,
  `platform/host.ts`) carries the app's units and its contracts as ONE value: the request's
  `hostOf(c)`, a job's or plugin's `ctx`, `kit` in a script (the flag registry is
  `host.contracts.features`, never the composer); `tenantFeatures(db, cfg, host, …)`,
  `listFeatureFlags`, `updateFeatureFlag`, `memberAbility`, `requesterCan`, `runRequester`,
  `admitUser`, `onNoTenant` and `reconcileIdpClaims` take it the same way, and one reading the
  contracts alone keeps taking `contracts` (`setTenantOverride(db, contracts, …)`);
  `newTenantFeatures(db, cfg, host, tenantId)` is what a new organisation's `onTenantCreated`
  hooks are handed — resolved for THAT tenant once it has committed, never the creator's selected
  organisation's. A third source unions in there and no consumer changes. `[]` without a tenant
- **Keys are code**: `CORE_FEATURES` (`@rocketflare/shared/permissions`) + metadata in
  `CORE_FEATURE_FLAGS` (`@rocketflare/shared/features`). No migration; an orphaned row is inert
  (`listFeatureFlagRows` returns every row and the registry ignores a key it does not declare);
  no create endpoint by design
- **`featureBucket` is a wire format** — changing the hash, separator or modulus reshuffles every
  live rollout (golden vectors in `tests/config/features.test.ts`). Never hash the percentage in:
  that is what keeps a rollout monotonic
- Admin CRUD is `routes/admin.ts` behind `globalAdminMiddleware`, over `admin-console.ts` (which
  asserts the flag again); the override entry points call `requireMultiTenant`, the list and
  `PATCH` do not. `GET /api/features` is the member-level
  effective list (and the CLI's — a Bearer key cannot reach `/api/admin/*`)
