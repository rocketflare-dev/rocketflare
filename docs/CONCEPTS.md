# CONCEPTS: what the kit has, and where it is written down

One entry per subsystem. Check here before assuming a capability exists. When one changes, change the
file named under **Read** and the gaps here.

This document is the kit's, and `kit:upgrade` replaces it. An app records its own capabilities in
`docs/app/CONCEPTS.md`.

## 1. Tenancy

Every row of domain data belongs to a tenant, and the schema is the same for one tenant or many. `TENANCY_MODE` is
`multi` (a person joins many organisations) or `single` (moving to `multi` needs no migration); `SIGNUP_MODE` is
`invite_only`, `approval` or `open`. Under `single` and `open`, an account with no membership joins at sign-in unless
it left or was removed (`tenant_departures`, which outlives the kit's own deletion of an external person's account). Roles are `owner | admin | member`,
`support` for a visiting global admin, and any the app declares; a role may be confined to named API prefixes, or
`external`, for an outside person who reaches nothing on the app's own host and whom only owners and admins see. A role the app no longer declares is treated the same way. Groups
restrict reads of documents and other restrictable rows, and grant `member` or `admin` inside one unit. An admin opens
a unit to chosen groups or turns it off for the organisation (Settings → Domains). `/admin` is the only cross-tenant
surface. A suspended organisation is closed and runs nothing; a deleted one cascades, then its files are purged.

**Read**
- Who gets in, single mode, IdP-managed organisations: `SETUP.md` 2.3c–2.4d; each var beside its schema in
  `packages/kit-core/src/config.ts`
- Roles, cells, conditions, confined roles, invitations, what no matrix changes: `.claude/skills/rf-how-do-i/roles.md`
- "Domain access and the kill switch", "Domain grants", "A unit's knowledge collection", "A unit is asked before the
  delete": `.claude/rules/kit/plugin-server.md` ("Routes", "Permissions", "Files and knowledge", "Hooks") and
  `.claude/rules/kit/domains.md`
- The invocation cache: `.claude/rules/kit/api.md`, "Reads"
- "Prompts follow their unit": `packages/kit-ai/README.md`, "Rules you must not break"; the app's wording,
  `apps/web/src/app-prompts.ts`
- Row visibility and isolation: `.claude/rules/kit/database.md`; `docs/RLS.md`

**Known gaps**
- **Invocation cache**: a long invocation (a Workflow step, a chat stream) sees another's suspension, switch or flag
  change only at its next step or turn. A unit's key is not checked against the kit's
- **Roles**: conditions exist on runs, documents and files only, and "only their own documents" cannot be expressed
  for reads; built-in labels are fixed; there are no per-tenant roles; a published plugin that compares built-in names
  ignores an added role; a role without `read Document` still reads documents through the knowledge tools
- **External roles**: a person is registered or invited into one by the plugin that offers it (`identityFor(c, id)`,
  "Identity and SSO" in `.claude/skills/rf-plugin/reference.md`) and signs in only on a public site that declares
  `visitors`; inviting an address as staff tells a role that may not see them that it is a member; the screen they
  get after signing in on the app's host does not say why it is empty
- **Units**: login methods, `ssoPolicy` and tenant hooks are not gated by the switch, because they run before an
  organisation is known; a public site may serve a cached page for about a minute after it is turned off; an
  organisation that never chose an access mode follows the unit's declared default when the code changes it
- **Deletion**: a hook that timed out may still be running, nothing locks the rows between the hooks and the delete, a
  forced delete is recorded only in the Worker's log, and the organisation's `ai_usage` goes with it
- **Groups**: no IdP group sync, no hierarchy, and no per-group role over core subjects; groups grant read only on kit
  resources
- **Knowledge**: the Documents page uploads into `core` only and cannot move a document; other files have no
  visibility; documents an agent writes are visible to the whole organisation
- **Not built**: sharing facts between organisations; an identity for people outside every organisation other than a
  link or an API key; personal API keys; a per-person right to create an organisation
- A route an app rewrites can starve an effect a service takes as an argument (activity, nudges, the audit writer),
  never widen a check

## 2. Auth

Sessions are rows in a `__Host-` cookie, 30 days sliding. Sign-in is by magic link (needs no credentials), Google,
Microsoft, any one OIDC issuer (which may also manage organisations and roles), or a plugin's own method (SAML, a
per-tenant connection); a plugin may require SSO per email domain. API keys are Bearer tokens that act as their
creator in one organisation, scoped `read` or `write`. The CLI signs in through a loopback handoff. A
phone or desktop app a unit declares (`nativeSignIn`) signs in through the system browser, `/auth/native`, and gets an
ordinary session no better than the browser's. Every security
decision is in kit-core's `identity/`, so an app may rewrite a login route and keep the checks.

**Read**
- Setting up each method and its vars: `SETUP.md` 2.1–2.4
- A new or rewritten sign-in path, cookies, return paths: `.claude/rules/kit/api.md`, "Routes are thin"
- A plugin that signs people in, `ssoPolicy`, `loginMethods`: `.claude/rules/kit/plugin-server.md`, "Signing people
  in"; `.claude/skills/rf-plugin/reference.md`, "Identity and SSO"
- The flows themselves: kit-core's `identity/`, each in its file's header

**Known gaps**
- **Sessions and limits**: nobody can list a person's sessions or end one of them elsewhere: they sign out of this one, or
  of all (Your account, "Sign out everywhere"). Past five sign-in mails to one mailbox
  in 15 minutes the route still answers 202 and sends nothing. The login rate limit counts apart in each
  Cloudflare location, and the operation locks sit on KV, so two simultaneous callers can both pass: a guard against a
  double click, not a mutex. A global admin who enters a
  suspended organisation is refused `/api/admin/*` until they switch
- **Native apps**: an app's session ends from the app, at its bound, or with all the person's others; signing the
  browser out leaves the app signed in; somebody under an SSO rule whose browser session is older than the upgrade signs
  in once more; `AUTH_OIDC_ONLY` turned on later does not end a browser session from another method, nor stop it being
  handed to an app, which gets no more than the browser had
- **Providers**: no token refresh; a personal Microsoft account signs in only once linked from account settings; one
  OIDC issuer per deployment; the `groups` claim is read and not mapped; no back-channel logout; no `private_key_jwt`
- **IdP-managed**: without `IDENTITY_WEBHOOK_SECRET` a removal waits for the next sign-in or the session's end; the
  app writes nothing back to the issuer; suspending a person does not revoke their API keys in organisations they
  joined by hand
- **Plugin sign-in**: the kit trusts the plugin for the subject, the email and the organisation, and nothing checks
  that the id given to `identityFor` is the caller's own. `deprovision` blocks the person only in `single` mode
- **External people**: a public site signs in by emailed link only; the last link asked for does not end the earlier
  ones; somebody mailed another person's link who presses Continue is signed in as that person; an external person who invites is not told that the invitation cannot work, and nor are staff when the reason is an
  account elsewhere; what a form asked for reaches the plugin only when the link is opened in the same browser;
  `kit.member.joined` and `kit.member.left` are sent for external people only; an account that owns a stored file is
  never deleted, and with `OAUTH_ENCRYPTION_KEY` replaced outright an organisation that deleted one admits nobody by
  registration
- **SSO required**: sessions that already exist are not ended, API keys are untouched, and linking a provider to a
  signed-in account is not checked

## 3. API shell

One Hono app (`apps/web/src/api/index.ts`) in one Worker (`src/worker.ts`). Auth is per mount; an unanswered path
under an API prefix is a JSON 404, never `index.html`. The content security policy is strict, with no inline script; the
SPA shell, answered before the Worker, carries the same headers from `apps/web/src/ui/public/_headers`. A body is
capped at 1 MB. An answer under an API prefix is `Cache-Control: no-store` unless its handler sets one.

**Read**
- Mounts, routes, streaming, services: `.claude/rules/kit/api.md`; the middleware order,
  `packages/kit-core/src/http/middleware/README.md`
- "Response headers": `APP_RESPONSE_HEADERS` in `apps/web/src/api/response-headers.ts`. "Security headers and the
  CSP": `APP_CSP_SOURCES` in `apps/web/src/api/csp-sources.ts`. A unit's: `.claude/rules/kit/plugin-server.md`,
  "Routes". Static files and `robots.txt`: `docs/DEPLOY.md`, "Secrets model"
- Local development, `DEV_PORT`, `DEV_HOST`, the tunnel: `SETUP.md` 1.6 and 1.10

**Known gaps:** while a tunnel or `DEV_HOST` is on, anyone who reaches the address can use the password-less dev
sign-in as any user, so use dummy data and stop it when done; the tunnel always targets port 3000; no CSP nonce or
hash; no OpenAPI.

## 4. Database

Postgres 17 with pgvector, through one of two drivers behind one seam (`DATABASE_DRIVER`: `neon` or `postgres`). One
client per invocation. Migrations go forward only, generated from the table files and proved on a scratch database.
Every query filters by its organisation, and row-level security checks again underneath: on by default in an app with
many organisations. Each checkout has its own development and test database.

**Read**
- Tables, queries, migrations, SQL supplements, the cross-tenant allow-list: `.claude/rules/kit/database.md`
- The driver seam and RLS helpers: `packages/kit-core/src/db/README.md`; choosing a driver, `docs/DEPLOY.md`,
  "Database driver"; how row-level security works and turning it on, `docs/RLS.md`
- "The gate", the test databases, "Ephemeral test database" (`TEST_DATABASE_BRANCH`, `TEST_DATABASE_ENDPOINT`):
  `.claude/rules/kit/testing.md`, "Commands" and "Database discipline"; root `KIT.md`, "Commands"
- Local databases: `SETUP.md` 1.4 and 1.8

**Known gaps**
- RLS does not stop SQL injection, and it adds a few milliseconds to a query: about 2 on Neon and 3 through Hyperdrive (`docs/RLS.md`)
- No read replicas and no read cache: every query reaches Postgres
- The gate runs under `postgres` only, and the driver guard catches only the divergences it knows: a new kind shows in
  production, or in a run on a Neon branch
- Work a streaming body defers after its handler returned is not waited for: write through `streamDatabase`
- Concurrent `db:migrate` runs against one database are not serialised
- Nothing drops the object of a supplement a release stops declaring, or of a removed unit
- Provisioning creates databases on Neon only. On any other Postgres you create them (`--database url`), and only PlanetScale has been tried end to end
- No run of the remote test target on a real Neon branch is on record

## 5. Background work and realtime

A route never runs long work: under 30 seconds is a job on the one queue, several steps an agent run on the Workflow,
and cron only dispatches, hourly at most by default. Every job runs as an actor: the person who enqueued it, checked
again when it runs, or a unit's system actor. Realtime is one `NotificationsHub` Durable Object per tenant: the
database is the truth and the WebSocket a nudge. An in-app notification is a row, a nudge and, for the units that
subscribe, the event `kit.notification.created`. Kit code reaches the runtime through `Platform`, never a binding.

**Read**
- Choosing job, run or cron, enqueueing, the actor: `.claude/rules/kit/api.md`, "Background work"
- A unit's jobs, events, cron tasks and the handler contract: `.claude/rules/kit/plugin-server.md`, "Agents, events
  and jobs"
- The kit's own events, and notifying from a unit: `.claude/skills/rf-plugin/reference.md`, "Events and agent
  triggers"
- The consumer, the actor stamp, the dead-letter queue: `packages/kit-core/src/jobs/README.md`
- Queues, Workflows, the relay, and what each `Platform` member does without its binding:
  `.claude/rules/kit/cloudflare.md`
- Nudges in the UI: `.claude/rules/kit/ui.md`, "Realtime and streams"

**Known gaps:** nothing reads, replays or alerts on the dead-letter queue; `kit.notification.created` is best effort,
so one lost to a failed queue is logged and not sent again; an `/api/admin` change nudges nobody, but
for a flag override and a withdrawn invitation; a job refused for lost access is only logged when it names no tenant;
an inbound email runs where Cloudflare starts it, and a relayed cron tick has a request's CPU limit; residency pins
storage, never processing, and a plugin's own Durable Object is not placed by it; an inbound email handler is typed
against Cloudflare's message.

## 6. Email and storage

Email goes through the sender `EMAIL_SENDER` names, by an outbox row and a job; unconfigured, it is logged. Files live
in R2 under `tenants/<tenantId>/…`, named to a browser only by their `files` row, and downloads stream through the
Worker under the tenant and visibility checks, which run on every open (only an avatar is cached); a file of a unit's
upload target also behind that unit's access mode and kill switch. An upload is three steps (prepare, a signed `PUT`, confirm) through an
upload target, never a route body. Only allowlisted types render inline.

**Read**
- The sender and its domain: `docs/DEPLOY.md`, "Email sender"; direct uploads and their caps, "Direct uploads"
- A unit's email, upload targets, storage: `.claude/rules/kit/plugin-server.md`, "Agents, events and jobs" and "Files
  and knowledge"
- Uploading from a page: `.claude/rules/kit/ui.md`, "Data"

**Known gaps:** no quotas and no listing endpoint; a replaced avatar leaves the old object; a direct upload is one
`PUT`, with no resume; a document is deduplicated only after its bytes are stored; a plugin that deletes a confirmed
object within its URL's 10 minutes cleans up a second write itself; `pnpm provision` does not onboard a Cloudflare
sending domain; an email whose enqueue fails after the commit is never sent; `bcc`, `replyTo` and extra headers
(`List-Unsubscribe`) go only through `platform.mailer.send`, never the outbox or Resend.

## 7. UI shell

React pages laid out from kit-ui's blocks and hooks. A theme is two token files; the brand is `src/brand.ts` and
`ui/brand/`, overridable per deployment; its `words` name the organisation on the kit's screens, in the kit's emails and in
the server's error messages. Home, the nav, settings tabs, the user menu and the header are data a unit
adds to. "Deploy skew": a tab left open learns of a new build from `X-App-Build`, shows `UpdateBanner`, and reloads at
its next navigation or first missing chunk. "Search" is the top bar's box (⌘K) and `/search`: pages, commands, and
every unit's `searchLists`, each reader seeing only what they may open.

**Read**
- Pages, components, data, guards, the bundle, "Design tokens": `.claude/rules/kit/ui.md`; the side nav,
  `.claude/rules/kit/nav.md`; a unit's UI, `.claude/rules/kit/plugin-ui.md`
- The blocks and the reload rule: `packages/kit-ui/README.md`
- The design conversation, `docs/design/` and trying a brand: `/rf-design`

**Known gaps:** search finds an app's own record only through a unit's `searchLists` or a fact about it, and a fact
about an app's own row by its value, not the row's name; a form left open across a deploy stays on the old build, whose calls may fail; until `/api/health`
answers the page shows the bundled name and mark; the tab's title and description are set at build from
`wrangler.toml`, whatever the environment; one logo image serves every theme; no "system" theme; the brand step
recolours one light and one dark theme only; a page's queries start when it renders; the built-in roles' labels cannot
be changed; the CLI prints raw role keys; the organisation is the only kit word an app can change (Members, API keys
and the rest are fixed); the CLI's own text and the server's logs still say "organisation".

## 8. Analytics

Not in the core: the `analytics` plugin (`/rf-plugin add analytics`) adds cubes scoped by tenant, dashboards and fact
tables rebuilt by cron. The kit owns `activity_events` only.

**Known gaps:** `activity_events` has no retention; the bootstrap has no flag to add the plugin.

## 9. AI layer

`kit-ai` holds models, chat, knowledge and prompts; `kit-agents` holds agent runs, budgets and the audit record.
`kit:ai`, `kit:chat` and `kit:knowledge` are separate units an app may leave out. One resolver picks every model: the
prompt's, the organisation's, the platform key's, Workers AI, else 503. Chat streams AG-UI and calls tools, for at
most six turns (then it offers to continue); a tool that asks first shows the person a card with every field the call runs with (its input as the
tool's schema parsed it), or the tool's own `approvalCard`, worked out on the server and again on Approve, and Approve and Cancel, and runs only on Approve, re-checked then (`chat_tool_approvals`); once answered, the card says what happened and the assistant goes on by itself,
once, with no message of the person's. A page can carry a chat about what it shows: a unit registers a "Chat context"
(`chatContexts`: what the record is, read as the person before every message; which tools; how many turns, up to 20)
and the page renders `ChatPanel`. Its threads are the person's own, one per record until they start another, listed in
the Chat page under the record's kind with the same tools there. A person who may no longer open the record can send
nothing more, and still reads there what they were told while they could: a decision, since it is their own
conversation, as an email would be. One tool list serves chat, agents and MCP, each tool declaring whether it can send data out; where
connected services bring many, chat and runs send the model a "Tool card" for each and it loads the ones it needs; the
"Autonomy tier" of a set is computed (the unit inventory, Settings → Domains, lists it), and "The trifecta" (a tool
that reads content beside one that can send it out) is refused everywhere. An agent run is a row, then a durable
Workflow instance that can ask a person, decide, spawn children and be replayed; a run whose requester was removed or
blocked settles cancelled at its next attempt, and an approver's edit to a tool call is judged by the loop's policy
(`authorizeTool`) before it runs. Budgets cap spend per run, agent,
domain and tenant. Documents are chunked, embedded and searched by meaning and keyword; a unit that indexes records
declares what they are (`knowledgeDescription`), and chat's prompt names them while search is offered; "Knowledge
facts" are typed facts read from them. Every call writes usage, a span and, for agents, an audit record.

**Read**
- Writing an agent, "Per-call model options", "Budgets", asking a person, decisions, children, versions:
  `.claude/rules/kit/agents.md`; the app's agent list, `apps/web/src/api/services/agents/KIT.md`
- Writing a tool, "The trifecta", "Autonomy tier", "An organisation may tighten a tier": `.claude/rules/kit/tools.md`
- A chat on a page: `.claude/rules/kit/tools.md`, "A chat on a page"
- Planning a slice with AI in it: `.claude/skills/rf-how-do-i/ai-traps.md`; choosing what facts to read from
  documents: `.claude/rules/kit/knowledge-facts.md`
- Changing the engines: `packages/kit-ai/README.md` and `packages/kit-agents/README.md`, which name their area guides.
  "Knowledge facts": `packages/kit-ai/src/knowledge/facts/README.md`
- Keys, caps and flags: `SETUP.md` 2.5; each var beside its schema in `packages/kit-{ai,agents}/src/config.ts`
- Tracing and "The app's own telemetry": `docs/DEPLOY.md`, "Tracing"; `.claude/rules/kit/cloudflare.md`, "Config and
  bindings"; reading traces, `/rf-traces`
- Evals: `/rf-evals`. Replay: `/rf-agent-replay`

**Known gaps**
- **Models**: what each model accepts is parsed from its id and kept by hand; Haiku 5.5's price above 100k tokens is
  not modelled; a decision on TypeSafe is unpriced; Clef takes text only, and refuses a
  question too long for it
- **Chat**: no images and no frontend tools; a chat on a page has no model of its own and external people have none; Stop
  is seen between model calls and text, so a tool already running ends first; the history
  budget counts characters; a reloaded thread's past tool calls are not relabelled; no prompt versioning
- **Governance**: an agent's own tools are invisible to the gate and the inventory, so only the run refuses them; an
  agent limit does not reach chat or MCP; chat's and MCP's tool calls are not in the audit record (an approved one, an
  integration's, and one MCP runs without its approval are), nor a handler an agent calls
  directly; the record is append-only by convention, not tamper-evident
- **Budgets** are counted, not locked: a burst can overshoot the run cap, and a run overshoots by the calls in flight.
  An override reaches only runs that start after it, and a day is a UTC day
- **Runs**: whoever may see a run (an admin of its unit too) sees its whole content, including the knowledge
  passages and document titles it retrieved as its requester, documents that viewer may not open; no token streaming; cancel takes up to three seconds, and the abandoned call may still be billed; a
  waiting run lasts as long as the Workflow instance is kept (30 days); reminders and deadlines are applied hourly, so
  an ask with `onTimeout: 'reject'` needs a `hitl.timeout` an hour below `AGENT_INTERRUPT_TIMEOUT`; an ask cannot be amended; two children spawned together may
  each get the whole remaining budget; no batch UI
- **Durable loop**: only a loop given `journal` is recorded; a key conflict is found within one attempt, not between
  two
- **Replay**: strict only inside `AGENT_TRANSCRIPT_RETENTION_DAYS`
- **Knowledge**: keyword search is English only; no page numbers; a scanned PDF has no text to search; Retry re-runs
  the same input; no UI for a re-embed's health; two identical ingests at once can both create a row; a fact is
  followed to what names it one hop only, by `lookup_facts` alone, and no page shows it
- **Facts**: about one flag in five is a false alarm on the kit's fixture, mostly a misread value; two extractions
  running at once can miss a conflict between them; a validity window on one side only counts as a conflict
- **Tracing**: no per-organisation backend and no metrics export; the backend sees a run's root span only when the run
  settles
- **Evals**: no in-app UI and no HTTP target; a run that waits on a person scores as a miss

## 10. Deployment

Two standalone tomls, production and staging, identical in everything code can see. Tagging `X.Y.Z` (the root version)
deploys staging; publishing the GitHub Release deploys production. `pnpm provision` creates the resources, secrets and
the first deploy. Config is `[vars]` under one schema. An external deployer can hold the Cloudflare token instead of
CI.

**Read**
- The runbook, secrets, residency, the release flow, startup figures at deploy: `docs/DEPLOY.md`; first deploy,
  `SETUP.md` Part 3; provisioning, `/rf-provision` (the user runs it)
- The tomls, bindings, `compatibility_date`, runtime limits: `.claude/rules/kit/cloudflare.md`
- "Worker startup" (Cloudflare refuses a deploy whose top-level code takes over 1 s), `pnpm startup`:
  `.claude/rules/kit/worker-startup.md`
- The external deployer's contract: `.claude/skills/rf-provision/deployer.md`
- Config vars: each package's `src/config.ts`, the app's `apps/web/src/config.ts`

**Known gaps:** no per-PR previews; no CLI publishing; no automated Workers-plan check; provisioning has not been run
end to end against live accounts. The kit ships the deployer's client and contract, no deployer, and comparing digests
is the deployer's job; only a promotion that publishes the staging draft reuses the bundle. Startup: a
never-at-startup library reports and does not fail by default; nothing fails the build on size, so growth is caught at
deploy; the deployer path does not read the figure; both database drivers load at startup whichever is configured;
data an outer middleware validated (`c.req.valid`) does not reach a router given as a loader.

## 11. CLI

A thin client over `/api/*` with a tenant API key, built from the route contracts.

**Read:** using it, its config file and env overrides, `apps/cli/README.md`; writing a command and the exit codes,
`.claude/rules/kit/cli.md`; where a command goes, `apps/cli/KIT.md`.

**Known gaps:** no device-code flow; one profile at a time; `logout` does not revoke the key; no shell completion; not
published; `docs ingest` takes a text file only and shares it with the whole organisation; `facts review` lists
possible matches, which are settled in the web app.

## 12. Shared package

`packages/shared` holds the app's zod contracts and `packages/kit-contracts` the kit's: private, no build, parsed by
the Worker, the UI and the CLI alike. Closed sets (agent keys, job types, subjects, flags, roles, realtime roots) are
composed from the app's unit list. A route contract binds schemas to a route.

**Read:** `packages/shared/KIT.md`; `packages/kit-contracts/README.md`; `.claude/rules/kit/api.md`, "Contracts come
first".

**Known gaps:** no OpenAPI; no contract versioning between web and CLI.

## 13. The kit and the app

An app holds kit packages (`packages/kit-*`, the kit's code, which the app may edit) and scaffold (everything else,
the app's from the first day). `pnpm kit:verify` lists what the app edited in a package; `pnpm kit:upgrade` takes a
later 1.x release, merging three ways.

- **13.1 Kit packages and the scaffold**, **13.3 Changing kit behaviour**, **13.4 An edited package file**: root
  `KIT.md`, "Changing the kit's code"
- **13.2 `kit:verify`**: `packages/kit-tools/README.md`, "The release manifest and `kit:verify`"
- **13.5 The guard**: root `KIT.md`, "Changing the kit's code"; its tiers and off switch,
  `packages/kit-tools/README.md`, "The guard"
- **13.6 The gate in an app**, "The always tier", harm fails and opinion warns: `.claude/rules/kit/testing.md`, "Where
  a test lives"; `.claude/rules/kit/code-quality.md`, "The gate". Which steps run side by side: `.claude/rules/kit/testing.md`,
  "Commands". Where its time went, as JSON lines a CI can collect (`RF_TIMINGS_FILE`): `packages/kit-tools/README.md`, "Timings"
- **13.7 Upgrading within 1.x**: `/rf-upgrade` (what happens to each kind of file:
  `.claude/skills/rf-upgrade/porting.md`); what the upgrader must keep, `packages/kit-tools/README.md`
- **13.8 Crossing from 0.x: the replant**: an app on 0.x does not upgrade to 1.x: a new 1.x app is made on a branch of
  its repository and its own code, settings and migrations are carried in. `kit:upgrade` refuses the crossing and
  prints the guide, which runs from kit 1.19.0. The database step: `docs/RLS.md`, "After a replant". The `0.52` line takes security fixes only
- **13.9 How an app is born**: `/rf-start` runs the whole path (detach, setup, the design conversation, the rename),
  `/rf-adapt` the rename alone, `/rf-build` each stage and feature after it (§13.12). A new app starts with no
  examples wired, so there is nothing to remove: they stay in `packages/kit-examples` (§20). `.rocketflare.json` holds the kit release it came from (`kit.version`), the app's
  names, its plugins and the guard's switch; the app's own version starts at `0.1.0`. Who owns each guidance file:
  root `KIT.md`, "Changing the kit's code". An app extends a kit skill in `docs/app/skills/<skill>.md`: it may add
  steps, never relax the skill's safety rules
- **13.10 Releases and porting notes**: kit repository only
- **13.11 Around the app's life**: a `SessionStart` hook announces a newer kit release (`ROCKETFLARE_UPDATE_CHECK=0`
  silences it); `docs/THREAT-MODEL.md` is the app's own
- **13.12 The build map**: `pnpm map` keeps a build's rules, tickets and phases in `.rocketflare/build/`, and hooks
  hold an unattended build's turn until it is done;
  `packages/kit-tools/README.md`, "The build map"

**Known gaps**
- **Upgrader**: it merges line by line, so adjacent edits conflict. It follows no rename of a file across releases. It
  does not run `pnpm db:migrate`, and does not report registry keys a release adds or removes. Dependencies are
  ranges, so an install may resolve versions the release was not tested with. Proven on fixtures only: a jump across
  two releases, a release that removes a package, a scaffold rename. Not tried on Windows
- **Releases are not signed**: an upgrade proves a release whole against its own manifest, not who published it. A
  file's executable bit is not in the manifest
- **"Files that run code" is a list of rules**: a file that runs some other way is not on it
- **Package tests see the fixture app**: an edit that breaks only the app's composition shows in the app's tests and
  the kit checks
- **The guard is Claude Code only**, and sees an edit made through Bash only at the end of the turn. In a checkout
  shared by two sessions, one can be told of the other's changes
- **The replant** is unproven on an app that carries published plugins as packages

## 14. Definition of done for the kit

Kit repository only.

## 15. Feature flags

A feature flag is configuration, not a permission. `FEATURES_ENABLED` is the fail-closed release gate for an
`environmentGated` flag; then the rollout decides, in this order: the tenant's override, a role ahead of rollout (not
read by a job or an event), `on`/`off`, a percentage, the registry default. A unit declares its flags in `features` in
its shared contract; keys are code, with no migration. "Gate every door": the mount, the hook that creates rows, the
page and its nav item, the agent (`meta.feature`). A flag is the platform's rollout (`/admin/feature-flags`), not the
per-organisation kill switch (§1).

**Read:** gating a mount, `.claude/rules/kit/api.md`, "Mounting"; a page or nav item, `.claude/rules/kit/ui.md`,
"Guards"; the resolver and `featureBucket`, `packages/kit-core/README.md`, "Feature flags"; a role ahead of rollout,
`.claude/skills/rf-how-do-i/roles.md` §5; in tests, `.claude/rules/kit/testing.md`, "Driving the app".

**Known gaps:** gated code still ships in the UI bundle (the server is the protection); no per-user forcing or
scheduling; a platform change reaches open tabs on their next session fetch; a flag cannot gate a surface shown before
a tenant is chosen; a key that leaves the registry keeps its rows, inert: `pnpm examples remove` writes a migration
deleting a removed example's (its recipe's `remove.flags`), `pnpm plugin remove` deletes none.

## 16. Plugins

A plugin is a reusable capability that works across domains and across apps; the app's own concepts are a domain
(§20). It is a git repository copied in: its engine a workspace package (`packages/plugin-<id>/`), its scaffold
written into the app, six barrels wiring it. It fills slots: routes, public and outside mounts, public sites, tools,
MCP prompts, upload targets, events, agents, sign-in, inbound email, hooks, cron, pages, nav, cards and settings tabs.

**Read**
- Installing, upgrading, removing, checking, authoring, "The shape before the split": `/rf-plugin`
  (`.claude/skills/rf-plugin/`)
- Adding several in one go (`plugin add --no-checks`, then `plugin finish`): `/rf-plugin`, step 2
- The seam, boundaries and namespacing: `apps/web/src/plugins/KIT.md`
- What each server slot must do, "Outside mounts": `.claude/rules/kit/plugin-server.md`. The UI slots, "User-menu
  links": `.claude/rules/kit/plugin-ui.md`. "Nav seams": `.claude/rules/kit/nav.md`
- Every importable name: `docs/plugin-api.md`. Tests: `.claude/rules/kit/testing-plugins.md`

**Known gaps**
- **Trust**: no sandbox, review or signing, of its code or its skills
- **Lifecycle**: no rename migrations, only expand and contract; removing a plugin or a resource it provisioned is
  finished by hand; a plugin copied as files is refused by every command but `convert`
- **`plugin check`** does not look, in a package, for a tenant-isolation test, an `onTenantDeleted` beside a Durable
  Object, or its declared skills and hooks
- **Provisioning** refuses `d1`, `vectorize` and `analytics_engine`, and creates no Email Routing rule
- **Optional arguments**: the membership, support, suspension and organisation-delete services take `units` and
  `after` as optional, and a caller that leaves one out runs no unit's hook. Leaving out `units` when a support row
  ends is deprecated
- **Durable Objects**: one per row cannot be purged with the tenant; derive instance names from the tenant id
- **Events**: code outside a unit can neither declare nor subscribe; an emit is not in the caller's transaction; no
  order between events; no log page, and no replay after `EVENTS_RETENTION_DAYS`
- **Public surfaces**: the rate limit is approximate and keyed on the IP; under `TENANCY_MODE=multi` a public site
  whose hosts var names no tenant id finds its owner by slug, which can be renamed and reused (deprecated), and has
  no visitors; a page that sends an anonymous visitor away is rendered twice for a signed-in one; a tenant
  cannot add a host of its own; a suspended or deleted tenant's cached page may be served for about a minute more
- **`streamChat`** stores no turn, takes no feedback, and has no daily cap but the unit's; `openChat` (a unit's own
  model loop) stops at a cap only before its next call
- **UI**: `sections` and `chatCards` have no `load` form, so one slow chunk holds its neighbours; header items get no
  overflow menu; a badge cannot sum several queries

## 17. Integrations

A vendor an organisation connects is an **integration**: a `defineIntegration` in a unit's `integrations` slot
(`kit:integrations`, flag `integrations`). The kit holds the installation, the connections (the organisation's or a
person's) with sealed, rotated credentials, the sign-in flows, the host-pinned client, whose credential acts, tools
for chat, runs and MCP with one choice each (Always allow, Needs approval or Off, an admin's and then a person's for their
own account), products an admin turns on or off, health notices and the audit record, and shows them in Settings → Integrations, My
connections and Admin. Access, a model's tools included, is the `Integration` and `IntegrationConnection` cells of the role
matrix; a person's own connection is reconnected only by them. Where an integration takes either kind of account, agents use
the organisation's for a person without their own only while an admin shares it. It is not login (§2). A plugin that connects a vendor is one too, and `pnpm plugin check` fails one that keeps the credential itself.

Where a credential may go can depend on the connection: a vendor's named `environments` (a sandbox and a production,
picked by a config key and kept by each connection), or a key that follows an admin's choice of provider
(`apiKeyAuth({ follows })`, `settingsForm`), which is deleted when the choice changes. An integration that takes both
a sign-in and a key lets the person choose.

An MCP server is used three ways, all under the organisation's MCP policy (`off` until an admin sets it, or `createIntegrationsConfig` in the app's
`src/config.ts` starts it elsewhere) and an
on/off switch, each call on one `tool.called` row saying whom it ran as: **code** calls a tool itself with
`ctx.integrations.mcp(idOrSlug)`, no approval; a **declared MCP integration** (`defineIntegration({ kind: 'mcp' })`)
offers the model the tools the code names, each starting with the approval the code sets and then the admin's choice
(Always allow, Needs approval or Off, on the integration's card), and may hold several of a vendor's servers as
products behind one sign-in (`servers`), each on or off for the organisation; an **AI tool connection** an admin adds at
run time offers the tools whose permission the admin set, one choice each. The lists of tools are kept for as long as
the organisation chooses (Settings → Integrations, an hour at first) and fetched in the background: an answer uses the list it has, so a
new tool can take that long to be offered, and a sign-in the vendor withdrew is found at the call.

**Read:** `/rf-integrate` to connect a vendor, `.claude/rules/kit/integrations.md`, `pnpm integration new`, `packages/kit-integrations/README.md`;
operating it, `SETUP.md` and `docs/DEPLOY.md`.

**Known gaps**
- Inbound webhooks: a `webhooks` declaration in `endpoint` mode (a URL and secret per connection, subscribed, renewed and unsubscribed for the vendor) or `app` mode (one URL, the operator's secret, the organisation found by the vendor's account). A delivery is verified, deduplicated and stored, then becomes typed events that start runs on one thread; admins read it, Replay it and rotate secrets under "Updates from <Vendor>". Gaps: `eventTrigger`'s typed names do not see integration events (a cast), and a payload is kept only for `INTEGRATIONS_RETENTION_DAYS`
- Outbound webhooks are declared by the developer (`outbound` on the integration: the event, a title, the handler, `target` the declared hosts or the address an admin entered); an admin only turns each on (off until then) or off, reads the delivery log and Replays one (`/api/integrations/outbound`). An event sends one delivery per organisation connection, once (the row is unique on connection, key and event), retried by the queue's backoff and `failed` after four tries or at once on a 4xx; `INTEGRATIONS_OUTBOUND_MAX_FAILURES` failed deliveries in a row turn the key off with a reason and tell the admins once. The log keeps a digest of what went out, never the payload, and Replay runs the handler again on the event. An admin does it from "Sends to <Vendor>" on the integration's card. An admin-entered address is kept whole (https, public host, no port, user name or fragment; the path and query stay), and a handler posts to `client.baseUrl` as entered or appends a `/path`. Changing the address holds people's own connections for reconnect. An integration of people's own accounts (`ownership: 'user'`) sends nothing, and a send is never batched or ordered.
- The remote MCP client speaks MCP 2026-07-28 and falls back to the 2025 revisions. It lists and calls tools only:
  no resources, prompts, subscriptions or sampling. In chat, a server that asks the person something before it acts (MCP form
  elicitation, `input_required`) has its question shown on the approval card, and the same call goes out again with the choice.
  Gaps: only a question one press answers (pick one, or yes/no), never free text, several fields or a page to open; only from a
  2026-07-28 server. In an agent run the question is an ask like any other: the run waits, and whoever may approve that agent's
  calls answers (`approvers`, else the admins), even where the account is another person's. No
  step-up on a 403 (the person reconnects), no pre-registered client (the app's metadata document, else a
  registration), and a client secret goes in the token request's body, never HTTP Basic
- A remote MCP server is an "AI tool connection" (Settings, and My connections where it takes a personal account); the CLI cannot add one. An admin edits its name, address and sign-in; a new address or sign-in signs everyone out and its tools are chosen again, and an address must answer before it is kept. Each tool has one choice, Always allow, Needs approval or Off (new: read-only Always allow, else Needs approval); the organisation's setting (Off, every tool asks first, On) is laid over it. The admin's choice is where a tool starts: in My connections a person sets any of the three for their own connection, looser or stricter, except that what the admin turned Off stays off and "every tool asks first" still asks. The same holds for the tools of an integration the code declares. The organisation's own connection ignores a person's choice. The tools reach agent runs and chat, never `/mcp`. Its logo is fetched by the server, a small PNG, ICO, WebP, JPEG or SVG (an SVG only with nothing in it that could load or run, and shown only as an image). A run that acts as a person (`actAs`) uses the organisation's connection to a server, never the person's
- Tool choices and sharing: what a tool does is the code's word and an admin cannot correct it (they can for a remote
  server's tool), and "every tool asks first" governs MCP servers' tools only. Work nobody asked for (an event, a schedule)
  uses the organisation's account whether it is shared or not. With sharing off and personal accounts not allowed, nobody's
  agent can use an integration that takes either
- Revocation at the vendor is best effort and not retried. A member whose membership ends by removal, leaving, an identity provider's sync or event, or a `support` row ending has their own connections revoked first, before the operation's transaction; a block deletes them without a call, and deleting an organisation (a cascade over every member) revokes none. The kit has no account deletion
- A declared MCP integration signs in with an API key, none, `oauth2Auth` with its endpoints, or `oauth2Auth({ discover: true })`,
  which finds the sign-in from the server as an AI tool connection does (RFC 9728, then 8414, the app's client metadata document,
  PKCE, the resource indicator), asked again at each sign-in and refresh and bound to the issuer that gave the grant. Discovery
  has no registration fallback (a server that takes no metadata document, or a local `APP_URL`, offers no sign-in), and no
  revocation at the vendor. `ctx.integrations.mcp` with `actAs` works only for a declared integration
- Home's "Connect your accounts" lists the reader's own accounts that agents would use for them and that they have not connected
  (or that need reconnecting), for declared integrations and AI tool connections alike, and the account menu's My connections
  carries their count once it is opened. It reads only the reader's own connections; an integration only a trigger acting as
  people uses is found by its event's `<id>.` prefix, and an account that takes an API key is finished on My connections
- An organisation cannot pick an environment: the operator's config does, one for new connections at a time. A key that follows a
  setting is that integration's only way to connect, and a settings form has choices and short texts only
- The vendor's redirect must return in the browser that started it (the session and the signed state name one person)
- Switching an installation back to the operator's app is tested at the service level, not in a browser
- The `google` plugin connects each person's own Google account; nothing published connects a whole Workspace with one admin's consent

## 18. Security testing

`/rf-security` is a multi-agent audit against `docs/THREAT-MODEL.md`, run only when a person asks and agrees the mode
and budget. A finding counts only when a test proves it, and stays outside the repository until its fix has released.

**Read:** running one, its cost, its outputs and how often, `.claude/skills/rf-security/guide.md`; where a fixed
finding's test goes, `.claude/rules/kit/testing.md`, "Where a test lives".

**Known gaps:** one run finds about half of what is there, so a clean area proves nothing; no scheduled or CI audit;
proofs run under Node, not workerd; it needs Docker and a model budget; the hook binds only Claude Code in this
checkout.

## 19. MCP server

An AI client connects at `/mcp` (or `/mcp/t/<slug>` for one organisation) with an OAuth access token and acts as one
person in one organisation, with that person's permissions and nothing more. The `mcp` flag ships on
(`FEATURES_DISABLED` turns it off); each organisation's admin turns it on at Settings → MCP server, off by default
(`createMcpConfig` in the app's `src/config.ts` sets where an organisation starts). Tools are the list chat uses,
filtered by the person's access and the organisation's exposure (`read_only` by default, `all` or `selected`). A unit
open to the person adds its prompts (slash commands, `mcpPrompts`) and a line to the instructions (`mcpInstructions`).

**Read:** turning it on, connecting a client, proving a tool, `/rf-mcp` and `SETUP.md` 2.10; a safe tool,
`.claude/rules/kit/tools.md`; the server's invariants, `packages/kit-mcp/README.md`.

**Known gaps**
- A client without a metadata document cannot connect: no dynamic registration, no static clients
- A call's model spend is not marked as MCP's
- Renaming an organisation's slug breaks grants made at its `/mcp/t/<slug>`
- A call refused before the handler (bad arguments, an unknown tool) is not logged
- ChatGPT cannot connect to a local dev server
- A public host name pointing at a private address is stopped by the platform, not the document fetch
- No resources or agents. The kit cannot ask for an approval here: a tool that needs one is offered only if its
  author says why it may run without (`mcp.withoutApproval`), and then asking is up to the connected app
- A read-only connection holds what a tool does through `ctx.asPerson()`. A tool that writes through its own `ctx.db`
  or `ctx.env`, calls out with `fetch`, or ends the transaction in raw SQL is held only by what it declares

An integration's tools (§17) are in that list too.

## 20. App domains

A domain holds this app's own concepts and logic; a plugin is a reusable capability that works across domains and
across apps. A second process is another domain, not a new copy. Both are units. A domain has no manifest and no
barrel: it is written in place (`apps/web/src/<id>/`) and listed by hand in five app lists. Worked examples, in
`packages/kit-examples` (read there; `pnpm examples add <id>` copies one in as the app's own domain):
`src/example-hr/` and `src/example-sales/`.

**Read**
- Declaring one, the five lists, "Reaching another unit", "Code two domains share", who may use it, the boundary
  check: `.claude/rules/kit/domains.md`
- Its slots: `.claude/rules/kit/plugin-server.md` and `plugin-ui.md`
- Deciding domain, plugin or core, and planning a slice: `/rf-how-do-i`; the design conversation, `/rf-design`
- "Adopting an app-owned plugin as a domain": `.claude/skills/rf-plugin/adopt-as-domain.md`

**Known gaps**
- A knowledge collection follows its unit's access as a whole
- The switch does not reach a direct read of another unit's tables, and raw SQL naming them is not seen
- `public.ts` is not read for exported module state
- Removing a domain leaves its drop migration to `pnpm db:generate`, to be read before it runs

## 21. The kit's API: what is public, who acts, what conformance proves

A module in a package's `exports` is public: it is removed, or changed so callers break, only after a release that
marked it `@deprecated`, at least one minor later. A path with `internal/` carries no promise. Every piece of work
names who it acts for (the actor: a person, a unit's system actor, or the public). Conformance suites prove the kit's
contracts in the app's gate.

**Read:** importing from the kit, root `KIT.md`, "Where code goes"; the actor, `.claude/rules/kit/api.md`, "Background
work"; route contracts and a rewritten kit route, `.claude/rules/kit/api.md`, "Contracts come first"; waiving a route
case, `.claude/skills/rf-how-do-i/other-questions.md`, "A test"; the suites, `packages/kit-testkit/README.md`; an
import that stopped resolving after an upgrade, `.claude/skills/rf-upgrade/porting.md`.

**Known gaps**
- The upgrader does not scan an app for the changed exports it calls: read the report's "Export changes"
- Only domains and plugins are checked: elsewhere in the app an import of an `internal/` module only warns
- A `compatible` change is declared, not proved: the typecheck finds a changed signature, `plugin check` only a
  removed name
- `job.refused` is an activity row, not an audit row; a plugin's own job type cannot opt out of the refusal
- The platform suites run on the kit's binding fakes, not real Cloudflare services; the route suites run under the
  kit's default cells, not the app's matrix, have no contract for `/ws` or the OAuth endpoints, and two pages (the
  magic-link confirmation and the profile page) call their routes without a contract; the unit-hooks suite states
  `onJobDropped` and the seed hooks but does not drive them
