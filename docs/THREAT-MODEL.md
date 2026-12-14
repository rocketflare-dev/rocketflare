# Threat model

What a security review of this codebase should try to break. Read by the `/rf-security` audit
(`docs/SECURITY-AUDIT.md`), and by anyone adding a route, a tenant table, a plugin or an agent tool.
The mechanisms are in `docs/CONCEPTS.md`, and the state of row-level security is in `docs/RLS.md`.

In an app built from the kit this file is the app's own: rewrite it for your product, your users
and your deployment. A kit upgrade replaces it while you have not changed it; once you have,
the upgrade merges the kit's changes three ways, or, where that conflicts, leaves your file as it is
with the kit's change as a suggestion, and it never brings the file back once deleted
(`docs/CONCEPTS.md` §13). The audit will not start without one.

## Scope

A multi-tenant Hono API and React UI in one Cloudflare Worker (`apps/web`), a CLI (`apps/cli`), the
kit packages (`packages/kit-*`), the app's contracts (`packages/shared`), installed plugins, and the
tooling that installs, upgrades and deploys them (`packages/kit-tools/`). A finding in a deployed build matters more than one reachable only in local
development; a default that makes a deployment unsafe counts as deployed.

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
`docs/ROLES.md`) and the rules that read it (`packages/kit-core/src/permissions/`). `TENANCY_MODE`,
`SIGNUP_MODE`, `OIDC_MANAGED_TENANCY` and `AUTH_OIDC_ONLY` each change who may be admitted, and each
is a promise to check in every path that admits someone.

## Trust boundaries and untrusted input

- HTTP: paths, query strings, bodies, uploads, cookies, `Origin`, `returnUrl`-style parameters.
- Tenant identity comes from the authenticated context only, never a client-supplied value. Background
  work takes it from a payload a server-side producer wrote, and re-reads rows with that tenant.
- Isolation is application predicates. Row-level security is inert by default, so **one missed
  `tenantId` is a cross-tenant read**, and no second layer catches it.
- Text from documents, uploads, tool results, summaries and web sources is untrusted when it reaches a
  model or the page that renders model output.
- Server-side fetches of a configured URL (`baseUrl`) are attacker-influenced: stored credentials must
  go only where the credential's owner intended.
- OIDC claims, identity webhooks, `install.sh` and a plugin's git source cross a boundary inward.
- The MCP authorization server's inputs: every `/oauth/authorize` parameter (`client_id`,
  `redirect_uri`, `resource`, `scope`, `state`, the PKCE challenge), the token endpoint's form, and
  the client metadata document fetched from the URL the client chose — a server-side fetch an
  anonymous party aims.

### MCP promises

What `/mcp` and `/oauth/*` must hold (`docs/CONCEPTS.md` §19); each is a finding if broken:

- The organisation comes from the grant only — never a tool argument, a header or a result.
- Every admission rule applies at `/oauth/authorize`, because sign-in is the app's own `/login`
  (single-sign-on policy, `SIGNUP_MODE`, blocking, IdP-managed tenancy), and `/mcp` re-checks the
  membership, role, block, suspension, MCP switch and connect policy on every call.
- Support users cannot connect; a client never carries global-admin reach.
- Revocation (by the person, an admin, member removal or a block) takes effect on the next call.
- The metadata-document fetch goes only to an https URL on the default port whose host is a public
  name — never an IP literal, `localhost`, a single-label host or a private suffix (`.local`,
  `.internal`, …) — follows no redirect, and cannot be made to buffer more than 5 KB. A Worker
  cannot resolve DNS, so a public name that resolves to a private address is stopped by the
  platform's egress, not by this check (`docs/CONCEPTS.md` §19, Known gaps).
- There is no open redirect: before `redirect_uri` is validated against the client's own document,
  every error is a page on our origin.
- PKCE S256 is mandatory; a code is single-use, sixty seconds, bound to its client, redirect URI,
  resource and challenge; a replayed code revokes its grant.
- A refresh token rotates; reusing a spent one revokes the grant, except an immediate retry inside
  the 30-second grace while its successor is unused.
- A token is accepted only on the URL its grant was made for (`/mcp` or `/mcp/t/<slug>`).
- Visibility (groups) and CASL are identical to the HTTP routes'; an unexposed tool cannot be
  called; a write tool needs `mcp:write` as well as the person's own permission.
- Rate limits (per connection and per organisation) and the organisation's cost caps hold over MCP.
- Nothing a client or person sees names the product: `APP_NAME` and the organisation only.

### Domains, grants, access and the kill switch

An app holds its processes as UNITS: the kit's `core`, installed plugins, and app domains
(`docs/CONCEPTS.md` §1 and §20). Four tenant-scoped controls sit on them, each a boundary:

| Control | Who sets it | What it defends | A finding if |
|---|---|---|---|
| Domain grant (`domain_grants`) | Admin+ (`manage Group`) | A group's role INSIDE one unit: only that unit's own subjects follow it | A grant changes a core subject (documents, members, settings), raises an owner, admin or support visitor, survives its group, or reaches another tenant's unit |
| Access mode (`domain_settings.access`) | Admin+ | `groups`: only granted groups and the tenant's admins open the unit | Any door — API mount, UI guard, agent list, `POST /runs`, the tool lists for chat, agents and MCP, the knowledge facts readers of its entity types — lets in someone the mode excludes |
| Kill switch (`domain_settings.enabled`) | Admin+ | Off: the unit's code does not run for that organisation, owners and global admins included | Any of its mounts, tools, agents, queued or parked runs, jobs, event handlers, `definePublic` functions, `perTenantTask` crons, or public mounts after `requireOn` runs while it is off there |
| `dependsOn` and `public.ts` | Code (the boundary check) | A unit reaches another only through its public door, along a declared edge | A domain imports another's internals, or a door's function runs without `definePublic` |

Trust notes:

- A call through another unit's public function is gated at the CALLER's door, not by the
  callee's grants or mode: a sales user may have `example-sales` read leave through
  `whoIsOnLeave` without being able to open HR, on their role in HR. That is the design; a
  public function that decides its powers with `ctx.isUnitAdmin` (the caller's unit) instead of
  `ctx.can` is a finding.
- A run is stamped with its agent's unit and visibility at enqueue and never re-derived, so
  opening a unit later never widens an old run. An admin of the unit sees its runs and answers
  its `approvers: 'admin'` asks; a `member` grant reveals nothing.
- **Documented as ungated** (CONCEPTS §1 and §20 Known gaps; not findings unless the code does
  less): what has no organisation yet — a public mount's door before its handler proves a tenant,
  a public site's cache hit between a switch and its propagation, a plugin's login method and
  start route under `multi`, a `signIn` or `ssoPolicy` claim that names no tenant,
  `onTenantCreated` and `onTenantDeleted`; and a direct read of another unit's tables (a warning,
  not refused). A plugin export that is not `definePublic` fails the boundary check, and a plain
  cron task of a unit that is off anywhere is refused.
- A unit's knowledge collection (`documents.domain`) and a unit's prompts follow its access mode,
  grants and kill switch (CONCEPTS §1): a document or prompt of a unit the reader may not open is
  a finding wherever it surfaces — the documents list, search, facts, the knowledge tools on chat,
  agents and MCP, `/api/ai/prompts`.

### Budgets

Spend is capped as a chain, tightest first: run → agent → domain → tenant, plus chat's own caps
(`docs/CONCEPTS.md` §9). Ceilings come from code and config; a tenant admin (`manage AiConfig`)
may only LOWER an agent's or a domain's (`budget_overrides`). It defends model spend against a
low-trust actor and against a runaway agent. A finding if: an override raises a cap; an active-run
cap is counted in memory rather than from `agent_runs`; a running run's meter skips the agent's or
the domain's daily cap; one tenant's spend or override changes another's; a unit's
`streamChat` escapes its domain's cap; or a tenant admin's model choice (an `agent_models` pin, a
`workers_ai` row) puts calls the deployment pays for outside every cap (a cap counts priced rows
only, so an unpriced platform-billed model is refused while one applies).

### Agent governance: inventory, tier, maxAutonomy, the trifecta, the audit record

- **The inventory** (`GET /api/agents/inventory`, admin+) is read from the code: every unit's
  tools, agents, crons, events, public functions and their callers, and data flows. It names every
  tool and what it can reach, so it is admin-only; it reveals no tenant data beyond the
  organisation's own autonomy limits. A finding if a member reads it, or it lists another
  tenant's limits.
- **The autonomy tier** is computed, never declared: `suggest` (every tool only reads), `approve`
  (every write or egress tool asks a person), `act`. A tool that does not answer `egress` counts as
  egress, and `requiresApprovalWhen` is not approval, even beside `requiresApproval: true`.
  **`maxAutonomy`** on an agent is a ceiling judged over the REAL tool set before a journaled
  loop's first turn; above it the run fails (`agent_autonomy_exceeded`) and nothing reaches the
  model. **An organisation may lower a tier,
  never raise it** (`autonomy_limits`, admin+): `approve` makes every write or egress tool in that
  agent's loops ask a person, `suggest` refuses a loop handed one. A finding if: a limit raises an
  agent above its `maxAutonomy` or above what its tools compute; a tightened tool runs without
  the approval it now needs on any path (the resume path included); a limited unit's write or
  egress tool runs in chat (a unit's `streamChat` included) or on MCP; one tenant's limit changes
  another's runs; or a refused loop sends anything to the model.
- **The trifecta** is a set holding a tool that returns organisation content (private and
  untrusted at once, `readsContent`, absent = true) and an egress tool nothing answers: a planted
  instruction in a document can make the model send data out. It is REFUSED — gate, `plugin
  check`, an agent loop before its first turn, chat's tools (a unit's `streamChat` included) at
  call time. An egress tool is answered by `requiresApproval`, a recorded acceptance (`egressAccepted`, egress to a party the
  organisation chose) or a source rule (`egressGuard`): the kit runs a guarded URL without a
  person only when the person wrote it or an accepted tool's result returned it in the same run
  or chat; never a link from fetched content, the model's text or another tool. A finding if: a
  guarded call runs, unapproved, with a URL from any other source, on any surface or the resume
  path; a URL with a credential or long opaque query value is requested; a plugin's handler can
  widen the sources; or an acceptance is accepted with no reason. The chat
  renderer counts as egress: model-written images render as links, so nothing loads without a
  click. A finding if: the renderer loads a remote resource the model chose; or a kit tool's
  `egress` answer is wrong (a `fetch`, an email, a webhook or a publish answered `false`).
- **The audit record** (`audit_events`, 190 days by default) is what agents did and who changed
  their rules: run settles, decisions, tool calls (recorded BEFORE the handler runs; a call whose
  row fails does not run), approvals, and admin changes to grants, access, the kill switch,
  budgets and autonomy limits, each in the change's transaction. Arguments are digests unless
  `AGENT_AUDIT_FULL_ARGS=true`. A finding if: a tool call runs unrecorded through `ctx.tools` or
  a journaled loop; an admin change commits without its row; the export
  (`/api/agents/audit/export`, admin+) leaks another tenant's events or full arguments when
  digests are configured.
- **Documented as ungated** (CONCEPTS §9 Known gaps): MCP is not judged by the tier or the
  trifecta (the remote client runs its own loop); a tool loop not handed `ctx.journal`, and a
  model-free agent, are not judged; on chat (the kit's and a unit's `streamChat`) and MCP only a
  unit's limit applies, never an agent's own; an agent's own tools are invisible to the gate
  and the inventory; chat's tool calls are not in the audit record (MCP keeps its own call log),
  and the record is append-only by convention, not tamper-evident.

## Out of scope

- Anything requiring a compromised operator, Cloudflare account or developer machine.
- Upstream bugs in Hono, Drizzle, workerd or similar, without a reachable impact here.
- Volumetric denial of service. Cost abuse and per-request resource exhaustion by a low-trust actor
  remain in scope.
- Scanner output with no reproduction; missing hardening where another layer already blocks the attack.
- Limits already documented in the "Known gaps" of `docs/CONCEPTS.md`, unless the code does less than
  they say, or a default turns one into a boundary failure.

## For plugin authors

A plugin runs in the same Worker as the kit, with no sandbox (`docs/CONCEPTS.md` §16). Installing
one is as trusting as merging its code, so the threat model above applies to it in full: a hole in
a plugin is a hole in every app that installs it.

**What a plugin's author is trusted with.** Everything the declared entries and the injected
contexts hand over: a database client, the tenant and user of the current request, the requester's
CASL grant, the sealing key behind `sealSecret`, the job queue, storage, the model, and for a
public mount or public site, anonymous traffic. Nothing in the runtime stops a plugin misusing
them; the review and the tests are the control.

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
- **Namespacing.** Tables, job types (`<id>.x`), query keys (`<id>:`), routes (`/api/<id>`) and
  CUSTOM events (`<id>.`) carry the plugin's id; never `kit.`.
- **No secrets in a response.** A stored credential is sealed, kept in a `*_enc` column, and
  answered as `hasCredential`; never logged, never sent back, never placed in a model prompt.
- **Visibility and roles.** A row hidden from a caller answers the same 404 as a missing one, and
  an empty grant list means private.

Run `/rf-security` over an app with the plugin installed (`audit.mjs host --plugin
<repo>:<subdir>`) before a release that changes any of the above.
