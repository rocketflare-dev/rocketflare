# Threat model

What a security review of this codebase should try to break. Read by the `/rf-security` audit
(`.claude/skills/rf-security/`), and by anyone adding a route, a tenant table, a plugin or an agent tool.
`docs/CONCEPTS.md` says where each mechanism is written down, and the state of row-level security is in `docs/RLS.md`.

In an app this file is the app's own: rewrite it for your product, your users and your deployment. The
audit will not start without one.

## Scope

A multi-tenant Hono API and React UI in one Cloudflare Worker (`apps/web`), a CLI (`apps/cli`), the
kit packages (`packages/kit-*`), the app's contracts (`packages/shared`), installed plugins, and the
tooling that installs, upgrades and deploys them (`packages/kit-tools/`). A finding in a deployed build
matters more than one reachable only in local development. A default that makes a deployment unsafe
counts as deployed.

## Assets

- Tenant data: documents and their chunks, conversations, agent runs, files in R2, memberships,
  activity, notifications, and every copy derived from them (search chunks, compaction summaries,
  `ai_spans`, OTLP exports, logs).
- Credentials: sessions, API keys, magic-link and invitation tokens, tenant AI provider keys, OAuth
  tokens, plugin secrets, `OAUTH_ENCRYPTION_KEY` and everything derived from it.
- The MCP authorization server's: authorization codes, MCP access and refresh tokens
  (`mcpat_` / `mcprt_`), the sealed successor of a spent refresh token, and grants (connections) —
  one person in one organisation through one client.
- Authority: tenant roles, global admin, IdP-derived membership, domain grants, and the controls
  on each unit (access mode, kill switch, budget overrides, autonomy limits).
- Evidence: the audit record (`audit_events`), which must hold what agents did and who changed
  their rules.
- Money: model spend against platform keys.

## Actors, least to most trusted

| Actor | May | Must not |
|---|---|---|
| Anonymous visitor | Public routes, sign-in, an invitation they hold the token for | Read or change tenant data; learn whether an account exists |
| Pending or rejected user | See the pending page | Gain tenant access or platform resources |
| Member | Use what the CASL matrix grants in their tenant; see documents visible to them | Reach another tenant; read a restricted document; raise their own role |
| Admin | Manage their tenant within the matrix | Create or remove an owner; extract a stored credential |
| Owner | Everything in their tenant | Reach another tenant |
| Outside person (a role marked `external`, or one the app no longer declares) | On the app's host: sign in, switch organisation, sign out. On a public site that declares `visitors`: what its router shows them. Elsewhere, what a plugin's grants name for the role | Reach any other route over a session, key, CLI or MCP token; use a site's session on another host or on the app's; see a page made for somebody else; be raised by a group's grant; appear to staff without `read ExternalMember`; become staff through an identity provider |
| API key | Act as its tenant and role, within its stated scopes and expiry; read its creator's profile, and with a write scope edit it (`PATCH /api/me`, which the CLI uses) | Exceed either; create another key; reach `/api/admin/*`; list or act in its creator's other organisations, invitations or access requests |
| Support, global admin | Cross-tenant work through `/api/admin/*` and the audited entry path | Keep elevated access after losing the role |
| Document author (including a colleague or an uploaded file's source) | Supply text that the model reads | Steer another user's model turn into disclosure or an action |
| The model | Call tools bound to the requester's scope | Choose a tenant, or exceed the requester |
| OAuth client (an AI app connected over `/mcp`) | Act as the one person who consented, in the one organisation of the grant, within its scopes, the organisation's exposure and that person's own permissions, until the grant ends | Choose or change the organisation; act as anyone else; exceed the person, the scopes or the exposure; keep access after revocation, removal or a block; be believed about its own name or logo (only its `client_id` host is verified) |
| The client's model | Call the exposed tools through the client | Be trusted: any tool result (a document's text) can steer it, so a result must not widen its scope or change its organisation |
| Identity provider, inbound webhook sender | Assert what their configuration trusts | Be believed about anything else; replay beyond the accepted window |
| Plugin | Use the declared entries and injected context | Reach core outside them. Plugins run in-process with no sandbox, so an installed plugin is trusted like a dependency |
| Operator, developer | Control tomls, secrets, deploys | Out of scope as attackers |

Every role boundary is a security boundary: the app's matrix (`kit.roles` in `apps/web/src/kit.ts`,
`.claude/skills/rf-how-do-i/roles.md`) and the rules that read it (`packages/kit-core/src/permissions/`). `TENANCY_MODE`,
`SIGNUP_MODE`, `OIDC_MANAGED_TENANCY` and `AUTH_OIDC_ONLY` each change who may be admitted, and each
is a promise to check in every path that admits someone. `SIGNUP_MODE` does not govern an external person's
registration or invitation: a plugin that offers the role and a host bound to the organisation do. An
account made that way (`users.external_only`) is no admission to the app: `SIGNUP_MODE` treats its owner as a stranger until
something makes them staff. A removal or a departure is one too: every path that ends a
membership records it (`tenant_departures`), and sign-in's single-tenant join never undoes it. Nor does a registration
on a public site; an invitation sent after the departure does. Deleting an external person's account
(`packages/kit-core/src/identity/internal/former-external.ts`) keeps each departure as an HMAC of the address, under a key of the
organisation's own sealed with `OAUTH_ENCRYPTION_KEY`, and every check of a departure asks both. It fails shut when that key cannot be opened. A `users`
row deleted in any other way takes its departures with it.

## Trust boundaries and untrusted input

- HTTP: paths, query strings, bodies, uploads, cookies, `Origin`, `returnUrl`-style parameters.
- Tenant identity comes from the authenticated context only, never a client-supplied value. Background
  work takes it from a payload a server-side producer wrote, and re-reads rows with that tenant.
- Isolation is the predicate in every query, with row-level security under it
  (`TENANT_SCOPE_MODE`, `enforce` by default when `TENANCY_MODE=multi`). **Where it is `off`, and on the
  owner's handle (sign-in, `/api/admin/*`, `/oauth/*`, public hooks and inbound email before they scope
  themselves, sweeps, `asDatabaseOwner`), one missed `tenantId` is a
  cross-tenant read** and no second layer catches it. It does not stop injected SQL.
- Text from documents, uploads, tool results, summaries and web sources is untrusted when it reaches a
  model or the page that renders model output.
- Server-side fetches of a configured URL (`baseUrl`) are attacker-influenced: stored credentials must
  go only where the credential's owner intended.
- OIDC claims, identity webhooks, `install.sh` and a plugin's git source cross a boundary inward.
- The MCP authorization server's inputs: every `/oauth/authorize` parameter (`client_id`,
  `redirect_uri`, `resource`, `scope`, `state`, the PKCE challenge), the token endpoint's form, and
  the client metadata document, a server-side fetch from a URL an anonymous party chooses.

### MCP promises

What `/mcp` and `/oauth/*` hold (`docs/CONCEPTS.md` §19). Each is a finding if broken:

- The organisation comes from the grant only, never a tool argument, a header or a result.
- Every admission rule applies at `/oauth/authorize`, because sign-in is the app's own `/login`
  (single-sign-on policy, `SIGNUP_MODE`, blocking, IdP-managed tenancy), and `/mcp` re-checks the
  membership, role, block, suspension, MCP switch and connect policy on every call.
- Support users cannot connect; a client never carries global-admin reach.
- Revocation (by the person, an admin, member removal or a block) takes effect on the next call.
- The metadata-document fetch goes only to an https URL on the default port whose host is a public
  name (never an IP literal, `localhost`, a single-label host or a private suffix such as `.local`),
  follows no redirect, and buffers at most 5 KB. A public name that resolves to a private address is
  stopped by the platform's egress, not by this check.
- There is no open redirect: before `redirect_uri` is validated against the client's own document,
  every error is a page on our origin.
- PKCE S256 is mandatory; a code is single-use, sixty seconds, bound to its client, redirect URI,
  resource and challenge; a replayed code revokes its grant.
- A refresh token rotates; reusing a spent one revokes the grant, except an immediate retry inside
  the 30-second grace while its successor is unused.
- A token is accepted only on the URL its grant was made for (`/mcp` or `/mcp/t/<slug>`).
- Visibility (groups) and CASL are identical to the HTTP routes'; an unexposed tool cannot be
  called; a write tool needs `mcp:write` as well as the person's own permission.
- A tool that asks a person elsewhere is unknown to MCP unless its author wrote why it may run there
  (`mcp.withoutApproval`). The kit asks nobody then, by design: the connected app decides whether to ask. Such a tool
  is always a write, never lists as read-only, is refused under either autonomy limit on its unit, is told the call is
  over MCP and never that it was approved, and does not run unless its audit row is written first. The gate fails a
  reason that is blank or contradicts the tool.
- Rate limits (per connection, per person and per organisation) and the organisation's cost caps hold over MCP. A call
  limit whose store fails is skipped with a warning and the call runs (parallel calls exceed KV's write rate for one
  key); the cost caps still hold. A sign-in limit whose store fails refuses the request.
- Nothing a client or person sees names the product: `APP_NAME` and the organisation only.

### Domains, grants, access and the kill switch

A unit is the kit's `core`, an installed plugin or an app domain (`docs/CONCEPTS.md` §1 and §20). Four
controls sit on units, each a boundary:

| Control | Who sets it | What it defends | A finding if |
|---|---|---|---|
| Domain grant (`domain_grants`) | Admin+ (`manage Group`) | A group's role INSIDE one unit: only that unit's own subjects follow it | A grant changes a core subject (documents, members, settings), raises an owner, admin or support visitor, survives its group, or reaches another tenant's unit |
| Access mode (`domain_settings.access`) | Admin+ | `groups`: only granted groups and the tenant's admins open the unit | Any door lets in someone the mode excludes: API mount, UI guard, agent list, `POST /runs`, the tool lists for chat, agents and MCP, the readers of its entity types' facts, `/api/files/:id` for its upload targets' files |
| Kill switch (`domain_settings.enabled`) | Admin+ | Off: the unit's code does not run for that organisation, owners and global admins included | Any of its mounts, tools, agents, queued or parked runs, jobs, event handlers, `definePublic` functions, `perTenantTask` crons, or public mounts after `requireOn` runs while it is off there |
| `dependsOn` and `public.ts` | Code (the boundary check) | A unit reaches another only through its public door, along a declared edge | A domain imports another's internals, or a door's function runs without `definePublic` |

Trust notes:

- A call through another unit's public function is gated at the CALLER's door, not by the callee's grants
  or mode. A sales user may have `example-sales` read leave through `whoIsOnLeave` without being able to
  open HR: not a finding. A public function that decides its powers with `ctx.isUnitAdmin` (the caller's
  unit) instead of `ctx.can` is one.
- A run is stamped with its agent's unit and visibility at enqueue and never re-derived, so
  opening a unit later never widens an old run. An admin of the unit sees its runs and answers
  its `approvers: 'admin'` asks; a `member` grant reveals nothing.
- **Run visibility wins over document visibility.** Whoever may see a run (its requester, an admin of its
  unit) sees its whole content: its steps, tool results and the knowledge passages and document titles the
  run retrieved as its requester, even a document that viewer cannot open directly. Not a finding. A run
  whose retrieval reached past its requester's own visibility is one.
- **Documented as ungated** (not findings unless the code does less):
  - a public mount's door, before its handler proves a tenant
  - a public site's cache hit, between a switch, a suspension or a deletion and its propagation
  - a plugin's login method and start route under `multi`
  - a `signIn` or `ssoPolicy` claim that names no tenant
  - `onTenantCreated` and `onTenantDeleted`
  - the 409 `already_member` on an invitation, which tells a role without `read ExternalMember` that the
    address is a member
  - a global admin holding an external role: the platform flag outranks it
  - the knowledge tools for a role without `read Document`: they follow each document's visibility
  - a direct read of another unit's tables, which is a warning
- A unit's knowledge collection (`documents.domain`) and a unit's prompts follow its access mode,
  grants and kill switch. A document or prompt of a unit the reader may not open is a finding wherever
  it surfaces: the documents list, search, facts, the knowledge tools on chat, agents and MCP,
  `/api/ai/prompts`.

### Budgets

Spend is capped as a chain, tightest first: run, agent, domain, tenant, plus chat's own caps
(`docs/CONCEPTS.md` §9). Ceilings come from code and config. A tenant admin (`manage AiConfig`) may only
LOWER an agent's or a domain's (`budget_overrides`). A cap counts priced rows only, so an unpriced model
the platform pays for is refused while a cap applies. A finding if:

- an override raises a cap, or one tenant's spend or override changes another's
- an active-run cap is counted in memory rather than from `agent_runs`
- a running run's meter skips the agent's or the domain's daily cap
- a unit's `streamChat` escapes its domain's cap
- a tenant admin's model choice (an `agent_models` pin, a `workers_ai` row) puts calls the deployment pays
  for outside every cap

### Agent governance

**The inventory** (`GET /api/agents/inventory`) names every unit's tools, agents, crons, events, public
functions and data flows, and what each tool can reach. A finding if anyone below admin reads it, or it shows
another tenant's limits.

**The autonomy tier** is computed from an agent's tools, never declared: `suggest` (every tool only reads),
`approve` (every write or egress tool asks a person) or `act`. A tool that does not answer `egress` counts as
egress. `requiresApprovalWhen` is not approval, even beside `requiresApproval: true`. `maxAutonomy` on an agent
is judged over the REAL tool set before a journaled loop's first turn: above it the run fails
(`agent_autonomy_exceeded`) and nothing reaches the model. An organisation's admin may lower a tier, never raise
it (`autonomy_limits`): `approve` makes every write or egress tool ask a person, `suggest` refuses a loop
handed one. A finding if:

- a limit raises an agent above its `maxAutonomy`, or above what its tools compute
- a tightened tool runs without the approval it now needs, on any path, resuming included
- a limited unit's write or egress tool runs in chat (a unit's `streamChat` included) or on MCP
- one tenant's limit changes another's runs
- a refused loop sends anything to the model

**The trifecta** is a tool set that holds both a tool returning organisation content (private and untrusted at
once; `readsContent`, absent = true) and an unanswered egress tool. A planted instruction in a document could
then make the model send data out. It is refused in the gate, in `plugin check`, in an agent loop before its
first turn, and for chat's tools (a unit's `streamChat` included) at call time. An egress tool is answered by
`requiresApproval`, by a recorded acceptance with a reason (`egressAccepted`, for a party the organisation
chose), or by a source rule (`egressGuard`). Under that rule a URL runs without a person only when the person
wrote it, or an accepted tool's result returned it in the same run or chat: never a link from fetched content,
the model's text or another tool. A finding if:

- a guarded call runs, unapproved, with a URL from any other source, on any surface or when resuming
- a URL with a credential or a long opaque query value is requested
- a plugin's handler can widen the sources, or an acceptance passes with no reason
- the chat renderer loads a remote resource the model chose: model-written images render as links
- a kit tool's `egress` answer is wrong (a `fetch`, an email, a webhook or a publish answered `false`)

**A chat on a page** (`chatContexts`) is opened for the person by its unit before every message, before each call
that acts, on Approve and on the continuation. It narrows ordinary chat's tools and adds none. A finding if:

- a message, a hint, a model or a tool input changes which record a thread is about, or reaches the prompt as an
  instruction; what the unit wrote of the record appears outside the random-coded lines around it, or in the system
  prompt
- a tool that acts runs on another record than the open one, where its input names it as the ref does and it declares
  no `ownContextCheck`
- a tool outside the context's set is described to the model, or runs, on any of those paths
- a refusal, an unknown kind or a closed unit falls back to ordinary chat
- an approval given in one record's chat runs for another

Not a finding: a person reading their own past thread after they lost access to its record (`docs/CONCEPTS.md`, §9).

**The audit record** (`audit_events`, kept 190 days by default) holds run settles, decisions, tool calls,
approvals, and admin changes to grants, access, the kill switch, budgets and autonomy limits. A tool call is
recorded BEFORE its handler runs, and does not run if the row fails. An admin change is recorded in its own
transaction. Arguments are digests unless `AGENT_AUDIT_FULL_ARGS=true`. A finding if:

- a tool call runs unrecorded through `ctx.tools` or a journaled loop
- an admin change commits without its row
- the export (`/api/agents/audit/export`, admin+) leaks another tenant's events, or full arguments when digests
  are configured

**Documented as ungated** (not findings unless the code does less):

- MCP is not judged by the tier or the trifecta: the remote client runs its own loop
- a tool loop not handed `ctx.journal`, and a model-free agent, are not judged
- on chat and MCP only a unit's limit applies, never an agent's own
- an agent's own tools are invisible to the gate and the inventory
- chat's tool calls are not in the audit record (MCP keeps its own call log)
- the record is append-only by convention, not tamper-evident

## Out of scope

- Anything requiring a compromised operator, Cloudflare account or developer machine.
- Upstream bugs in Hono, Drizzle, workerd or similar, without a reachable impact here.
- Volumetric denial of service. Cost abuse and per-request resource exhaustion by a low-trust actor
  remain in scope.
- Scanner output with no reproduction; missing hardening where another layer already blocks the attack.
- Limits already documented in the "Known gaps" of `docs/CONCEPTS.md`, unless the code does less than
  they say, or a default turns one into a boundary failure.

## For plugin authors

A plugin runs in the same Worker as the kit, with no sandbox (`docs/CONCEPTS.md` §16). Installing one is as
trusting as merging its code, and everything above applies to it.

A plugin is handed a database client, the request's tenant and user, sealing, the job queue, storage, the
model and, on a public mount, anonymous traffic. Nothing in the runtime stops it misusing them: the review
and the tests are the control.

**What a plugin must assume about each caller.**

- **Anonymous callers** reach a public mount (`/api/hooks/<id>`) and a public site with no session.
  The handler gets no tenant and must prove the caller (a signature, `verifyState`) before it names
  one. `verifyState` has no replay ledger: a callback that must run once records that itself.
- **Members** call every authed route the plugin mounts. A member must not reach another tenant's
  rows, a row restricted from them, or a write their role does not grant. Check the role on the
  server (`ToolCtx.can`, the request's ability), never in the UI alone.
- **Tenant admins** manage their own tenant within the matrix. They must not reach another tenant,
  read a stored credential back, or raise themselves past the matrix through a plugin's settings.
- **The model** is steered by any text it reads: documents, uploads, tool results, web pages,
  email. A tool acts within the requester's grant and tenant, gates its writes on the requester's
  `manage` grant (not on `scope.bypass`, which is row visibility), and fetches only URLs the person
  wrote (`ToolCtx.requesterUrls`) or its own search returned. Model output that a page renders is
  untrusted markup.

**What the kit's seams guarantee.**

- The tenant on an injected context comes from the authenticated request or from a payload a
  server-side producer wrote, never from the client. `emit` on a tenant-bound context takes no
  tenant id, so an event cannot be forged into another tenant.
- Public mounts are confined to `/api/hooks/<id>`, rate-limited per IP and body-capped before the
  router runs. A public site gets the strict public CSP, and a cacheable request reaches its
  router without `Cookie` or `Authorization`.
- **A signed-in visitor of a public site** (`publicSites.visitors`, `publicCtx(c).visitor`) is decided by the kit on
  each request that needs them: a session made for this host and its organisation, a membership there, an external
  role, and a plugin offering it that is on. A staff or global admin session is anonymous there. The render a cache
  keeps never has a visitor, shares no database client or remembered value with the visitor's, and an answer made for one
  is never stored. A gated page and a missing one both answer a `no-store` 404; making their bodies alike is the plugin's. The visitor is no `c.get('auth')` and has no
  ability: **what a page shows them is the plugin's to decide, by its own queries**. A form posted from another origin
  arrives with none.
- `/__auth/*` on such a site takes posts from its own origin only, and opening an emailed link uses nothing. The
  Continue button binds the sign-in to the browser that opened the link, not to the person it was mailed to: whoever
  talks somebody into pressing it on the attacker's own link signs them in as the attacker. The link's token is in
  the query of one `no-store`, `no-referrer` page. The kit logs only the path, and both tomls keep query strings out of
  Cloudflare's logs and traces (`redact_query_string`).
- A public site host's organisation (`publicCtx(c).site`) is the deployment's config read by the kit, never
  the request's or the plugin's. `tenant.by` says whether the config named it by id.
- An external person's link (`identityFor(c, id).register` and `.invite`,
  `packages/kit-core/src/identity/sign-in/`) works once, on the host and for the organisation
  it was sent for, and gives only an external role the calling plugin offers. It is never redeemable at the app's own
  sign-in, nor an ordinary link on a site host. Using it changes no existing membership and no platform right. A
  registering visitor is told nothing about an address, whatever it is; staff who invite are told of members here alone;
  an external person who invites is told of none. What the visitor typed (`event.profile`) reaches the plugin
  unproved, and only from the browser that typed it. An invitation's `description` may hold a name an outsider chose: the
  kit makes it one line with no hidden character, link or address in it, and prints it only as a quotation, and only for a
  link that works. The plugin's hook runs limited to the organisation. Who may invite, revoke
  and remove is the plugin's to check.
- `sealSecret` / `openSecret` are AES-GCM under the deployment's key, and `signState` /
  `verifyState` are HMAC with a purpose and an expiry.
- `pnpm plugin check` and the host's `packages/kit-testkit/checks/config/plugins.test.ts` refuse an id that names the
  kit, a table two plugins declare, an import past the declared entries, an authed mount under
  `/api/hooks`, and a tenant table with no isolation test.

**What the plugin must prove itself.**

- **Tenant isolation of its own tables and query surfaces.** Every tenant table calls
  `tenantIsolation()`, every query filters by the tenant from the context, and the plugin's own api
  tests show tenant B cannot list, read, change or delete tenant A's rows. A query surface the kit
  cannot see (a cube, a search index, an export) needs its own isolation case. `plugin check` proves
  such a test exists, not that it is right.
- **Namespacing** (`apps/web/src/plugins/KIT.md`): nothing it names may collide with the kit or another
  plugin.
- **No secrets in a response.** A stored credential is sealed, kept in a `*_enc` column, and
  answered as `hasCredential`; never logged, never sent back, never placed in a model prompt.
- **Visibility and roles.** A row hidden from a caller answers the same 404 as a missing one, and
  an empty grant list means private.

Run `/rf-security` over an app with the plugin installed (`audit.mjs host --plugin
<repo>:<subdir>`) before a release that changes any of the above.
