# /rf-plugin: reference

For looking things up mid-run. Known gaps: `docs/CONCEPTS.md` §16; the seam,
`apps/web/src/plugins/KIT.md`; the importable entries, `docs/plugin-api.md`.

**Contents:** [What you want to do](#what-you-want-to-do) · [Exit codes](#exit-codes) ·
[The manifest](#the-manifest) · [Dependencies](#dependencies) · [`defaultPlugins`](#defaultplugins) ·
[Public mounts](#public-mounts) · [Identity and SSO](#identity-and-sso) ·
[Events and agent triggers](#events-and-agent-triggers) ·
[CI in a plugin's own repository](#ci-in-a-plugins-own-repository)

## What you want to do

The one name to import for each job. A dotted name is a member of a context type (`PersonCtx.guard` is
`ctx.guard(…)`); a route's `RequestCtx` has every `PersonCtx` member. For a signature, read the entry file.

| To… | Use | From |
|---|---|---|
| Handle a request | `requestCtx` | `@rocketflare/kit-sdk/http` |
| Build a router, validate a body | `createRouter` | `@rocketflare/kit-sdk/http` |
| Check what a role may do | `PersonCtx.guard` | `@rocketflare/kit-sdk/http` |
| Check what a row-level reader may see | `PersonCtx.scope` | `@rocketflare/kit-sdk/http` |
| Check whether this deployment ships a surface | `hasFeature` | `@rocketflare/kit-sdk/auth` |
| Gate a whole mount on a feature flag | `requireFeature` | `@rocketflare/kit-sdk/auth` |
| Attach the scaffold's routes to the engine | `withRoutes` | `@rocketflare/kit-sdk/assembly` |
| Attach the scaffold's pages and nav to the engine's UI half | `withPages` | `@rocketflare/kit-sdk/assembly` |
| Read a `:id` parameter safely | `RequestCtx.uuid` | `@rocketflare/kit-sdk/http` |
| Answer a paginated list | `PersonCtx.page` | `@rocketflare/kit-sdk/http` |
| Fail with the shared error envelope | `PersonCtx.notFound` | `@rocketflare/kit-sdk/http` |
| Run a side effect after the response | `PersonCtx.defer` | `@rocketflare/kit-sdk/http` |
| Enqueue a job | `PersonCtx.enqueue` | `@rocketflare/kit-sdk/http` |
| Handle a job | `jobCtx` | `@rocketflare/kit-sdk/jobs` |
| Run a scheduled task (once per organisation; `allTenants: true` is the one opt-out) | `perTenantTask` | `@rocketflare/kit-sdk/jobs` |
| Publish a function to other units | `definePublic` | `@rocketflare/kit-sdk/auth` |
| Go on when another unit is turned off | `DomainUnavailableError` (what `definePublic` throws; catch with `instanceof`) | `@rocketflare/kit-sdk/auth` |
| Keep knowledge to the people who may open your unit | `ingestDocument` with `domain: '<your id>'` (the source's namespace; never `knowledgeSources` keyed on `scope.bypass`) | `@rocketflare/kit-sdk/knowledge` |
| Run a durable multi-step workflow | `workflowCtxOn` | `@rocketflare/kit-sdk/workflow` |
| Park a run until somebody answers | `WorkflowCtx.waitForEvent` | `@rocketflare/kit-sdk/workflow` |
| Tell open tabs a family of rows moved | `PersonCtx.nudge` | `@rocketflare/kit-sdk/http` |
| Notify one person | `notify` | `@rocketflare/kit-sdk/events` |
| Write to the audit log, as who acted | `recordActivityAs` | `@rocketflare/kit-sdk/events` |
| Know who a call acts for (to pass it on) | `PluginContext.actor` (on every context, `ToolCtx` included) | `@rocketflare/kit-sdk/types` |
| Reach a per-tenant Durable Object | `durableObject` | `@rocketflare/kit-sdk/events` |
| Store or read a file | `PersonCtx.storage` | `@rocketflare/kit-sdk/http` |
| Reach the runtime from any context (queue, store, hub, models) | `PluginContext.platform` | `@rocketflare/kit-sdk/types` |
| Write several rows as one transaction | `transaction` | `@rocketflare/kit-sdk/db` |
| Seed a new organisation | `HookCtx` | `@rocketflare/kit-sdk/db` |
| Add rows to `pnpm seed --demo` | `SeedCtx` | `@rocketflare/kit-sdk/db` |
| Declare a vendor an organisation connects (the `integrations` slot) | `defineIntegration` | `@rocketflare/kit-sdk/integrations` |
| Call that vendor from a tool, agent, event or job | `ContextIntegrations` (`ctx.integrations.client`) | `@rocketflare/kit-sdk/integrations` |
| Call an MCP server's tool from code, with no approval | `ContextIntegrations` (`ctx.integrations.mcp`) | `@rocketflare/kit-sdk/integrations` |
| Give every agent run a tool | `defineTool` | `@rocketflare/kit-sdk/ai` |
| Read what the run’s requester may read | `ToolCtx` | `@rocketflare/kit-sdk/ai` |
| Call a route's service from a tool, as the person asking | `ToolCtx.asPerson` | `@rocketflare/kit-sdk/ai` |
| Say what a gated tool will do, on the card the person approves in chat | `Tool.approvalCard`, `ToolApprovalCard` | `@rocketflare/kit-sdk/ai` |
| Offer a tool that asks for approval to MCP clients, whose app does the asking | `ToolMcpOptions.withoutApproval`, `ToolCallInfo.surface` | `@rocketflare/kit-sdk/ai` |
| Say what a chat on your page is about, and which tools it has | `defineChatContext` | `@rocketflare/kit-sdk/ai` |
| Put that chat on the page | `ChatPanel` | `@rocketflare/kit-sdk/ui-chat` |
| Write a service a route and a tool both call | `PersonCtx` | `@rocketflare/kit-sdk/http` |
| Write an agent | `AgentCtx` | `@rocketflare/kit-sdk/ai` |
| Make a side effect happen once per run | `AgentCtx.once` | `@rocketflare/kit-sdk/ai` |
| Tell open tabs a record an agent changed | `AgentCtx.nudge` | `@rocketflare/kit-sdk/ai` |
| Say which record a run is about (nudged on each state change, listed by) | `StartAgentRunInput.subject` | `@rocketflare/kit-sdk/agent-runs` |
| Run an agent after another run settles (a follow-up, as the same person) | `eventTrigger` on `KIT_RUN_SETTLED_EVENT` | `@rocketflare/kit-sdk/agent-runs` |
| Ledger a model call | `recordUsage` | `@rocketflare/kit-sdk/ai` |
| Trace a model call | `withAgentTrace` | `@rocketflare/kit-sdk/observability` |
| Restrict a row to groups | `sharedWithMyGroups` | `@rocketflare/kit-sdk/access` |
| Read or write who may see a row | `PersonCtx.visibility` | `@rocketflare/kit-sdk/http` |
| Read the reader’s groups and their types | `PersonCtx.groups` | `@rocketflare/kit-sdk/http` |
| Escape a handler with a snapshot | `RequestCtx.detached` | `@rocketflare/kit-sdk/http` |
| Read what other plugins contributed (`extensions(ctx, key)`) | `extensions` | `@rocketflare/kit-sdk/units` |
| Hand a library the whole schema (`allTables(ctx.db)`) | `allTables` | `@rocketflare/kit-sdk/db` |
| Declare a tenant-scoped table | `tenantRef` | `@rocketflare/kit-sdk/schema-symbols` |
| Give a table its RLS policy | `tenantIsolation` | `@rocketflare/kit-sdk/schema-symbols` |
| Add a nav item and a route | `UiPlugin` | `@rocketflare/kit-sdk/plugin-types` |
| Guard a nav item on a flag | `featureGuard` | `@rocketflare/kit-sdk/ui-wiring` |
| Call the API from a page | `api` | `@rocketflare/kit-sdk/ui-kit` |
| Declare contracts, jobs, subjects, flags | `SharedPlugin` | `@rocketflare/kit-contracts/plugins/api` |
| Answer a paginated list, in the contract | `paginatedResponse` | `@rocketflare/kit-contracts/plugins/api` |
| Add a CLI command | `CliPlugin` | `@rocketflare/kit-cli/plugins/api` |
| Call the API from a command | `requireClient` | `@rocketflare/kit-cli/plugins/api` |
| Prove tenant isolation | `request` | `@rocketflare/kit-testkit/integration` |
| Prove a cron task is dispatched | `runCron` | `@rocketflare/kit-testkit/integration` |
| Build a fake request context | `makeRequestCtx` | `@rocketflare/kit-testkit/unit` |
| Assert only your own entries in a shared registry | `expectOwnContributions` | `@rocketflare/kit-testkit/unit` |

Every kit-sdk form takes the context, never the app, and refuses one a test assembled by hand: build it
with `@testkit/unit`. A Workflow class is built outside any context: export a class factory the app's
worker barrel calls with `kit`, and build the context with `workflowCtxOn`.

**Another plugin's tables.** One it requires (`requires.plugins`) is a `workspace:*` dependency, its
`./schema` imported in the package's registry (`src/registry.test-d.ts`). One it reads only when installed
is a devDependency, type-imported and checked before the query:

```ts
import type { githubAccounts } from '<scope>/plugin-github/schema'
const { githubAccounts: t } = allTables(db) as { githubAccounts?: typeof githubAccounts }
```

## Exit codes

| Code | Meaning | What to do |
|---|---|---|
| 0 | a plan printed, or an apply that landed | |
| 1 | an error it names, such as a release that does not match its `release.json` | report that one to the plugin |
| 2 | usage | `pnpm plugin --help` |
| 3 | the repository is unreachable | check the URL; `--no-fetch` reuses a cached mirror (never for `list --available`) |
| 5 | no plugin package at the source | a plugin copied as files: its next release must be a package, or convert it |
| 6 | a requirement is unmet, or (`remove`) another plugin requires it; nothing written | meet it first |
| 7 | the target path exists | already installed: `upgrade`. Otherwise move the file, commit, re-run |
| 8 | applied, but `plugin check <id>` fails | the files are written: fix what the check names |

## The manifest

`packages/plugin-<id>/plugin.json`, the same file in the plugin's repository and in the app. The worked
example is `packages/plugin-example-feature/plugin.json`. Namespacing by id:
`apps/web/src/plugins/KIT.md`. Skills, hooks and host files in full: `docs/plugin-api.md`.

| Field | Rule |
|---|---|
| `kit` | a semver range of kit releases (`">=1.0.0 <2"`), written by hand. Outside it warns, never refuses. `export` converts an old `minKit` |
| `uses` | derived by `pnpm plugin export`. A name this kit lacks fails `check` |
| `repo`, `subdir` | `repo` is required: without it nothing can be upgraded. `"."` for a plugin that lives in the app, its git URL once published |
| `scaffold` | `files` and `tests` laid into the app; `assembly { server, ui, cli }`, the files the barrels import. An app of the plugin's own (a phone or desktop app) goes at `scaffold/apps/<id>/`, with its own `package.json` |
| `dependencies` | the libraries the scaffold imports, installed into the app's packages. The package's own are in its `package.json` |
| `requires` | `surfaces` and `plugins` (with `minVersion`) |
| `bindings[]` | `{ type, binding, name?, consumer?, className?, storage? }`; `type` is `kv`, `queue`, `r2`, `workflow`, `durable_object` or `images` |
| `crons`, `apiPrefixes`, `events` | written into both tomls, or checked, from here |
| `roles` | the keys of the shared entry's `roles` (`defineRoles`), each `<id>_<name>`. Offered only: the app registers them in `APP_ROLES` |
| `vars[]` | `{ key, example?, secret? }`. `secret: true` is a Worker secret, never a `[vars]` key |
| `publicSites` | `{ "hostsVar": "SITES_HOSTS" }`, for a plugin that fills that slot. The var must be in `vars[]` and not secret: provisioning reads the hosts from it |
| `workerExports` | the Durable Object and Workflow classes its worker entry re-exports |
| `dev` | `aliases` and `processes`, its dev server and build wiring; `browserPlugins`, [below](#a-vite-plugin-for-the-browsers-files) |
| `skills`, `claudeHooks`, `hostFiles` | `apps/web/src/plugins/KIT.md`, "What a plugin owns" |
| `content` | the host paths that hold words and data the app only shows, such as a guide's pages: a change to them alone is gated as documents. `docs/plugin-api.md` |
| `schema.tables` | every table. One missing is checked by nothing, and gets no migration step |
| `schema.rlsExcluded` | a table with no `tenant_id`, with the reason |
| `migrations[]` | descriptions, never files: the app generates its own |

### A Vite plugin for the browser's files

`dev.browserPlugins` names functions the package exports from `./build` (`build.ts` in its `src/`), for a plugin that must change its
own files on their way to the browser. Each gets `{ webDir }` and returns one Vite plugin. The kit runs it in `pnpm dev` and
`pnpm build`, for the browser only: it refuses a hook that would reach the Worker's build (`config`, `configureServer`…), and
names the ones it takes. `./build` runs in Node: no UI or Worker entry imports it. `plugin check` fails on a name that is not
exported; the build stops on one that returns no plugin.

### Public site hosts

`publicSites.hostsVar` in the server entry names the same var as the manifest. It is a comma-separated list, which
`publicSiteHosts(config, '<VAR>')` reads:

| Entry | `TENANCY_MODE=single` | `multi` |
|---|---|---|
| `host`, `host=<siteKey>` | the one tenant | no tenant the kit knows (`tenant.by` is `unit`): the plugin finds its owner itself |
| `host=<tenantId>`, `host=<tenantId>:<siteKey>` | refused | that tenant |

- Only a UUID is read as a tenant id. A mistyped one is a site key, which binds the host to no tenant.
- One bad entry (a host listed twice, the app's own host, a port, a tenant id under `single`) makes the plugin
  dormant: its hosts answer 503, the app runs and the log names each problem.
- A host bound by id answers 404 once its tenant is suspended or deleted, before the plugin's router runs.

**Signed-in visitors**: `publicSites.visitors: true`, or `{ verify, mail, page }`. It needs an external role in the app and,
under `multi`, a host bound by id; without them the site stays anonymous.

| Path, the kit's on that host | Takes |
|---|---|
| `POST /__auth/request` | `email`, `redirectTo`, `sentTo` (the page to show next), and what `verify` reads. JSON gets `202 { ok: true }`, whatever the address |
| `GET /__auth/callback`, `POST /__auth/confirm` | the emailed link, and its Continue button |
| `POST /__auth/logout` | `redirectTo` |

- `verify({ form, ip }, site)` is your human check (Turnstile), run before anything else: anything but `true` refuses.
  `mail(content, site)` answers `{ subject, html, text, fromName? }`. Call the site `content.siteName`: an outside person
  may not know the organisation's name. **Escape everything you put in the HTML**: names are typed by people.
- `page({ kind, org }, { host, siteKey, config, tenantId, db })` answers how the `/__auth/` pages look: `{ siteName, logo,
  colors: { light, dark }, layout, align, corners, font, fontFiles }`, each optional. They are values, never markup: the
  words, the warnings and the form are the kit's. The kit's mail takes its name for the site from `siteName` too. `fontFiles`
  are `.woff2` files under `/site-assets/`, which the app keeps in `apps/web/public/site-assets/`. A throw, text too pale to read or a logo that is not a `data:` image shows the
  kit's own page and logs why.
- `publicCtx(c).visitor` is `{ userId, tenantId, email, name, role, attrs }` or null, and `c.get('db')` is then limited to
  the organisation. Filter by it as well: RLS may be off.
- `previews: pathname => boolean` names the paths where staff look at the site. The router gets those with their
  query string and cookies, for nobody, and decides itself who may see them; nothing of them is stored.
- **The router is asked as an anonymous visitor first.** Set `PUBLIC_SITE_BY_VISITOR_HEADER` to `1` on an answer that
  would differ for somebody signed in. Only then, or after a `no-store`, is it asked again as the visitor: an answer
  with neither is everybody's.
- **A 404 never says whether the page is there**: answer a gated page and a missing one alike, body included, and send
  `no-store` on every 404. On these sites the kit makes each one `no-store`.
- A copy you store yourself (R2) keeps the header. While there is a visitor, neither read nor write one, in deferred
  work included.
- A `rememberForRequest` key, or any cache of yours, names the visitor whenever the value depends on who is asking.
- An attribute that is missing or not what you expect means no access, never all of it.
- `personAttributes: { '<role>': async ({ db, config, logger }, person) => ({ … }) }` in the server entry fills
  `visitor.attrs`. It runs on each request with a visitor. A throw answers 503; return `{}` for somebody with nothing.
- Test with `visitorAs(db, { role, tenantId, host })` from the test kit.

### Notes on the fields

- `workflow` and `durable_object` need `className`. **A `durable_object` also needs `storage` (`"sqlite"`
  or `"none"`), which can never be changed afterwards**, and takes no `name`.
- `minKit`, `hashes`, `requires.kit`, `requires.pluginApi` and `coreEdits` are refused by name. `dev.proxy`
  and `dev.siteHosts` do nothing.
- Rows for `/rf-preflight` go in the scaffold's `preflight.md`.
- A release tag is `<id>-vX.Y.Z`; a bare `X.Y.Z` tag holds every plugin in the repository at that version.
- `plugin check` also warns, under `<id>:shape:…`, about fat routes and pages, role names, kit bindings read off env
  and files it cannot sort into engine or scaffold. Excuse a misread once in `shapeExceptions`, with a reason. Under
  `<id>:…` it also holds a plugin that connects a service to `.claude/rules/kit/integrations.md`, "Five rules".
- `remove` leaves the tables, the toml blocks and the seeded host files.

## Dependencies

- **`add`** warns on a range that clashes with the app's or another plugin's, and leaves alone an app range
  inside the declared one. Applying replaces a clashing range: ask.
- **`upgrade`** refuses (exit 6) a range another installed plugin's does not admit. It removes a dependency
  the release dropped only when a plugin brought it in, no other plugin declares it and the range is still
  the plugin's. Remove a `keep` row by hand only if nothing imports it.

## `defaultPlugins`

The array in `.rocketflare.json` of plugins a fresh clone installs, each at a pinned ref. `pnpm bootstrap`
reads it (`--no-plugins` skips). `check` does not compare the installed version with the pin.

## Public mounts

`publicMounts` entries are `['/api/hooks/<id>/…', router, options?]`: a per-IP limit of 120 requests in 60
seconds and a 1 MB body cap, changed by
`{ rateLimit: { max, windowSeconds } | false, bodyLimitBytes }`. `false` is only for a sender with fixed
IPs whose signature is the gate; `bodyLimitBytes` is at most 10 MB.

A webhook URL the vendor fixes is an outside mount in `withRoutes`:
`outsideMounts: [{ path, router, access: 'public', reason, rateLimit?, bodyLimitBytes? }]`. The handler
verifies the signature before anything else; for a declared integration's `webhooks`, mount
`integrationWebhookRouter({ mode, id })` (`@rocketflare/kit-sdk/integrations`), which runs the kit's checks.
`access: 'authed'` (optional `gate`) adds auth. Details:
`.claude/rules/kit/plugin-server.md`, "Routes".

## Identity and SSO

The rules (prove the tenant first, `linkByEmail` only for a proved domain) are in
`.claude/rules/kit/plugin-server.md`. The semantics, from `packages/kit-sdk/src/identity.ts`:

**`identityFor(c, '<id>').signIn({ subject, email, emailVerified, name, tenantId?, role? })`**, returned
from a public handler that has proved a person. The kit links the identity, upserts the `idp` membership,
mints the session and answers the redirect, refusals included. Namespace `subject` yourself:
`<connection>|<nameId>`.

| Refusal | When |
|---|---|
| `account_exists` | the subject has no link and `linkByEmail` is not true |
| `no_access` | the tenant is suspended |
| `domain_unavailable` | the plugin is turned off there |
| always refused | linking by email to a `BOOTSTRAP_ADMIN_EMAILS` address |

**`identityFor(c, '<id>')` for outside people**, under an external role the shared entry offers in `roles`:

| Call | From | Organisation |
|---|---|---|
| `register({ email, role, redirectTo, profile? })` | a declared form of the plugin's public site | the host's |
| `invite({ email, role, host, redirectTo, description? })`, `revokeInvitation({ invitationId })`, `endMembership({ userId })` | a page the caller is signed in on, the visitor's public site included | the caller's |
| `signOutEverywhere()` | a declared form of a public site, for the visitor it answers | the host's |

- `register` answers the same for every address, and on a site with `visitors` the kit sets the cookie its
  `profileNonce` is for. Check Turnstile first, call it last, show one message.
- Nobody is written until the link is used. `hooks.onExternalMemberAdmitted(tx, event)` then runs in the transaction
  that writes the membership. `event.profile` is what the form sent (4 KB of JSON at most), untrusted, and absent when the link was opened in another browser.
- `kit.member.joined` and `kit.member.left` follow the commit, best effort, for external people only.
- Staff who invite are told only about members here. External inviters have daily limits of their own
  (`EXTERNAL_INVITATION_EMAILS_PER_USER_PER_DAY` and `…_PER_TENANT_…`), and `invite` may answer an earlier invitation's id again.
- `description` says what an invitation is for ("Acme Ltd, as an administrator"): one line of at most 160 characters. The
  mail and the link's page quote it. A `mail` of the plugin's own must quote it too, and escape it: a visitor may
  have chosen the name in it.
- `redirectTo` is the page of the site an accepted invitation or registration opens; without it, `/`.
- `signOutEverywhere` ends the visitor's sessions on every site of the organisation, this one too, and none on the app's
  own host. 401 when nobody is signed in.
- A person who left or was removed cannot register again. An invitation sent afterwards brings them back.
- An invitation ends with its sender's membership or a block. Revoke it yourself when the sender only loses your
  plugin's right to invite.
- Under `TENANCY_MODE=multi` the host must be bound by tenant id ("Public site hosts"), else 403 `site_not_bound`.
- Codes, limits and what staff are told that an outside inviter is not: the doc comments in `packages/kit-sdk/src/identity.ts`.

**`provisionFor(ctx, '<id>')`** is the half without a cookie, for SCIM or a sync job: `findUser`,
`upsertUser`, `setMembership`, `removeMembership`, `deprovision`, `listMembers`, `endExternalMembership`,
`deleteFormerExternal`. A suspended tenant answers 403 `tenant_suspended`.

- `removeMembership` drops the `idp` row and unpins sessions.
- `endExternalMembership({ tenantId, userId })` is `endMembership` for a job, which has no signed-in person: only a
  holder of a role your plugin offers, else `false`.
- `deleteFormerExternal({ tenantId, userId })` deletes the account of an outside person who left, when nothing in the
  deployment needs it. Call it from your `kit.member.left` handler. Rows of yours that refer to them follow your `onDelete`:
  `set null` for what the organisation keeps. In activity rows, name a person by id, never by address. They still cannot
  register again. `false`: the account stays, and the log says why.
- `deprovision` is a **leaver** (SCIM `active: false`): the same, and it deletes the sessions pinned to that
  tenant. Under `TENANCY_MODE=multi` it is never a block and never touches another tenant.
- Under `TENANCY_MODE=single` every method takes only the one tenant's id, and `deprovision` **blocks** the
  person (`blocked: true`, `blocked_source = 'plugin:<id>'`, every session ended). Only `setMembership`
  lifts your own block, never an admin's; `upsertUser` and `signIn` do not.

**`loginMethods(cfg)`** adds a login-page button; `startPath` must be under `/api/hooks/<id>/`. Its
`errors` give the copy for `?error=<id>.<name>`: redirect a failed sign-in to
`/login?error=<id>.x&email=`, never answer JSON to a browser.

**`ssoPolicy(db, email, { config })`** answers `{ required: true, methodId, tenantId, connectionId? }` for
an address whose domain the connection proved, else `null`.

- The kit then refuses that address every other way in, other plugins' `signIn` and another `connectionId`
  included. Pass the same `connectionId` to `signIn`.
- With `tenantId`, the claim is dropped while the plugin is off there, so its admin can still get in.
- It runs on every sign-in attempt: one indexed lookup. **A throw fails closed for that address.**
  `BOOTSTRAP_ADMIN_EMAILS` are exempt.

**`nativeSignIn: [{ name, redirectUri, developmentOnly? }]`** lets a phone or desktop app sign in through the system
browser. `name` is what the kit's page calls the app; the allowed redirects are on `NativeSignInApp`.

1. Keep a random `verifier` (43 to 128 url-safe characters) and `state` (32 or more) in the app. Open the system browser at
   `/auth/native?redirect_uri=…&challenge=<base64url SHA-256 of verifier>&state=…`.
2. The person signs in as usual and says yes on the kit's page. The browser goes to `<redirectUri>?code=…&state=…`.
   Check `state`. A loopback redirect takes any port.
3. Within 60 seconds, `POST /auth/native/redeem {"code","verifier"}` from the app, with no `Origin`: 204, and the session
   is the `Set-Cookie`. A code is used up by its first attempt, right or wrong. Codes: `redeemNativeSignInRoute`.

- `sso_required` and `sign_in_again` mean the browser must sign in again: start over from step 1.
- The session ends when the browser's own bound does, and stays when the browser signs out.
- Signing out in the app leaves the system browser signed in. The next person sees the page with the previous account
  and must choose "Use a different account", so say so where the app signs out on a shared device.
- **Only an https app link proves which app is asking.** Another app on the device can claim a custom scheme or a
  loopback port. Prefer an app link on phones; declare loopback only for a real desktop app.
- Nobody is handed on while visiting as support, under an external or confined role, or while your plugin is off for
  the organisation.

**A new sign-in path in the host** asks `ssoDecisionFor(db, cfg, emails, logger)` with every address
involved (asserted and account), then `ssoAllows(decision, 'core' | { pluginId, connectionId? })`. A
refusal redirects to `ssoRequiredLoginPath(decision, { returnUrl })`, or answers 403 `sso_required` with
`details.method` on a JSON route.

Worked examples: `apps/web/src/plugins/example-feature/api/sso.ts`,
`packages/plugin-example-feature/src/services/sso-policy.ts` and
`packages/plugin-example-feature/tests/api/identity.test.ts`.

## Events and agent triggers

A plugin declares an event and emits it; it never calls another plugin, nor starts an agent it does not own
from a key in a request.

- **Declare and emit**: `.claude/rules/kit/plugin-server.md`, "Agents, events and jobs". The name is
  `'<id>.<thing>.<happened>'`; a job, cron, email or public handler passes `tenantId`.
- **Subscribe**: `eventHandlers: [{ event, name, handle: (e, ctx) => mine(e, eventCtx(ctx)) }]`,
  idempotent on `e.id`. An agent subscribes itself:
  `triggers: [eventTrigger(event, { where?, input })]`.
- **The kit's events**: `kit.agent-run.settled`, `kit.member.joined`, `kit.member.left` and
  `kit.notification.created` (`KIT_EVENTS` in `packages/kit-contracts/src/registry/agents.ts` has the payloads).
- **`kit.notification.created`** follows the commit of every in-app notification, once per person, best effort:
  `{ notificationId, userId, type }`. Read the text by its id when you need it. It reaches `eventHandlers` only,
  never an agent's `triggers` or an integration's webhook. A handler that itself notifies hears its own: filter on
  `type`.
- **Your own `notify`** sends it when it is given a realtime handle: `ctx.realtime` in a route or a tool,
  `ctx.realtime.realtime` in a Workflow step, and in a job, cron task or event handler
  `const step = stepRealtime(ctx.platform.realtime, ctx)`, then `step.realtime` and `await step.settle()`.
- **A picker** ("on submit, start …"): the agent opts in with `bindable: [eventBinding(event, { input })]`;
  the editor lists `GET /api/agents/bindable?event=` (or `listBindableAgents(ctx, event)`); the plugin's
  own handler reads the STORED choice and calls `eventCtx(ctx).startBoundAgent(key)`, which answers 403
  `agent_not_bindable` without the opt-in.
- **Test** with `deliverEvents(env, db)` from `@testkit/integration` after the emitting request. Worked
  example: `packages/plugin-example-feature/src/events/`.

## CI in a plugin's own repository

A published plugin is tested against the oldest and the newest kit release its `"kit"` range admits. Its repository
needs one workflow:

```yaml
name: CI
on:
  pull_request:
  push:
    branches: [main]
jobs:
  ci:
    uses: rocketflare-dev/rocketflare/.github/workflows/plugin-ci.yml@main
    with:
      plugin_subdirs: '["plugins/approvals"]'   # omit when the plugin is the root of its repository
```

`kit_ref: <branch or tag>` tests against that one kit instead of the range. A failure at the oldest release means the
plugin uses something newer: narrow its range. A failure at the newest means the kit moved: port the plugin.
