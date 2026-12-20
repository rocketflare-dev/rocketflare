# CONCEPTS: what the kit does

One section per subsystem: what it does, what you could get wrong, and its **Known gaps**. Check here before assuming a
capability exists, and update it when you change one. Rules are in `.claude/rules/kit/`, folder guides in each `KIT.md` and
package `README.md`, setup in `SETUP.md`, deployment in `docs/DEPLOY.md`.

This document is the kit's, and `kit:upgrade` replaces it. An app records its own capabilities in `docs/app/CONCEPTS.md` (§13).

| § | Section | § | Section |
|---|---|---|---|
| 1 | [Tenancy](#1-tenancy) | 9 | [AI layer](#9-ai-layer) |
| 2 | [Auth](#2-auth) | 10 | [Deployment](#10-deployment) |
| 3 | [API shell](#3-api-shell) | 11 | [CLI](#11-cli) |
| 4 | [Database](#4-database) | 12 | [Shared package](#12-shared-package) |
| 5 | [Background work and realtime](#5-background-work-and-realtime) | 13 | [The kit and the app](#13-the-kit-and-the-app) |
| 6 | [Email and storage](#6-email-and-storage) | 14 | [Definition of done](#14-definition-of-done-for-the-kit) |
| 7 | [UI shell](#7-ui-shell) | 15 | [Feature flags](#15-feature-flags) |
| 8 | [Analytics](#8-analytics) | 16 | [Plugins](#16-plugins) |
|  |  | 17 | [Connectors](#17-connectors) |
|  |  | 18 | [Security testing](#18-security-testing) |
|  |  | 19 | [MCP server](#19-mcp-server) |
|  |  | 20 | [App domains](#20-app-domains) |
|  |  | 21 | [The kit's API](#21-the-kits-api-what-is-public-who-acts-what-conformance-proves) |

---

## 1. Tenancy

**Every row of domain data belongs to a tenant, and the schema is the same for one tenant or many.**

- **`TENANCY_MODE`** is `multi` (a person joins many organisations; the session holds the current one) or
  `single` (one organisation, and every admitted person joins it). In `single`, multi-only routes answer
  404 `tenancy_mode_single`. Switching to `multi` needs no migration. `TENANT_ADMIN_EMAILS` (`single`
  only) makes a first join `admin`; it never promotes or demotes an existing member
- **Who gets in: `SIGNUP_MODE`** is `invite_only` (default), `approval` (files an access request) or `open`
  (gives a personal organisation). An uninvited person lands on `/pending`. `TENANT_CREATION=admin_only`
  closes self-service creation. `MAX_OWNED_TENANTS_PER_USER` bounds what one person may own, and create in
  a day
- **`ALLOWED_EMAIL_DOMAINS`** is the outer fence: outside it nobody signs in, is invited or is provisioned,
  and an existing API key or MCP grant stops working. It matches a whole domain, so list each subdomain.
  `BOOTSTRAP_ADMIN_EMAILS` always pass. It does not end a session that already exists: block the person in
  `/admin`, or remove the member
- **Roles.** `owner | admin | member`, plus `support` (a global admin visiting, visible to the customer), plus
  any role the app declares in `APP_ROLES` (`packages/shared/src/units.ts`). `users.isGlobalAdmin` is a
  platform flag. The matrix is app data, `kit.roles` in `src/kit.ts`. Changing a cell, a condition or a
  role: `docs/ROLES.md`. Deleting the tenant, changing its slug and granting `owner` check for an owner
  explicitly, whatever the matrix says. `rank` orders roles and grants nothing
- **A confined role** (`confinedTo: ['/api/<prefix>']`, for an outside party) resolves only under its
  prefixes. Every other door answers 403 `role_confined`, its API keys and MCP tokens never resolve, and
  it starts no agent run. Confinement shuts doors; its cells still come from the matrix
- **A stored role the app no longer declares** grants nothing, and stays in the roster for an owner to change
- **Admin area.** `/admin` and `/api/admin/*` are the only cross-tenant surface, for global admins. Entering
  an organisation creates a real `support` membership, which goes when the flag does
- **Invitations carry authority.** Only an owner may invite an owner, and an invitation is accepted only
  while its issuer could still issue it. Removing, demoting or blocking a person revokes what they could no
  longer issue. Resends and daily mail are capped
- **A suspended organisation** is closed to its members (403 `tenant_suspended`) and runs no agents: queued
  and waiting runs are cancelled, queued jobs are dropped unrun. Reactivating restarts nothing
- **Deleting an organisation** cascades in Postgres, then the `tenant.purge` job removes its files and runs
  each plugin's `onTenantDeleted`
- **A unit is asked before the delete** (`onTenantDeleting`). A refusal is 409 `tenant_deletion_refused` and
  nothing overrides it. A hook that throws or outlives 10 s is 409 `tenant_deletion_hook_failed`, which a
  global admin may force past
- **Groups and visibility.** A restrictable resource has a `visibility` column (`tenant | groups`) and a
  junction table. **The column decides and the rows only grant**: `groups` with no rows means owners and
  admins only. The predicate is ANDed with the tenant predicate. Groups grant read only on kit resources
- **Domain grants** give a group `member` or `admin` inside one unit, and only that unit's own subjects
  follow. In a unit, ask `ctx.isUnitAdmin` or `seesAllRows(auth, unitId)`; `ctx.isAdmin` keeps the tenant
  role. A call to another unit's public function is not gated by that unit's grants: `dependsOn` is a
  declared data flow
- **The unit a run or a thread belongs to** (`agent_runs.domain`, `conversations.domain`) is stamped at
  creation and never derived again, `core` for the kit's own. A run is seen by its requester and the admins
  of its unit; a thread by its owner alone
- **Domain access and the kill switch** (Settings → Domains, `domain_settings`). `access` opens a unit to
  everyone or to its granted groups. `enabled = false` is off for everyone, global admins included, because
  the unit's code does not run: its routes answer 404 `domain_unavailable`, its pages and tools vanish, its
  runs, jobs, events and cron tasks skip that organisation. Who may open a unit is `auth.domains`, an array,
  never CASL. What a unit's own code must do:
  - export every public function through `definePublic('<id>', fn)`, or `definePublicSql` for one that only
    builds SQL
  - write a cron task as `perTenantTask(name, fn)`. One that must span organisations declares
    `allTenants: true` and skips `ctx.tenantsOff` itself
  - call `requireOn(tenantId)` in a public mount, once the handler has proved the organisation
- **The invocation cache.** What every invocation reads about its organisation (status, unit settings, flags,
  the AI resolution) is read once and kept on the invocation's own database client. Kit code goes through
  `db/internal/request-memo.ts`, a unit through `rememberForRequest` / `forgetForRequest`
  (`@rocketflare/kit-sdk/db`). Start the key with the tenant id, and forget it on every write to the fact.
  Memberships, roles, sessions, budgets and cancel requests are never cached
- **A unit's knowledge collection** (`documents.domain`). A unit files a document into its own collection with
  `ingestDocument(ctx, { domain: '<id>' })`, and only someone who may open the unit reads it, admins
  included. A scope with no `domains` reads `core` only
- **Prompts follow their unit.** An override is read by those who may open the prompt's unit, and written by
  `manage Prompt`. The app's own text for a kit prompt is `apps/web/src/app-prompts.ts`. Order: the
  organisation's override, the app's default, the kit's, then the app's `appendix`
- **Organisations managed by an OIDC issuer** (`OIDC_MANAGED_TENANCY`, §2). The issuer decides which exist and
  who belongs: an `idp` membership is read-only in the app (409 `idp_managed`), and manual rows work as ever.
  Such an organisation has no owner until someone promotes a manual member
- **Isolation is the predicate in every query**, with row-level security inert behind it (§4, `docs/RLS.md`)

**Known gaps**

- **Invocation cache**: a long invocation (a Workflow step, a chat stream) sees another's suspension, switch
  or flag change only at its next step or turn. A unit's key is not checked against the kit's
- **Roles**: conditions exist on runs, documents and files only, and "only their own documents" cannot be
  expressed for reads; a plugin cannot offer a role; built-in labels are fixed; there are no per-tenant
  roles; a published plugin that compares built-in names ignores an added role
- **Units**: login methods, `ssoPolicy` and tenant hooks are not gated by the switch, because they run before
  an organisation is known; a public site may serve a cached page for about a minute after it is turned off;
  an organisation that never chose an access mode follows the unit's declared default when the code changes it
- **Deletion**: a hook that timed out may still be running, nothing locks the rows between the hooks and the
  delete, a forced delete is recorded only in the Worker's log, and the organisation's `ai_usage` goes with it
- **Groups**: no IdP group sync, no hierarchy, and no per-group role over core subjects
- **Knowledge**: the Documents page uploads into `core` only and cannot move a document; other files have no
  visibility; documents an agent writes are visible to the whole organisation
- **Not built**: sharing facts between organisations; an identity for people outside every organisation other
  than a link or an API key; personal API keys; a per-person right to create an organisation
- A route an app rewrites can starve an effect a service takes as an argument (activity, nudges, the audit
  writer), never widen a check

## 2. Auth

Every security decision is in kit-core's `identity/`; `api/routes/auth/*` only reads the request and applies
an answer, so an app may rewrite a login route and keeps the checks by calling the same flow. Rules for a new
sign-in path: `.claude/rules/kit/api.md`.

- **Sessions are rows** (`user_sessions`), 30 days sliding, in the cookie `__Host-session`. In development
  over `http:` the cookie is `dev-session-<port>`, so two local apps keep separate sessions: read it through
  `cookieJar(c)`, never by name
- **API keys** are Bearer tokens that act as their creator, within one organisation. Scope `read` allows
  reads, `write` or `*` everything. A route about the person's whole account, or one that creates a key,
  refuses a key with 403 `insufficient_scope`. `ctx.apiKeyId` says which key it was
- **Magic link** works with no credentials: without an email sender the link is logged, except in production.
  Opening it consumes nothing; only its button spends the token, because mail scanners open every link. Past
  five mails to one mailbox in 15 minutes the route still answers 202 and sends nothing
- **Dev login** exists in development only
- **Google, Microsoft** and **any OIDC issuer** (`OIDC_ISSUER`, `OIDC_CLIENT_ID`) link accounts by verified
  email. An unverified address never matches or admits an account. Set `OIDC_TRUST_EMAIL=true` only for an
  issuer that controls the email claim. `AUTH_OIDC_ONLY=true` turns the other methods off on the server too.
  Setup: `SETUP.md`, "Sign in with any OIDC issuer"
- **IdP-managed tenancy** (`OIDC_MANAGED_TENANCY=true`): the id_token says which organisations the person may
  use and in which role (`OIDC_ROLE_MAP`, never `owner`). Every sign-in reconciles memberships, and every
  session ends after `OIDC_SESSION_MAX_AGE_DAYS`, so everyone is reconciled at least that often. Between
  sign-ins the issuer posts signed events to `/api/identity/events`; an older event never overwrites a newer
  change. Someone holding issuer-granted rights signs in through OIDC only
- **A plugin that proves a person itself** (SAML, a per-tenant connection) finishes with
  `identityFor(c, id).signIn(…)`, never by writing a session. `loginMethods` puts its button on the login page
  (§16)
- **SSO required per email domain** (`ssoPolicy` on a plugin). Every sign-in path asks every plugin once per
  attempt, for every address involved. **A policy that throws refuses the sign-in.** `BOOTSTRAP_ADMIN_EMAILS`
  are exempt, so a broken connection cannot lock out the person who would fix it
- **CLI handoff**: `/auth/cli` accepts loopback addresses only, and the page's button mints a revocable key
- **Return paths** pass `isSameOriginPath` (`packages/kit-contracts/src/paths.ts`). CSRF is an origin
  allow-list on cookie requests

**Known gaps**

- **Sessions and limits**: no session management beyond "log out everywhere". The login rate limit and the
  operation locks sit on KV, so two simultaneous callers can both pass: a guard against a double click, not a
  mutex. A global admin who enters a suspended organisation is refused `/api/admin/*` until they switch
- **Providers**: no token refresh; a personal Microsoft account signs in only once linked from account
  settings; one OIDC issuer per deployment; the `groups` claim is read and not mapped; no back-channel logout;
  no `private_key_jwt`
- **IdP-managed**: without `IDENTITY_WEBHOOK_SECRET` a removal waits for the next sign-in or the session's end;
  the app writes nothing back to the issuer; suspending a person does not revoke their API keys in
  organisations they joined by hand
- **Plugin sign-in**: the kit trusts the plugin for the subject, the email and the organisation, and nothing
  checks that the id given to `identityFor` is the caller's own. `deprovision` blocks the person only in
  `single` mode
- **SSO required**: sessions that already exist are not ended, API keys are untouched, and linking a provider to
  a signed-in account is not checked

## 3. API shell

One Hono app (`apps/web/src/api/index.ts`) in one Worker (`src/worker.ts`). Middleware order, mounts and how
a route is written: `.claude/rules/kit/api.md`. Config: §10.

- **Auth is per mount.** A path under an API prefix that no route answers is a JSON 404, never `index.html`
- **Response headers.** The app's extra headers go in `APP_RESPONSE_HEADERS` (`api/response-headers.ts`), a
  unit's in its `responseHeaders`. A header the kit owns, or one two sources set, stops the app at start.
  `NO_INDEX=true` sends `X-Robots-Tag`. Static files and the SPA shell never reach the Worker: their headers go
  in a `_headers` file in `apps/web/src/ui/public/`, and `robots.txt` must allow crawling for a noindex to be seen
- **Security headers and the CSP.** The policy is strict, with no inline script. A third party's script, frame
  or API is an exact `https://host` origin in `APP_CSP_SOURCES` (`api/csp-sources.ts`) or a unit's
  `cspSources`. A wildcard, a keyword such as `'unsafe-inline'`, or any other scheme stops the app at start.
  Move a vendor's inline snippet into a file the app serves
- **Bodies are capped at 1 MB** (413 `payload_too_large`). A file is an upload target (§6), never a route body.
  A public mount's `bodyLimitBytes` replaces the cap beneath its prefix
- **Local dev is one process**: `pnpm dev` runs the Worker in workerd inside Vite, on one port for the UI, the
  API, `/ws`, queues, Workflows and cron. `DEV_PORT` moves it, and `APP_URL` is then changed by hand.
  `DEV_HOST` puts it on the network, `DEV_WORKERS_AI=off` runs without Workers AI, and `pnpm dev:tunnel` gives
  it a public URL. Detail: `SETUP.md` 1.6, 1.10

**Known gaps:** while a tunnel or `DEV_HOST` is on, anyone who reaches the address can use the password-less
dev sign-in as any user, so use dummy data and stop it when done; the tunnel always targets port 3000; no CSP
nonce or hash; no OpenAPI.

## 4. Database

Postgres 17 with pgvector. Writing tables, queries and migrations: `.claude/rules/kit/database.md`. The driver
seam and row-level security: `packages/kit-core/src/db/README.md`.

- **Two drivers, one seam.** `DATABASE_DRIVER` picks `neon` (Neon's serverless driver: HTTPS and WebSocket) or
  `postgres` (postgres.js, through Hyperdrive when deployed). Missing means `postgres`. Only
  `packages/kit-core/src/db/client.ts` knows which, and the conformance suites run under both where the app uses
  both. Choosing one: `docs/DEPLOY.md`, "Database driver"; how they differ: `docs/NEON-DRIVER.md`
- **One client per invocation**, opened through `kit.database` and closed after every promise the invocation
  deferred has settled. No `LISTEN`, session advisory lock or `PREPARE` on the request path
- **Migrations** go forward only: `pnpm db:generate`, read the SQL, `pnpm db:migrate` (role, migrations, SQL
  supplements, grants). `db:generate` proves each new migration on a scratch database. Without a terminal it
  fails when drizzle-kit has a question to ask (new, or renamed?): run it in one
- **SQL supplements** hold what a table file cannot declare (a function, trigger, view, extension), as
  idempotent SQL the owning unit exports, applied on every migrate
- **Cross-tenant queries** are an allow-list, each with its reason: the app's in `kit-checks.ts`, a unit's in its
  `unscopedAllowlist`
- **Local databases.** Each checkout has its own compose project and port for development, written to
  `DATABASE_URL`. `pnpm bootstrap --db-url <url>` uses an existing database instead (`SETUP.md` Part 1)
- **The gate** (`pnpm gate`) runs verify → lint → typecheck → test → build and stops at the first failure.
  `--changed` runs what the branch reaches, for local commits; `--failed` re-runs what failed.
  `pnpm gate --list --json` is the contract a step-by-step runner reads
- **Test databases.** Every checkout on a machine shares the test server on :5433 and has its own database there,
  named from its path. Two runs in one checkout still share it. `pnpm test:db:prune` drops those of removed
  checkouts. Heavy runs take a machine-wide lock and wait for each other
- **Ephemeral test database.** With no Docker, `TEST_DATABASE_BRANCH=gate-<name>-<n>` and
  `TEST_DATABASE_ENDPOINT=<the URL's ep-… id>` run the whole suite on a throwaway Neon branch. Tests refuse any
  other remote database, because setup truncates every table (`packages/kit-testkit/src/internal/db-safety.ts`)

**Known gaps**

- RLS is inert: `TENANT_SCOPE_MODE=enforce` waits on the spike in `docs/RLS.md`, which has not been run
- No read replicas, and no read cache under `neon`, which pays a round trip per query
- The driver guard catches only the divergences it knows: a new kind shows in production, or in a run of the
  whole suite under `neon`
- Work a streaming body defers after its handler returned is not waited for: write through `streamDatabase`
- Concurrent `db:migrate` runs against one database are not serialised
- Nothing drops the object of a supplement a release stops declaring, or of a removed unit
- The local Neon proxy is a community image, mirrored and pinned by digest
- The remote test target is proven through the local proxy only, not a real Neon branch

## 5. Background work and realtime

**A route never runs long work.** Under 30 seconds goes to a job, several steps to a Workflow, and cron only
dispatches. Adding a job or a task, and the handler contract: `packages/kit-core/src/jobs/README.md`.

- **Jobs** go through one queue as `{ id, type, payload, enqueuedAt }`. A message that fails every retry lands in
  the dead-letter queue, which nothing consumes
- **The relay.** Smart Placement moves only the `fetch` handler near the database, so the consumer and cron hand
  each message or tick to the Worker's own `fetch` (`POST /__internal/dispatch`, over the `SELF` binding, with
  `INTERNAL_DISPATCH_SECRET`). Without either, the work runs where it started
- **Who background work runs as: the actor.** A person, a unit's `system` actor, or the `public`. `platform.jobs`
  stamps who asked, and the consumer works out that person's access again when the job runs, refusing the job of
  someone who has lost it. Every context carries `actor`: pass it on, never build one (`docs/KIT-API.md` §2)
- **Queues and Workflows hold ids, never content**: the platform stores both outside the database's region
- **Concurrency is a database claim row**, never a `Map`
- **Cron** is hourly at most by default, because each trigger that touches Postgres wakes a sleeping Neon compute.
  `sweepLostRuns` settles agent runs nobody reads; an app moves it with `sweepCron` in `src/kit.ts` and both tomls
- **Realtime**: one `NotificationsHub` Durable Object per tenant. **The database is the truth and the WebSocket is
  a nudge**: an event carries ids, and the UI invalidates the matching query-key roots. Nudge after the commit.
  Signing out, removal, a block and a suspension close the person's sockets
- **The platform seam.** Kit code reaches runtime capabilities through `Platform`
  (`packages/kit-core/src/platform/types.ts`), never a binding. `src/kit.ts` maps the bindings
  (`cloudflarePlatform`). A member without its binding is `null`, and a service takes it as a required argument,
  so leaving it out is a type error. What `null` means:

| Member | Without its binding |
| --- | --- |
| `jobs` | enqueueing throws `JobsQueueNotConfiguredError` |
| `runs` | starting a run is 503 `agent_runs_not_configured` |
| `storage` | 503 `storage_not_configured` |
| `realtime` | nudges do nothing |
| `rateLimiter`, `locks` | **nothing is limited, and a locked operation simply runs** |
| `ai`, `converter` | the next model tier; no PDF or Word conversion |
| `mailer` | the mail is logged |

**Known gaps:** nothing reads, replays or alerts on the dead-letter queue; `/api/admin` changes do not nudge; a job
refused for lost access is only logged when it names no tenant; a plugin's own Workflow class gets no actor on its
steps; an inbound email runs where Cloudflare starts it, and a relayed cron tick has a request's CPU limit;
residency pins storage, never processing, and a plugin's own Durable Object is not placed by it; an inbound email
handler is typed against Cloudflare's message.

## 6. Email and storage

- **Email** goes through the one sender `EMAIL_SENDER` names: `resend` (default, `RESEND_API_KEY`) or `cloudflare`
  (the `EMAIL` binding). There is no fallback between them. Unconfigured, mail is logged, and the link is left out
  in production. Everything but the magic link is sent by an `email.send` job that carries an `email_outbox` row's
  id (`docs/DEPLOY.md`, "Email sender")
- **A unit's email** is built with `emailShell`, `emailButton` and `escapeHtml`, and sent with `queueEmail`, all from
  `@rocketflare/kit-sdk/email`. Escape what you put in the body. **Call `queueEmail` after your transaction commits**:
  the job may run before the row is visible, and drop it. For an email that must commit with its cause, call
  `writeEmail({ ...ctx, db: tx }, …)` in the transaction and `enqueueEmail(ctx, ref)` after the commit
- **Storage.** Keys are `tenants/<tenantId>/<scope>/<uuid>-<name>`, and the `files` table is the only thing a browser
  can name. Write the object, then the row. Downloads stream through the Worker, which applies the tenant and
  visibility checks
- **Uploads** have three steps:
  1. `POST /api/uploads` runs every check the target makes before a byte moves, and answers a `PUT` URL valid for 10
     minutes: R2 directly when its key pair is set, else the Worker's own
  2. The `PUT` carries the declared type and length, once
  3. `POST /api/uploads/:id/confirm` checks the stored object and runs the target's `confirm`, which asks the
     permission again
- **A new kind of file is an upload target** (`uploadTargets`, §16), never a multipart route: a route's body is capped
  at 1 MB. Without the R2 key pair a deployed target is capped at 10 MB
- The nightly prune deletes the object of an upload nobody confirmed
- **Only allowlisted types render inline; everything else downloads.** A response is framed only by a route that
  proved its type (`embeddable`), never by a path allow-list. A file a document owns is read through the document

**Known gaps:** no quotas and no listing endpoint; a replaced avatar leaves the old object; a direct upload is one
`PUT`, with no resume; a document is deduplicated only after its bytes are stored; a plugin that deletes a confirmed
object within its URL's 10 minutes cleans up a second write itself; `pnpm provision` does not onboard a Cloudflare
sending domain; an email whose enqueue fails after the commit is never sent.

## 7. UI shell

Building a page, a component or a hook: `.claude/rules/kit/ui.md`.

- **Design tokens.** A theme is a DaisyUI theme in `shared/theme-tokens.css` and a `[data-theme]` block in
  `ui/theme.css`: colour literals live nowhere else. A rebrand edits those two files, never `styles/kit.css`. The
  import order in `ui/index.css` is fixed: tokens, theme, kit, then the app's own rules. The app's themes are listed
  in `ui/themes.ts`
- **Brand.** Two places: `src/brand.ts` (name, tagline, slug) and `ui/brand/` (mark, sign-in drawing, frames), which
  may replace the sign-in frame and the side nav's brand row. `APP_NAME`, `APP_TAGLINE`, `LOGIN_PANEL_ART`,
  `APP_LOGO_URL` and `APP_FAVICON_URL` override them per deployment. Style a configured logo through
  `[data-brand-logo]`
- **Design pages.** `pnpm design:docs` renders `docs/design/*.md` in the app's tokens and checks contrast.
  `docs/design/brand.css` is a brand being tried, and `--apply-brand` writes it into the token files
- **The UI assembly** is `ui/kit.ts` (`createKitUi`): units, nav (`ui/nav.ts`), quick links, settings tabs, themes and
  brand. The kit's chrome reads it with `useKitUi()`
- **Pages are layout and choices.** Server calls and their state are hooks in kit-ui, reusable blocks its components;
  a block never imports a page
- **Home** is laid out from the registry `pages/home-sections.ts`: a feature owns its section, and a unit adds
  `homeCards`. One request feeds every section, and a section with no part renders nothing
- **Provenance**: anything that says where an answer came from renders through `<Provenance>`
- **Guards.** A nav item uses the same guard as its page. A guard list is AND; `{ any: [...] }` is OR
- **Role labels** come from `useRoleLabel()` or `RoleBadge`, never the stored key
- **A page's code loads early**: declare one with `lazyPage(() => import(…))`, and a unit's route with `load`, not
  `Component: lazy(…)`, so a deep link or a hover starts its import
- **The shell on a phone**: below `lg` the side nav is a drawer and the top bar carries the brand. Give a control 44 px
  on a coarse pointer (`.touch-target`)
- **Deploy skew.** A deploy removes the old chunks, so a tab left open learns of the new build from `X-App-Build`,
  shows `UpdateBanner`, and reloads at the next navigation or the first missing chunk. A unit that draws its own shell
  mounts `UpdateBanner` itself

**Known gaps:** a form left open across a deploy stays on the old build, whose calls may fail; until `/api/health`
answers the page shows the bundled name and mark; the tab's title and description are set at build from
`wrangler.toml`, whatever the environment; one logo image serves every theme; no "system" theme; the brand step
recolours one light and one dark theme only; a page's queries start when it renders; the built-in roles' labels
cannot be changed; the CLI prints raw role keys.

## 8. Analytics

**Not in the core: the opt-in `analytics` plugin** (`/rf-plugin add analytics`). It adds drizzle-cube cubes scoped by
tenant, dashboards that can be restricted to groups, and fact tables rebuilt by cron; its own `CLAUDE.md` files
document it. Published plugins: `pnpm plugin list --available`, https://rocketflare.dev/plugins. The kit owns
`activity_events` only.

**Known gaps:** `activity_events` has no retention; the bootstrap has no flag to add the plugin.

## 9. AI layer

Models, chat, knowledge and prompts are `kit-ai`; agent runs, budgets and the audit record are `kit-agents`. Read the
package's `README.md` and its area guides before changing either. Writing a tool: `.claude/rules/kit/tools.md`.

**Units.** `kit:ai` (models, prompts, spend), `kit:chat` and `kit:knowledge` are separate lines in `src/kit.ts`.
`pnpm examples remove feature-chat|feature-knowledge` takes one out whole. Without knowledge, the plugin API's writes
answer 503 `knowledge_not_installed`.

### Models

- **One resolver.** `resolveChat` and `resolveEmbeddings` are the only code that reads `ai_configs` or decrypts a key.
  Chat: the prompt key's assignment → the organisation's default → the platform `ANTHROPIC_API_KEY`
  (`AI_PLATFORM_CHAT_MODEL`) → Workers AI through `[ai]` → 503 `ai_not_configured`. Embeddings: the organisation's →
  Workers AI → `EMBEDDINGS_API_KEY` → 503. Reranking is never a 503: search keeps its order
- **Workers AI calls are billed to the account.** Remove `[ai]` from both tomls for zero spend
- **Under a cost cap, a model the deployment pays for must have a price**: an unpriced one is refused before the call. An
  organisation's own key is its own spend
- **The request body is per model, not per provider.** The adapters know which models take thinking, effort, a
  temperature or a forced tool. Ask for a reasoning level (`off`, light to maximum) and let them map it. A picker is a
  list of offers, never validation: a stored model that left it keeps working
- **Per-call model options** (`ModelCallOptions`): `reasoning`, `temperature`, `requireConfigured` (only a model the
  organisation configured answers) and `privacy: 'strict'`. Strict asks for no retention where the provider takes a flag
  for it, refuses Workers AI, and keeps the content out of every trace; Anthropic's retention is the account's
  agreement, not a flag. Set them for a whole agent in `meta.modelCall`
- **Images** go in a user turn as bytes or an `https://` URL. The kit never fetches a URL: the provider does
- **Prompts are code** with per-organisation overrides (§1, "Prompts follow their unit"). A unit calls a model outside an
  agent with `ctx.ai.structured({ promptKey, input, schema, feature })`, charged to the unit, and handles `AiError`

### Chat

- **Chat** belongs to its user, and speaks AG-UI over SSE. Everything that can fail as JSON runs before the stream opens,
  and stream writes use `streamDatabase(c)`. It calls tools for at most six turns. `CHAT_KNOWLEDGE_TOOLS=false` turns off
  every chat tool, whatever its name says. Long threads are compacted. A unit's own chat is `streamChat`
  (`@rocketflare/kit-sdk/chat`) over a conversation the unit stores

### Tools and what they may do

- **One tool list, filtered per surface** (chat, agents, MCP). Every tool answers `egress`: can its handler send data
  outside the organisation? One without an answer is refused
- **Autonomy tier.** Computed from a set's tools, never declared: `suggest` (reads only), `approve` (every write or egress
  tool asks a person), `act`. `meta.maxAutonomy` is a ceiling, and a loop above it fails before its first turn
- **The trifecta**: a tool that reads tenant text beside an egress tool nothing answers. It is refused everywhere, and no
  setting turns that off. Answer an egress tool with `requiresApproval: true`, an `egressGuard` (only URLs the person
  wrote or a trusted tool returned), or a recorded `egressAccepted: '<reason>'`
- **An organisation may tighten a tier**, never loosen it, per agent or per unit (Settings → Domains). Chat and MCP cannot
  ask a person, so there a limited unit's write tools are refused when called
- **The unit inventory** (`GET /api/agents/inventory`, Settings → Domains) lists each unit's tools, agents, crons, events
  and public functions, with their tiers. Its public functions are generated by
  `node packages/kit-tools/bin/unit-doors.mjs`: run it after changing a `public.ts`

### Agents

- **A run is a row, then a Workflow instance.** `POST /api/agents/runs` answers 202. An exclusive agent has one active run
  per organisation, or one per `concurrencyKey`; `enqueueRun({ idempotencyKey })` means one run ever. `meta.feature` puts
  an agent behind a flag, and `meta.startedBy: 'unit'` keeps it off the generic start routes
- **Durable loop.** A retry runs `run()` again from the top and is served what was recorded, so every side effect goes
  through `ctx.once`, `ctx.decide`, `ctx.interrupt` or `runToolLoop({ journal: ctx.journal, admission: ctx.admission })`.
  Make keys from data, never from order. A tool that writes declares `sideEffects`; it is run again after a crash only if
  it is also `durable`. Pass `ctx.signal` to every `fetch`
- **Bump `meta.version`** when a change moves or renames a top-level key, or changes what a decision is about.
  `onVersionChange` says what happens to runs in flight
- **Asking a person**: `ctx.interrupt({ key, spec })` parks the run. Answering is a compare-and-set, so one of two answers
  wins. `meta.hitl` sets the deadline and the reminder; `assignees` sends the question to named people or groups
- **Decisions**: `ctx.decide` asks typed questions and returns an answer with its confidence. **The question decides what a
  thing is; the code decides what follows**, so a threshold is a number in code. Without a decision provider the chat model
  answers, uncalibrated
- **Children and follow-ups.** `ctx.spawn` starts a child run, whose spend counts against its parent.
  `eventTrigger(KIT_RUN_SETTLED_EVENT, …)` starts one agent after another, at most eight deep. A run's
  `subject: { type, id }` names the record it is about, and refreshes that record's page; it is neither a grant nor a lock
- **Budgets** are checked before each call: run → agent → domain → tenant, and the first cap reached answers 429.
  **Budgets per agent and per domain** come from `meta.budget` and `defineDomain({ budget })`, the tenant's from
  `AGENT_TENANT_DAILY_COST_USD`; an admin may only lower them. Chat has its own caps (`CHAT_TENANT_DAILY_COST_USD`,
  `CHAT_USER_DAILY_COST_USD`). `meta.policy` bounds one loop's turns and tool calls
- **The audit record** (`audit_events`) keeps tool calls, decisions, approvals, settles and governance changes for
  `AGENT_AUDIT_RETENTION_DAYS`, as digests. A tool call whose row cannot be written does not run
- **Replay**: `pnpm web agent:replay <agent> --tenant <slug>` runs today's code over past runs, read-only
  (`/rf-agent-replay`)

### Knowledge

- **Documents** are chunked on their headings, embedded, and searched by meaning and keyword together, then reranked. Chunk
  text is an exact slice of `documents.content`: chunk through `chunkText`, never by hand. Meaning search reads only
  chunks embedded by today's model, so changing the model starts a re-embed, and until it lands those documents are found
  by keyword alone
- **Visibility** is ANDed into every read, and a hidden document answers the absent one's 404. Agent tools use the
  requester's access at run time
- **Writing documents**: `ingestDocument(ctx, …)`. An `externalId` makes it an upsert, and unchanged text is not embedded
  again. A **platform document** (no tenant) is about the app itself and readable by every organisation: never put tenant
  data in one
- **Contextual prefixes** (`knowledge-context` flag) ask a model to place each passage in its document before it is
  embedded. A prefix is a retrieval aid, never shown or quoted
- **Knowledge facts** (`knowledge-facts` flag, and at least one registered entity type) are typed facts read from documents
  about the app's own rows. The model proposes; code keeps only what it can quote. A fact never writes a domain column, an
  uncertain match becomes a question, and a conflict keeps both sides. A fact is read through its document's visibility.
  Registering a type and the review API: `packages/kit-ai/src/knowledge/facts/README.md`

### Seeing what happened

- **Usage**: one `ai_usage` row per call, priced when written
- **Tracing** writes every AI call to `ai_spans` (14 days), and to an OTLP backend if one is set (`OBSERVABILITY_PRESET`).
  Content is recorded only with `OBSERVABILITY_CAPTURE_CONTENT=true`, because prompts are other people's data. Read it with
  `rocketflare traces` or `/rf-traces`
- **The app's own telemetry** joins in `src/kit.ts`: a `Telemetry` on the platform, and `instrument` on the database opener.
  Never edit a package for a vendor
- **A logged error is scrubbed** of query parameters and credentials. Log a value you need under its own field, never on the
  error
- **Evals** (`apps/evals`, `pnpm eval`) run the product's own code against real models, outside the gate: `docs/EVALS.md`.
  Feedback on an answer can be promoted to an eval case, which is tenant data

**Known gaps**

- **Models**: what each model accepts is parsed from its id and kept by hand; Haiku 5.5's price above 100k tokens is not
  modelled; a decision on TypeSafe is unpriced
- **Chat**: no images, no frontend tools and no human approval; the history budget counts characters; a reloaded thread's past
  tool calls are not relabelled; no prompt versioning
- **Governance**: an agent's own tools are invisible to the gate and the inventory, so only the run refuses them; an agent
  limit does not reach chat or MCP; chat's tool calls are not in the audit record, nor a handler an agent calls directly; the
  record is append-only by convention, not tamper-evident
- **Budgets** are counted, not locked: a burst can overshoot the run cap, and a run overshoots by the calls in flight. An
  override reaches only runs that start after it, and a day is a UTC day
- **Runs**: no token streaming; cancel takes up to three seconds, and the abandoned call may still be billed; a waiting run
  lasts as long as the Workflow instance is kept (3 days Free, 30 Paid); reminders and deadlines are applied hourly, so keep
  `hitl.timeout` below `AGENT_INTERRUPT_TIMEOUT`; an ask cannot be amended; two children spawned together may each get the
  whole remaining budget; no batch UI
- **Durable loop**: only a loop given `journal` is recorded; a key conflict is found within one attempt, not between two
- **Replay**: strict only inside `AGENT_TRANSCRIPT_RETENTION_DAYS`
- **Knowledge**: keyword search is English only; no page numbers; a scanned PDF has no text to search; Retry re-runs the same
  input; no UI for a re-embed's health; two identical ingests at once can both create a row; the Workers AI reranker is not
  measured
- **Facts**: about one flag in five is a false alarm on the kit's fixture, mostly a misread value; two extractions running at
  once can miss a conflict between them; a validity window on one side only counts as a conflict
- **Tracing**: no per-organisation backend and no metrics export; the backend sees a run's root span only when the run settles
- **Evals**: no in-app UI and no HTTP target; a run that waits on a person scores as a miss

## 10. Deployment

Two standalone tomls, production and staging, identical in everything code can see
(`wrangler-parity.test.ts`); account-scoped names carry `-staging`. Tagging `X.Y.Z`, which must equal the
root version, deploys staging; publishing the GitHub Release deploys production. `ci.yml` is one job, the
secrets scan then `pnpm gate`, and `deploy.yml` calls it only for a commit with no successful run.
`pnpm provision <phase>` (`/rf-provision`) creates accounts' resources, secrets and the first deploy.
Runbook: `docs/DEPLOY.md`.

**Config.** `[vars]` in both tomls, validated by one schema: each kit package's slice
(`packages/kit-*/src/config.ts`, every var documented beside its schema), the units' vars and the app's
own `appConfig` (`apps/web/src/config.ts`), read through `loadConfig(env)`. A new kit var goes in the slice
of the lowest package that reads it. Secrets: `docs/DEPLOY.md`, "Secrets model". `DATA_JURISDICTION` is
the deployment's storage jurisdiction: the R2 bindings, the KV namespace and the notifications hub follow
it (`docs/DEPLOY.md`, "Data residency").

**External deployer (opt-in).** A Cloudflare token that can deploy a Worker can bind any resource in the
account. With the repository variable `DEPLOYER_URL` set, `deploy.yml` holds no Cloudflare token and no
database credential: it hands the build to a deployer that checks the bindings, under a GitHub OIDC
identity. On this path production deploys the bytes staging validated, from the draft Release's bundle.
Contract: `docs/DEPLOYER.md`.

**Worker startup.** Cloudflare times the top level of the bundle on upload and refuses a deploy over 1 s of
CPU, or one that draws a random value, sets a timer or does I/O there (error 10021). One upload's figure is
a noisy sample, so judge the maximum of several.

- Keep heavy code off the startup graph, which is everything `worker.js` reaches by static import. A
  mount's router may be a loader (`() => import('./api/routes').then(m => m.router)`), and any async
  handler a unit registers may be `lazyHandler(() => import('./jobs/sync'), 'handleSync')`. What the kit
  reads without calling stays eager: the slot's keys, an agent's `meta` and `triggers`, an event handler's
  `event` and `name`. A lazy handler moves only what nothing else at startup imports
- `pnpm build` prints the startup graph's code by owner, and names a library on the never-at-startup list
  with its import chain. `pnpm startup` profiles the build locally, for diagnosis only;
  `pnpm startup --cloud` uploads it to a throwaway Worker and prints Cloudflare's own median and maximum
- `pnpm run deploy` records each upload's figure and warns above half the limit. It never fails a deploy
- **Do not move `compatibility_date` to 2026-11-17 or later without setting the module registry flag**: the
  date alone switches the registry, and the new one starts this bundle slower. Move when
  `pnpm startup --cloud --registry new` reads no worse than `--registry legacy`
- Writing code that starts cheap: `.claude/rules/kit/worker-startup.md`

**Known gaps:** no per-PR previews; no CLI publishing; no automated Workers-plan check; provisioning has not
been run end to end against live accounts. The kit ships the deployer's client and contract, no deployer;
only a promotion that publishes the staging draft reuses the bundle, and comparing digests is the
deployer's job. Startup: a never-at-startup library reports and does not fail by default; nothing fails the
build on size, so growth is caught at deploy; the deployer path does not read the figure; both database
drivers load at startup whichever is configured; data an outer middleware validated (`c.req.valid`) does
not reach a router given as a loader.

## 11. CLI

A thin client over `/api/*` using a tenant API key. Every request is built from a route contract through
`callRoute`, and parsed with the shared schemas. Config lives in `~/.rocketflare/config.json` (0600);
`ROCKETFLARE_API_KEY` and `ROCKETFLARE_URL` override it for CI. Those names, the command and the env prefix
are the app's, passed by `cli.ts` as one `CliNames` literal. Commands: `rocketflare --help`. Exit codes: 0
ok, 1 error, 2 not logged in, 3 forbidden. No command prints a full key. Writing a command:
`.claude/rules/kit/cli.md`.

**Known gaps:** no device-code flow; one profile at a time; `logout` does not revoke the key; no shell
completion; not published; `docs ingest` takes a text file only and shares it with the whole organisation;
`facts review` lists possible matches, which are settled in the web app.

## 12. Shared package

`packages/shared` holds the app's contracts and `packages/kit-contracts` the kit's. Both are private, have no
build step, and hold zod schemas the Worker, the UI and the CLI all parse with
(`packages/shared/KIT.md`).

**Closed sets are composed.** Agent keys, job variants, subjects, feature keys, roles and realtime roots are
each the kit's members plus every unit's. The app lists its units once in `packages/shared/src/units.ts`,
and the kit's builders compute each schema and its type from that list, so a union and its schema cannot
disagree. Declaring the member in its unit is the whole change. A request naming an agent or flag the app
lacks is refused; code that only carries a key uses the base schema (`agentKeyBaseSchema`,
`featureNameBaseSchema`). A unit's contract never imports a type derived from the units: that is a cycle.

**Route contracts** (`defineRoute`) bind schemas to a route: method, path, input, answer and the errors a
caller branches on. A streamed route also declares the events that end it and what a close without one
means: a run's stream reconnects from its cursor, a chat turn counts as cancelled.

**Known gaps:** no OpenAPI; no contract versioning between web and CLI.

## 13. The kit and the app

An app made from the kit holds two kinds of code. **Kit packages** (`packages/kit-*`) are the kit's: an app
may edit them, `pnpm kit:verify` lists what it edited, and an upgrade merges the kit's changes in. The
**scaffold** is everything else: copied in once, then the app's. Commands:
`packages/kit-tools/README.md`.

| Word | Means |
| --- | --- |
| **kit package** | A `packages/kit-*` package, vendored as source |
| **scaffold** | Every other file the kit ships: routes, pages, assembly files, test harness, tomls, guidance |
| **example** | Demo content removed with `pnpm examples remove`: `example-hr`, `example-sales`, the example agents, the plugin `example-feature` |
| **edited file** | A kit package file whose bytes are not the release's. It needs no record |
| **base release** | `.rocketflare.json` `kit.version`: the common ancestor of every merge an upgrade makes |
| **conflict** | A merge of a package file that did not come out clean, written with git's markers and resolved in the upgrade (`conflict-kept`: the app's file stays, where markers cannot go) |
| **suggestion** | A scaffold file the app changed whose merge conflicts: the app's file stays, the kit's diff is offered |
| **release manifest** | `packages/kit-tools/release.json`: every package file's hash as released |
| **fixture app** | `packages/kit-testkit/kit-app/`: the scaffold with no domain and no plugin, which package tests run over |
| **surface** | An example, optional feature or plugin whose anchor file says the app still has it |

### 13.1 Kit packages and the scaffold

- The rename never touches a package, so `@rocketflare/kit-*`, `@rocketflare/shared` and the RLS role
  `rocketflare_app` have the same names in every app
- Routes and pages are thin scaffold; the security checks sit in the packages, so an app can rewrite a
  route without dropping one
- An installed plugin's engine is a package held to its own release manifest, and `pnpm plugin upgrade`
  merges it the same way. A `packages/plugin-*` folder with no manifest, or recorded `appOwned`, is the
  app's own code and is not checked (§16)

### 13.2 `kit:verify`: what the app changed

The gate's first step. In an app it lists package files that differ from the release and exits 0: an edit
is the app's to keep. It exits 1 on a conflict marker an upgrade left, and 2 when it cannot verify (no
manifest, one of another release, or line endings git rewrote). It counts git-ignored files too, because
an ignored `x.js` beside `x.ts` would shadow it. Dependencies that resolve to other versions than the
release's are named as drift, never a failure.

### 13.3 Changing kit behaviour

In this order: the **public API** (a unit's slots, `@rocketflare/kit-sdk`, public subpaths, config, the role
matrix, theme tokens); the **scaffold** that calls it; the **package file** itself, when neither carries the
change.

### 13.4 An edited package file

An edit costs a merge at each upgrade, nothing more. Run `pnpm test --kit <folder>` after making one and
after an upgrade merges into it: each failure is the change you meant, or a bug. Pin the edit in the app's
own tests, which are what the gate runs.

### 13.5 The guard

One Claude Code hook, `packages/kit-tools/bin/guard.mjs`, with its path map in
`src/guard/internal/kit-guard-rules.mjs`:

| Tier | What happens |
| --- | --- |
| **generated** | refused, naming the command that regenerates the file |
| **package** | goes through with a note, once per file and session |
| **steer** (the Worker entry, `api/index.ts`, the kit's routes and guidance) | refused once with the seam that usually fits; the same edit again goes through |
| **open** (everything else) | nothing |

At the end of a turn it lists changed package files and design-lint findings. Off switch: `guard.enabled:
false` in `.rocketflare.json`, or `ROCKETFLARE_GUARD=0`.

### 13.6 The gate in an app

`pnpm gate` runs verify → lint → typecheck → test → build: the same command in the kit, an app and CI.
`pnpm gate --list` prints what it collects.

- **The app's own tests** (`apps/*/tests/`, its own plugins') always run. They assert over what the app
  composes, never over the kit's list. No test of the kit's scaffold reaches an app: an app that changes a
  page writes its own test
- **A kit package's own tests** never run in an app's gate. They run over the fixture app, so they mean the
  same everywhere: `pnpm test --kit <folder>`
- **The always tier**: the kit checks (`packages/kit-testkit/checks/`) run in the kit and in every app, over
  the app as composed. The app's exemptions go in `apps/web/src/kit-checks.ts`, each with its reason; the
  failure names its key, and an exemption nothing uses fails
- **Harm fails, opinion warns.** Tenant isolation, role conformance, secrets, Node-only APIs, global scope,
  binding parity and a plugin's boundaries fail everywhere. The look, naming, bundle size and the
  boundaries between the app's own domains print a `⚠ [kit-check] <id>` line in an app
- The driver seam is a failure only where the app runs two drivers: its tomls' and its tests'
- Biome skips every kit and installed plugin package, edited or not

### 13.7 Upgrading within 1.x

`pnpm kit:upgrade [--to X.Y.Z]` plans, writing only under the git-ignored `.upgrade/`; `--apply` writes the
app's files. Follow `/rf-upgrade`, which walks the report's items and runs the gate. The target release's
own upgrader does the work, so its code runs on the machine, plan included.

| Kind | On upgrade |
| --- | --- |
| Package file, unchanged by the app | replaced |
| Package file, edited | merged three ways; a conflict is written with markers, and `kit:verify` fails until it is resolved |
| Scaffold, unchanged | replaced, in the app's names |
| Scaffold, changed | merged; where that conflicts the app's file stays and the change is a suggestion |
| Scaffold, deleted by the app | stays deleted, with the diff in the report |
| New file | added, unless the app has one there or removed its example |
| File the release deleted | deleted if untouched, else kept |
| The app's assembly (`src/kit.ts`), prompts, unit lists, tomls and guidance | never replaced: the change is a diff, or a porting-note step the upgrade makes only as one exact edit |
| Database | a migration file generated, never a database migrated |
| An installed plugin | never written; one that does not fit the target is an item |

- It refuses a dirty tree, an app below 1.0, and a release tag that moved. Nothing is recorded between
  upgrades: the next one merges from the release this one lands on
- **A suggestion or a `conflict-kept` change is not offered again**: settle it in the upgrade that names it
- **Read the report's "Files that run code" before `--apply`**: a replaced hook or workflow runs on its own
  afterwards
- It never commits and never runs the gate. Undo: `git checkout -- . && git clean -fd`, then `pnpm install`

### 13.8 Crossing from 0.x: the replant

An app on 0.x does not upgrade to 1.x. It replants: a new 1.x app is made on a branch of its repository and
its own code, settings and migrations are carried in, driven from a checkout of the kit. `kit:upgrade`
refuses the crossing and prints the guide; the `scripts/upgrade.mjs` an older 0.x upgrader runs does the
same. The database step, which renames the app's RLS role, is `docs/RLS.md`, "After a replant". The `0.52`
line takes security fixes only.

### 13.9 How an app is born

`/rf-start` runs the whole path: detach, setup, the design conversation, then the rename
(`packages/kit-tools/bin/rename.mjs`, driven by `/rf-adapt`).

- **`.rocketflare.json`** holds the kit it came from, the app's names, installed plugins, declared secret
  names and the guard's switch. `app: null` means "this is the kit". The kit's own lists are
  `packages/kit-tools/kit.json`
- **Guidance has one owner per file.** The kit's: every `KIT.md`, `.claude/rules/kit/`, the `rf-*` skills and
  the kit's documents. The app's: every `CLAUDE.md` (it opens with `@KIT.md`), `.claude/rules/app/`,
  `docs/app/` and its own skills
- **An app extends a kit skill** in `docs/app/skills/<skill>.md`: the skill reads it first. It may add steps
  and narrow the skill, never relax the skill's non-negotiables
- **Kit code names no app.** The app's names come from `src/brand.ts` and the CLI's `NAMES`
- The app's version starts at `0.1.0` and is its own; which kit it came from is `kit.version` alone

### 13.10 Releases and porting notes (the kit repository)

A behaviour change adds a fragment in `docs/upgrades/unreleased/`, and `pnpm kit:release` folds the fragments
into the release's porting note. A breaking change reaches an app as that note's steps, in the upgrade
report. **Released history is never rewritten**: every app pins a kit commit.

### 13.11 Around the app's life

- A `SessionStart` hook tells Claude once when a newer kit release exists (`ROCKETFLARE_UPDATE_CHECK=0`
  silences it)
- The security audit travels with the app (§18); `docs/THREAT-MODEL.md` is the app's own

**Known gaps.**

- **Upgrader**: it merges line by line, so adjacent edits conflict. It follows no rename of a file across
  releases. It does not run `pnpm db:migrate`, and does not report registry keys a release adds or removes.
  Dependencies are ranges, so an install may resolve versions the release was not tested with. Proven on
  fixtures only: a jump across two releases, a release that removes a package, a scaffold rename. Not tried
  on Windows
- **Releases are not signed**: an upgrade proves a release whole against its own manifest, not who published
  it. A file's executable bit is not in the manifest
- **"Files that run code" is a list of rules**: a file that runs some other way is not on it
- **Package tests see the fixture app**: an edit that breaks only the app's composition shows in the app's
  tests and the kit checks
- **The guard is Claude Code only**, and sees an edit made through Bash only at the end of the turn. In a
  checkout shared by two sessions, one can be told of the other's changes
- **The replant** is unproven on an app that carries published plugins as packages
- The update check gives summaries only for a kit hosted on GitHub

## 14. Definition of done for the kit

Kit repository only: what a release is held to. With zero credentials, a fresh agent runs
`bash packages/kit-tools/bin/bootstrap.sh`, lands signed in on a populated workspace, and can:

- rename the copy (`/rf-adapt`), then provision and deploy to staging
- sign in by magic link and through the CLI
- invite a member, switch tenants and approve an access request, `single` mode included
- see a live refresh from a second browser, a queued email and an uploaded avatar
- stream a chat with its usage recorded
- run, watch, cancel and answer an agent across a dev restart, its approved document indexed exactly once
- ingest a text and a PDF and search them; restrict one by group and watch it disappear and reappear live
- add and remove the analytics plugin, and toggle `example-feature`'s flag
- take a later kit release, deleted examples left deleted

The full gate stays green at every step.

## 15. Feature flags

**A feature flag is configuration, not a permission.** Gates read the `features` array (`hasFeature`,
`requireFeature`, `{ feature }` nav guards), never CASL: a global admin's `manage all` would open an
unreleased surface.

- **Two layers.** `FEATURES_ENABLED`, joined by what a unit's own config switches on, is the fail-closed
  release gate for an `environmentGated` flag. Then the rollout: the tenant's override → a role ahead of
  rollout → `on`/`off` → percentage → the registry default
- **A role ahead of rollout** (`aheadOfRollout` in `buildKitContracts`) sees a flag the deployment ships
  while it is off. It never passes the environment gate or an organisation's override, and an
  organisation-wide read (a job, an event) does not consult it
- **Keys are code**, with no migration; a row for a removed key is inert. `featureBucket`'s hash is a wire
  format: changing it moves every organisation's bucket
- **Gate every door**: API mounts (404 `feature_disabled`, not 403), plugin registries, hooks that create
  rows, nav and routes, and agents (`meta.feature`)
- **Not the kill switch.** A flag is the platform's rollout (`/admin/feature-flags`); turning a unit off for
  one organisation is its own admin's, in Settings → Domains (§1)

**Known gaps:** gated code still ships in the UI bundle (the server is the protection); no per-user forcing
or scheduling; a platform change reaches open tabs on their next session fetch; a flag cannot gate a
surface shown before a tenant is chosen.

## 16. Plugins

**A plugin is a reusable capability that works across domains and across apps**; the app's own concepts are a domain
(§20). Both are units, read by every registry through one list. Working guide: `apps/web/src/plugins/KIT.md`. Installing,
writing and checking one: `/rf-plugin`. Every importable name: `docs/plugin-api.md`. How to fill a slot:
`.claude/rules/kit/plugin-server.md` and `plugin-ui.md`.

### How a plugin sits in the app

- **A plugin is copied in, never taken from a registry.** Its engine is a workspace package, `packages/plugin-<id>/`, byte
  for byte as released. Its scaffold (routes, pages, CLI commands, their tests) is written into the app in the app's names,
  and is the app's to edit
- **Installing one is as trusting as merging a pull request**: its code runs in the Worker with no sandbox, and its tests and
  install scripts run on the developer's machine
- **Six barrels** wire it, one line per plugin each, written by `pnpm plugin add|remove`. Never edit one by hand
- **It imports the kit only through declared entries** (kit-sdk's, the contracts' and CLI's plugin entries, `@testkit/*`).
  Everything else arrives as a context: `RequestCtx`, `JobCtx`, `CronCtx`, `ToolCtx`, `AgentCtx`, `EventCtx`,
  `PublicCtx`, `EmailCtx`. Take `enqueue`, `nudge`, `storage()`, `emit`, `features` and `actor` from it; `ctx.env` is for the
  plugin's own bindings
- **Everything is named from its id**: job types `<id>.x`, query keys `<id>:…`, `/api/<id>`, events `<id>.`, tables from its
  prefix. Never `kit.`
- **It ships no migration and never edits a kit file or a toml.** The app generates the migration, and `pnpm provision`
  writes its bindings, crons and prefixes into both tomls. What it needs from the dev server and the build goes in the
  manifest's `dev` block
- **Compatibility is by name.** `"kit"` in `plugin.json` is a semver range, and `uses` lists the kit names it imports. A
  mismatch warns at install and a missing name fails `plugin check`; the package's own typecheck proves the rest
- **The assembly** (`server.ts`, `ui.ts` in the scaffold) joins the two halves with `withRoutes` and `withPages`. It is the one
  file that imports both; an engine file that imports the scaffold fails the boundary check

### Installing, upgrading, checking

- `pnpm plugin add|upgrade|remove|convert` print a plan and write only with `--apply`. One command writes a checkout at a
  time. `pnpm plugin list --available` lists what is published
- `upgrade` merges the package and the scaffold three ways, as `kit:upgrade` does. `remove` leaves the tables, the toml blocks
  and the seeded host files. A file the app changed needs `--force-app-owned`
- A release tag is `<id>-vX.Y.Z`; a bare `X.Y.Z` tag holds every plugin in the repository at that version
- `pnpm plugin check [<id>]` is the audit. It runs after `add` and `upgrade` and in the plugin's CI, not in an app's gate
- **The shape before the split**: `plugin check` also warns, under `<id>:shape:…`, about fat routes and pages, role names, kit
  bindings read off env and files it cannot sort into engine or scaffold. Excuse a misread once in `shapeExceptions`, with a
  reason
- `example-feature` is the reference that fills every slot. It ships with the kit, upgrades with it, and is there to be deleted

### What a slot does that its type does not say

- **Public mounts** (`/api/hooks/<id>`) have no session. The kit limits their rate and body size; the handler proves the caller,
  and calls `ctx.requireOn(tenantId)` before acting for an organisation. `signState` / `verifyState` prove who minted a state
  and when, not that the person still may: call `memberCan` after it. A state can be used until it expires
- **Outside mounts** (`outsideMounts`) put a route at an exact path below `/api` that another party fixes, with a reason. The
  app does not start if one overlaps another route
- **Public sites** (`publicSites`) answer whole hosts for anonymous readers, from an edge cache. A cached request reaches the
  router without cookies, and only a plain 200 is stored. Two units claiming one host fail the gate
- **Tools**: one list goes to chat, agents and MCP. A plugin never builds an MCP route: `/mcp`, `/oauth` and their
  `.well-known` documents belong to the kit. Gate a writing tool on `ctx.can`, not `scope.bypass`
- **Uploads are an `uploadTargets` entry, never a request body**: the kit caps a body at 1 MB before the route sees it
- **Plugin events** are declared, stored and delivered at least once. `ctx.emit` writes a row and queues one delivery per
  subscriber, carrying ids. Emit after the row it names is stored, with an `idempotencyKey` naming it. Agents start from one
  through `triggers`, or through `bindable` when a person picks them
- **Agent runs from a unit's route** (`ctx.startAgentRun`) start as the signed-in person, for the unit's own agents, the kit's
  and those it `dependsOn`. `answerAgentRun` and `cancelAgentRun` act on the unit's own runs, and **the route's guard is the
  only permission asked**. An `idempotencyKey` never expires: vary it to run the same work again
- **Identity**: `identityFor(c, id).signIn(…)` and `provisionFor(ctx, id)` are the only ways to sign a person in or write a
  membership. They trust the plugin about the tenant, so prove it first. `removeMembership` ends one membership;
  `deprovision` is a leaver, and under `TENANCY_MODE=single` it blocks the account
- **Inbound email** is routed by the address's local part. An address is not an organisation: the handler works out the tenant
- **Hooks**: `onTenantCreated`, `onTenantDeleted`, `onTenantStatusChanged`, `afterMembershipEnded` and the seeds are best-effort and idempotent.
  `onMembershipEnded` and `onTenantSuspended` are part of their operation, and a throw fails it. `onTenantDeleting` is asked
  first and may refuse (§1, "A unit is asked before the delete")
- **Platform knowledge** is readable by every organisation: never put tenant data in it
- **Lazy loading**: give a router, a handler (`lazyHandler`) or a page as a loader, so its code costs nothing at Worker startup
  (§10, "Worker startup"). It moves only what nothing else imports at startup

### What a unit adds to the UI

- Pages (`routes`, with a `tier`), `header` items, `homeCards`, `homeLinks`, `settingsTabs`, `chatCards`, and `sections` in a
  named slot of another unit's page. Each renders behind its guard and its own error boundary
- **Nav seams**: `nav` groups with a `section`, an `action`, `rows` from data, nested or drilled children, and `navBadges`.
  They are data, and nothing polls: the unit's `entity.changed` nudge refreshes them. Shapes and rules:
  `.claude/rules/kit/nav.md`
- **User-menu links** (`userMenu`) come after Profile and Notifications, the app's first
- **Notification links** (`notificationLinks`) say where a click on the unit's own notification goes
- `useNavigationEntries()` is every place the reader may open, as one list, for a command palette

**Known gaps**

- **Trust**: no sandbox, review or signing; nothing checks what a plugin's skill tells an agent
- **Lifecycle**: no rename migrations, only expand and contract; removing a plugin or a resource it provisioned is finished by
  hand; a plugin copied as files is refused by every command but `convert`; host files are not exported back
- **`plugin check`** finds names, not changed signatures. For a package it does not look for a tenant-isolation test, an
  `onTenantDeleted` beside a Durable Object, or its declared skills and hooks
- **Provisioning** refuses `d1`, `vectorize` and `analytics_engine`, and creates no Email Routing rule
- **Optional arguments**: the membership, support and suspension services take `units` and `after` as optional, and a
  caller that leaves one out runs no unit's hook. Leaving out `units` when a support row ends is deprecated
- **Durable Objects**: one per row cannot be purged with the tenant; derive instance names from the tenant id
- **Events**: code outside a unit can neither declare nor subscribe; an emit is not in the caller's transaction; no order
  between events; no log page, and no replay after `EVENTS_RETENTION_DAYS`
- **Public surfaces**: the rate limit is approximate and keyed on the IP; under `TENANCY_MODE=multi` a public site finds its
  owner by slug, which can be renamed and reused
- **`streamChat`** stores no turn, takes no feedback, and has no daily cap but the unit's
- **UI**: `sections` and `chatCards` have no `load` form, so one slow chunk holds its neighbours; header items get no
  overflow menu; a badge cannot sum several queries
- **Hooks**: a caller that leaves out `units` when deleting an organisation or ending support access runs no unit's hook

## 17. Connectors

An organisation's connection to Microsoft 365 (its directory and calendars) is the `connectors` and `m365` plugins, whose own
guides hold the setup, the rules and the gaps. It is not login (§2): another app registration and another grant.

The kit gives such a plugin public mounts, `signState` / `verifyState`, `sealSecret`, `ingestDocument` with an `externalId`, and
`features(tenantId)` off the request (§16).

**Known gaps:** no Google Workspace provider is published; the kit has no MCP client.

## 18. Security testing

**A finding counts only when a test proves it, and stays outside the repository until its fix has released.**
`/rf-security` is a multi-agent audit against `docs/THREAT-MODEL.md`, run only when a person asks and agrees the mode
and budget. How to run it, its cost and how to read it: `docs/SECURITY-AUDIT.md`.

- Proofs run only in the sandbox (`pnpm security:sandbox`). While a run is active a hook refuses deletes, credential
  reads and writes outside the run's directory, for every agent
- Runs live in `~/.rocketflare/security-runs/`. A public report carries counts only, never an issue
- Audit before a release that touches auth, tenancy, the identity or plugin seams, or AI tool binding
- A fixed finding's proof becomes a regression test in the package it tests, `tests/api/security/`

**Known gaps:** one run finds about half of what is there, so a clean area proves nothing; no scheduled or CI audit;
proofs run under Node, not workerd; it needs Docker and a model budget; the hook binds only Claude Code in this
checkout.

## 19. MCP server

**An AI client connects to the app at `/mcp` and acts as one person in one organisation, with that person's permissions and
nothing more.** Turning it on, connecting a client and proving a tool: `/rf-mcp`. Code and invariants:
`packages/kit-mcp/README.md`. A safe tool: `.claude/rules/kit/tools.md`.

- **Two switches**: `mcp` in `FEATURES_ENABLED`, or every MCP path answers 404; then each organisation's admin at
  Settings → MCP, off by default
- **The credential is an OAuth access token**, never a cookie or an API key. The app is its own authorization server. Clients
  identify themselves with a metadata document at an https URL (Claude and ChatGPT do), and sign-in is the app's own
  `/login`, so the single-sign-on policy, sign-up mode and blocking all apply
- **Nothing about the person is cached on the grant**: membership, role, groups and policy are read again on every call. A
  token that is wrong is 401; a person who may not is 403. Support staff cannot connect, and a global admin has only the
  membership's reach
- Removing or blocking a person revokes their connections in the same transaction. Turning MCP off suspends connections
  without revoking them
- **Tools** are the same list chat uses, filtered by the person's access and then by the organisation's exposure:
  `read_only` (the default), `all` or `selected`. A tool that asks for approval is never offered. A read-only token calling a
  write tool gets 403 `insufficient_scope`, and the client asks for more
- **The client's model typed every argument**, so `requesterUrls` is empty. Every result is marked as data and is capped in
  length
- **`/mcp/t/<slug>`** is the same server pinned to one organisation; a token works only at the URL it was granted for
- Limits are per connection, person and organisation, per minute, answered as tool errors. `mcp_tool_calls` records who called
  what and how it ended, never arguments or results
- What a client sees is `APP_NAME` and the organisation's name, never the kit's

**Known gaps**

- A client without a metadata document cannot connect: no dynamic registration, no static clients
- A call's model spend is not marked as MCP's
- Renaming an organisation's slug breaks grants made at its `/mcp/t/<slug>`
- A call refused before the handler (bad arguments, an unknown tool) is not logged
- ChatGPT cannot connect to a local dev server
- A public host name pointing at a private address is stopped by the platform, not by the document fetch
- No resources, prompts, approval tools or agents

## 20. App domains

**A domain holds this app's own concepts and logic; a plugin is a reusable capability that works across domains and across
apps.** A second process is another domain, not a new copy. Both are units: an id, a folder, the same slots, the same
namespaces. A domain is simpler: no manifest, no barrel, written in place and listed by hand. Deciding which: `/rf-design`
and `/rf-how-do-i`. Worked examples: `apps/web/src/example-hr/` and `apps/web/src/example-sales/`.

- **Where it lives**: `apps/web/src/<id>/` with `index.ts` (`defineDomain`), `server/`, `ui/` (`defineDomainUi`),
  `db/schema.ts`, and at most one `public.ts` and one `ui/public.ts`. Contracts are in `packages/shared/src/<id>/`, commands
  in `apps/cli/src/<id>/`, tests in `apps/web/tests/<id>/{api,ui,config}`
- **Five lists wire it**, one line each: `apps/web/src/app.ts`, `app-ui.ts`, `app-schema.ts`, `packages/shared/src/app.ts`,
  `apps/cli/src/app.ts`. They are the app's, and an upgrade never writes them
- **One domain per feature, everything named from its id**: job types and events `<id>.x`, `/api/<id>`, query keys `<id>:…`,
  tables from its prefix (the id's first segment and `_`, or `tablePrefix`, or an exact `tables` list)
- **Literals**: the boundary check reads `dependsOn`, `tablePrefix` and `tables` from source, so write them out
- **A domain cannot fill** `loginMethods`, `ssoPolicy`, `publicSites` or `apiPrefixes`: those are a plugin's. A route whose
  path another party fixes is an `outsideMounts` entry (§16, "Outside mounts")
- **A cron** needs its expression in both tomls: add it there first. One that runs more than hourly keeps a Neon database awake,
  which costs money

**Reaching another unit**

| You need | Use |
|---|---|
| to react when something happened | its event |
| to read or command it now | its `public.ts`, with the caller's context, along a `dependsOn` edge |
| its component or hook | its `ui/public.ts`, from your own `ui/`, along the same edge |
| an agent over both | one run: `ctx.tools` already holds every unit's tools |

- Every function in `public.ts` is `definePublic('<id>', fn)`, so it refuses while the unit is off. The callee's grants are
  not asked: the caller's door decided
- `dependsOn` names plugins too. It has no cycles, and a plugin never depends on a domain
- Using another unit's table objects is a warning, and skips its switch and its rules
- **Code two domains share** has one home. Server code belongs to the domain that owns the concept, reached through its
  `public.ts`; when neither owns it, a third domain holds it. Pure code (schemas, constants, a formula) may sit in
  `packages/shared/src/`. A shared folder of the app's own under `apps/web/src/` fails the check
- **Foreign keys to kit rows** name the kit's table through `@rocketflare/kit-sdk/schema-symbols`. Make one to `agentRuns` or
  `documents` nullable with `onDelete: 'set null'`. A file the domain stores gets its row from `storeUploadedFile`

**Who may use it**

- **Access and the switch** (§1, "Domain access and the kill switch"): an admin opens a unit to chosen groups, or turns it
  off, in Settings → Domains. `defineDomain({ access: 'groups' })` is the default for an organisation that has not chosen.
  **That default is live**: changing it in code changes it for every such organisation at the next deploy
- **Outside the doors**: a cron task is `perTenantTask`, which skips organisations where the unit is off, or an
  `allTenants` task that skips `ctx.tenantsOff` itself. A public mount calls `ctx.requireOn(tenantId)`
- **Grants** (§1, "Domain grants"): a group may be admin of one unit. `ctx.isUnitAdmin` follows that; `ctx.isAdmin` is the
  organisation's role
- **A rollout flag is separate** (§15): gate the mount with `requireFeature` and each agent with `meta.feature`. A flag is
  never a reason to split a domain
- **Its own runs**: `ctx.startAgentRun`, `answerAgentRun` and `cancelAgentRun` under the route's own guard.
  `meta.startedBy: 'unit'` keeps an agent off the generic start routes
- **Its budget**: `defineDomain({ budget })` (§9, "Budgets per agent and per domain")

**The boundary check** (`pnpm test config packages/kit-testkit/checks/config/units.test.ts`) fails an undeclared kit import,
another unit's internals, a domain missing from `dependsOn`, an export of `public.ts` without `definePublic`, and a table
outside its namespace. Each failure names the fix. A plugin missing from `dependsOn` only warns.

**Adopting an app-owned plugin as a domain.** Move one only when it holds this app's own concepts, no other app installs it and
no other repository imports its entries; otherwise it works as it is. The id and every table name stay, so there is no
migration.

**Before you start.** A domain cannot fill `loginMethods`, `ssoPolicy`, `publicSites` or
`apiPrefixes`. A plugin that does
keeps those in a plugin: split them into a small plugin of their own, or leave the whole thing a
plugin. A plugin never imports a domain, so another plugin that imports this one's entries, or
names it in `requires.plugins`, moves with it or first. Start from a clean branch.

1. **Copy the files to their domain places**, same id, and **commit the copies**: step 2 deletes the originals.

   | From | To |
   |---|---|
   | `packages/plugin-<id>/src/contracts/` | `packages/shared/src/<id>/` |
   | `packages/plugin-<id>/src/schema/` | `apps/web/src/<id>/db/`, every table exported from `schema.ts` |
   | `packages/plugin-<id>/src/ui/`, `apps/web/src/plugins/<id>/ui/` | `apps/web/src/<id>/ui/` |
   | the rest of `packages/plugin-<id>/src/`, `apps/web/src/plugins/<id>/api/` | `apps/web/src/<id>/server/`; `public.ts` stays at the domain's top |
   | `packages/plugin-<id>/tests/`, `apps/web/src/plugins/<id>/tests/` | `apps/web/tests/<id>/`, keeping `api/`, `ui/`, `config/` |
   | `apps/cli/src/plugins/<id>/` | `apps/cli/src/<id>/` |

   Move the package's own dependencies to `apps/web/package.json`.
2. **Unwire the plugin**: `pnpm plugin remove <id> --force-app-owned`, read the plan, add `--apply`, then `pnpm install`.
   It deletes `packages/plugin-<id>/` and the plugin's folders (git keeps them) and takes out its barrel lines and its
   surface. **Skip the human step it prints**: there is no drop migration, because the tables come back under the same
   names. Never edit the barrels by hand.
3. **Rewrite the imports**:
   - `@rocketflare/plugin-<id>/contracts` → `@rocketflare/shared/<id>`;
   - the package's other subpaths → a relative path inside the domain;
   - in any other unit → `@/<id>/public`, or `@/<id>/ui/public` for a page. `public.ts` holds types, contracts and
     functions that take the caller's context, never module state.
4. **Declare it.** The server entry's object `satisfies ServerPlugin<typeof shared>` becomes
   `defineDomain({ id: shared.id, shared, …the same slots })` from `@rocketflare/kit-sdk/domain`;
   the UI entry's becomes `defineDomainUi({ id: shared.id, shared, … })` from
   `@rocketflare/kit-sdk/ui-wiring`. The
   shared and CLI entries keep their shapes (`SharedDomain` is `SharedPlugin`). Then:
   - **tables**: the plugin's tables already start with the id's first segment and `_`, which is
     also a domain's default, so declare nothing. Add `tablePrefix` only when they do not. When
     another unit's id shares that first segment (`crm-leads` and `crm-deals`), give each an exact
     `tables: [...]` list;
   - **`dependsOn: ['<other>']`** for every domain whose `public.ts` it now imports, and every
     plugin whose published entries it imports;
   - a test that read a slot off an entry (`server.mounts[0]`, `ui.queryKeys`) now sees
     `ServerDomain` or `UiDomain`, where every slot is optional: write `server.mounts?.[0]` and
     `ui.queryKeys ?? {}`;
   - a domain may keep importing a plugin's published entry (`@/plugins/<other>`): only the other
     direction is refused.
5. **List it**: one line in each app list it has a half for — `apps/web/src/app.ts`, `app-ui.ts`,
   `app-schema.ts` (`export * from './<id>/db/schema'`), `packages/shared/src/app.ts`,
   `apps/cli/src/app.ts`. These files are app-owned; nothing else names the domain.
6. **Check**, in this order: `pnpm lint:fix`, `pnpm typecheck`, `pnpm db:generate` (it must print
   "No schema changes, nothing to migrate"), `pnpm test config packages/kit-testkit/checks/config/units.test.ts`
   (the boundary check), `pnpm test api apps/web/tests/<id>`, then `pnpm gate`.

What the checks say when a step is missed:

| Missed | Who says it | What it says |
|---|---|---|
| step 2 (trees moved, plugin not removed) | `pnpm plugin check` | `<manifest> is missing, and the surface says '<id>' is installed` |
| an identity slot left in `defineDomain` | `pnpm typecheck` | TS2353 `'loginMethods' does not exist in type 'DomainDefinition<…>'` |
| two units in one table namespace | boundary check | `defines the table <t>, inside the domain '<d>'s namespace ('<p>_') — give '<d>' an exact tables: [...] list` |
| `dependsOn` | boundary check | `imports '@/<d>/public' from the domain '<d>', which its dependsOn does not list` |
| `dependsOn` on a plugin (a warning) | boundary check | `imports '@/plugins/<p>' from the plugin '<p>', which its dependsOn does not list` |
| a caller reaching past `public.ts` | boundary check | `imports '@/<d>/…', inside the domain '<d>' — reach '<d>' through '@/<d>/public'` |
| a plugin still importing it | boundary check | `imports '…' from the app's domain '<d>'` |
| a table name changed | `pnpm db:generate` | a rename prompt or a new migration: put the old name back |

`pnpm plugin check` runs the same boundary check, but once the last plugin is gone it prints "No
plugins installed — nothing to check" when nothing fails, so use the config test as the record.
A domain becomes a plugin by the same steps reversed, plus a `plugin.json` (`/rf-plugin`).

**Known gaps**

- A knowledge collection follows its unit's access as a whole
- The switch does not reach a direct read of another unit's tables, and raw SQL naming them is not seen
- `public.ts` is not read for exported module state
- Removing a domain leaves its drop migration to `pnpm db:generate`, to be read before it runs

## 21. The kit's API: what is public, who acts, what conformance proves

**An app relies on the kit's public exports, every piece of work names who it acts for, and a conformance suite per contract
proves the kit's parts keep their rules.** The guide is `docs/KIT-API.md`.

- **Tiers**: `public` is for anyone; a path with `internal/` is for the kit's own packages and carries no promise; a module not
  in `exports` does not resolve. A domain or a plugin is held to the declared plugin entries (`docs/plugin-api.md`)
- **The promise**: a public name stays for the major. It is removed, or changed so callers break, only after a release that
  marked it `@deprecated`, at least one minor later
- **The actor**: a `person`, a unit's `system` actor, or the `public`. The kit builds it; read `auth.actor` or `ctx.actor` and
  pass it to the `…As` forms. A queued job runs as the person who enqueued it, and is refused if they have lost access
- **One host**: a kit function that reads both the units and the contracts takes `hostOf(c)`
- **Conformance** runs in the app's gate as kit checks, over the app's own routes and roles. A route the app changed on
  purpose waives that one case in `apps/web/src/kit-checks.ts`, with a reason; a sign-in or tenant-isolation case cannot be
  waived. Case names: `packages/kit-testkit/ROUTE-CASES.md`

**Known gaps:** the upgrader does not scan an app for the changed exports it calls; compatibility is declared by name, not
proved; the platform suites run on fakes, not real Cloudflare services. The guide has the rest.
