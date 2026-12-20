# CONCEPTS — what is built, and why

The kit for agentic business applications: one multi-tenant app holding every process as a domain,
with agents acting on its records under each user's permissions.

One section per subsystem: what it does, the invariant it protects, the decision behind it
(D-numbers), and its **Known gaps**. Check here before assuming a capability exists; update it when
you change one. **Keep it short** — a section states the rule and points at where the detail lives.
Conventions and mechanics belong in `.claude/rules/kit/*.md` and the per-directory `KIT.md` files;
setup in `SETUP.md`; Cloudflare topology in `docs/DEPLOY.md`; RLS in `docs/RLS.md`. This document
is the kit's: in a copy `kit:upgrade` replaces it whole, so an app records its own capabilities in
`docs/app/CONCEPTS.md` and its conventions in its `CLAUDE.md` files and `.claude/rules/app/` (§13).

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

**Layout (D26).** A pnpm workspace: `apps/web` (the Worker — Hono API + React UI, §§1–10),
`apps/cli` (§11), `packages/shared` (zod contracts, §12), and `apps/evals` (developer-run eval
suites on vitest 4, §9 — never part of the gate).

---

## 1. Tenancy

**Every row of domain data belongs to a tenant, and the schema is the same for one tenant or many.**

- **`TENANCY_MODE = multi | single` (D25)** is configuration, not a fork. `multi`: users join many
  tenants via `tenant_users`, the session carries the current one. `single`: one tenant, every
  admitted user auto-joins as `member`; multi-only surface is 404 `tenancy_mode_single`
  (`requireMultiTenant`) and hidden via `useTenancyMode()`. Switching to `multi` needs no migration.
  The auto-join (`onNoTenant`) runs for a NEW person `SIGNUP_MODE` admits, for dev login and for a
  `BOOTSTRAP_ADMIN_EMAILS` admin (who creates the tenant on an empty database); a returning person
  with no membership gets a tenant-less session instead. **`TENANT_ADMIN_EMAILS`** (single only, the
  config refuses it under `multi` and for an address outside `ALLOWED_EMAIL_DOMAINS`) makes that
  auto-join `admin` instead of the join role, for an address matched whole and case-insensitively
  whose sign-in was the kit's own and verified (`onNoTenant`'s `proof: 'kit'` and
  `users.email_verified_at`; a plugin's identity provider and an unverified admission get the join
  role, and a caller of `onNoTenant` that names no proof grants nothing). It is read at the first
  join only: an existing membership is never promoted or demoted by the list. It admits nobody;
  `member.joined`'s metadata records the role, and the join is logged. Enterprise identity in single mode: the
  one tenant IS the deployment, so the identity seam takes only its id (another is a tenant that
  does not exist), a plugin's `deprovision` BLOCKS the leaver (§16), `OIDC_MANAGED_TENANCY` refuses
  to load (it creates one tenant per issuer org), and the admin console's issuer-org link and
  organisation delete answer 404 `tenancy_mode_single`.
- **`SIGNUP_MODE = open | invite_only | approval` (D9)**, default `invite_only`. Uninvited logins
  land on `/pending`; `approval` also files an `access_requests` row at *verify* time;
  `open` gives a personal tenant through `onNoTenant`. Invitations are handled first on every login
  path, and every fallback gates on "has no memberships", not "is new". `POST /api/tenants` refuses
  a person with no membership whose access request is pending or rejected (403
  `pending_approval`; a global admin is not held by one), and one person's owned organisations stop
  at `MAX_OWNED_TENANTS_PER_USER` (default 10, global admins exempt, 403 `tenant_limit_reached`),
  counted under a lock on the user row so simultaneous grants cannot pass it.
  **`TENANT_CREATION = self_service | admin_only`** (missing or blank = `self_service`; kit-core's
  config slice) closes self-service creation: under `admin_only`, `POST /api/tenants` answers 403
  `tenant_creation_admin_only` to everyone but a global admin, and the session's `canCreateTenant`
  is false for them, so the UI offers no "Create organisation". One rule, `tenantCreationRefusal`
  (`packages/kit-core/src/org/tenants.ts`), answers both: IdP-managed tenancy first (409
  `idp_managed`), then this switch, then the access request (so a pending or rejected requester
  gets `tenant_creation_admin_only` under `admin_only`). It is for an app whose organisations
  exist only as a side effect of its own action: the app's code (`createTenantForUser`), the admin
  console's access-request approval into a new organisation and IdP-managed tenancy are untouched.
  `loadConfig` refuses `admin_only` with `SIGNUP_MODE=open` under `TENANCY_MODE=multi`, since open
  sign-up founds a personal organisation for each new person. The ceiling holds
  wherever ownership is gained: creating an organisation, a promotion to `owner` on the members
  route, and accepting an `owner` invitation (refused, the invitation left pending). The same
  number bounds the organisations one person may CREATE per UTC day through `POST /api/tenants`
  (`tenant_creation_counters`, no foreign key to `tenants`, pruned nightly), so deleting an
  organisation frees a place under the ceiling but not the day's creation: one account's daily
  agent allowance is bounded by `AGENT_TENANT_DAILY_COST_USD` × the ceiling × 2 at most.
- **`ALLOWED_EMAIL_DOMAINS` (the email-domain fence)**, a comma list, unset = every domain. Set,
  only an address whose domain (the part after the last `@`, lowercased) equals a listed one may
  sign in, be admitted, be invited or accept an invitation; `acme.com` does not admit
  `a@eu.acme.com`, so list each subdomain. An address in `BOOTSTRAP_ADMIN_EMAILS` always passes.
  One check (`emailDomainAllowed`, `@rocketflare/kit-core/identity/admission`) runs at each door: a
  magic-link request outside the fence mints and mails nothing and still answers 202; `admitUser`
  refuses `email_domain_not_allowed` before anything else; the OAuth/OIDC callback and a plugin's
  `identity.signIn` refuse every address they name (the asserted one and a linked account's) before
  linking or admitting, redirecting to `/login?error=email_domain_not_allowed`. It is the outer
  fence: an invitation, open sign-up, `admittedBy: 'idp'`, `OIDC_ADMIT_CLAIM` and
  `OIDC_MANAGED_TENANCY` claims all sit inside it. `POST /api/invitations` answers 403
  `email_domain_not_allowed`, a bulk invite skips the address with that reason, and resending or
  accepting an invitation sent before the fence is 403 too (`acceptInvitation` requires the
  fence's config, so no caller can leave it out); so is approving an access request lodged before
  it. A plugin's provisioning (`upsertUser`, `setMembership`) refuses a person outside it, existing
  or not. What a sign-in left behind is checked at each use: an API key made by a person outside
  the fence, and an MCP grant of one (each call and the consent screen), answer 403
  `email_domain_not_allowed`. `GET /auth/methods` names the domains (`allowedEmailDomains`), so
  the login page (`useSignIn`) asks for an address in one and stops the first magic-link request for
  another; the same address again is sent, because the page is a hint (a bootstrap admin may use any
  address) and the server checks. With exactly one domain the sign-in redirect carries
  a hint (Google `hd`, Microsoft `domain_hint`); the hint only picks the account, the server checks.
  Google must also return an `hd` claim (its Workspace) in the list, since a consumer Google account
  can carry a company address; only a bootstrap admin whose domain is not listed is spared it.
  Microsoft must have verified the address's domain in its directory (`emailVerified`), linked
  account or not, since a personal Microsoft account can use any address as its sign-in name. Known gaps, by design: a SESSION
  that exists when the fence is turned on lasts until it ends, and from it the person can still mint
  a key or connect an AI client (neither works). To cut someone off now, block them in `/admin`
  (`POST /api/admin/users/:id/block`: every session ends, their MCP grants are revoked) or remove
  them from each organisation (`DELETE /api/members/:userId`); revoke their keys from Settings → API
  keys (`DELETE /api/keys/:id`; `rocketflare keys list` shows them) and an organisation's AI
  clients from its MCP page (`POST /api/mcp/connections/revoke-all`). A generic OIDC issuer has no
  standard hint, so only the server check applies; dev login and linking a provider to the
  signed-in account are not fenced.
- **Roles (D10).** The built-in `owner | admin | member` plus `support` (minted from `/admin`,
  visible to the customer), and any role the app declares (below); `users.isGlobalAdmin` is a
  platform flag. **Changing what a role can do — a cell, a condition, a field rule, a property, an
  added role, with every refusal and what to run afterwards — is `docs/ROLES.md`.** Default for a new subject: owner/admin/support
  `manage`, member `read` with route-scoped writes. **A cell may carry conditions, on three
  subjects only**: the member's `AgentRun` (manage when they requested it), `Document`
  update/delete and `File` delete (when they added it) are CASL conditions over the fields a
  subject declares (`@rocketflare/kit-contracts/registry/subjects`), resolved against the ability's ACTOR
  (who is asking, and through which credential). Every check about one of those records passes
  the instance, and the run lists derive their `WHERE` from the same rules (`rulesToSql`), so a
  list and a check cannot disagree; `checkMatrix` refuses at start a condition the interpreter
  cannot translate, a condition on `read Document`/`File` (their reads are still the visibility
  predicate), and any field but the declared ones (never `tenantId`). The roster takes a FIELD
  rule (`read TenantMember` over named fields; the service returns only those). Every other
  "own row" (conversations, notifications, review items, feedback) is still a route predicate.
  Known gaps: "only their own documents" is not expressible yet (document reads are the
  visibility predicate). A role's PROPERTIES (`seesAllRows`, `platform`, `countsAsMember`) sit
  beside its cells, and every rule that once compared role names reads the matrix
  (`seesAllRows`, `holdsIn`, `rolesThatCan`); what stays a name is listed with its reason in
  `tests/kit-only/role-name-comparisons.test.ts`. Deleting a tenant, the slug, and assigning,
  removing or inviting `owner` need an explicit `role === 'owner'` check (the owner backstops,
  tested under a matrix granting them away). **The matrix is app data**: `kitRoles` (`packages/kit-core/src/permissions/roles.ts`,
  + the directory's `CLAUDE.md`) holds one cell per role × core subject, and the app passes the
  matrix it wants as `kit.roles` in `src/kit.ts` — the default, or `withCells(kitRoles, role,
  cells)` with cells replaced (a role is narrowed by replacing a cell, never by a `cannot`). The
  composition builds it into kit-core's unit, where `checkMatrix` refuses, at start, a matrix that
  drops a built-in role or holds one the app did not declare, takes `owner`'s `manage` on `Tenant`/`TenantMember`/`Invitation`, reaches
  a platform subject, or changes `support` beyond removing a cell; `buildAbility` compiles it for
  every surface (session, API key, MCP, a run's requester, `memberCan`), and the global admin's
  `manage all` never comes from it. A unit's `grants` naming a subject the unit does not declare
  is logged (`[roles] …`, once per app built), not yet refused.
  Inside one unit a domain grant may raise a member to admin ("Domain grants" below); the tenant
  role, and every core check, is unchanged by it.
- **An app adds roles.** Beside the kit's four, an app declares its own tenant roles once,
  `APP_ROLES = defineRoles({ reviewer: { label: 'Reviewer', rank: 150, like: 'member' } })` in
  `packages/shared/src/units.ts` (key, label, rank, the built-in role it starts as, and optional
  `tone`, `invite`, `idp`, `countsAsMember`, `seesAllRows`, `unitGrantsAs`, `confinedTo`). `contracts.roles`
  carries it to every surface: the matrix (`withAppRoles(kitRoles, contracts.roles)` in
  `src/kit.ts`, then `withCells` like any role), invitations, role changes, access-request
  approvals, `OIDC_ROLE_MAP` (refused at config load when it names a role the app has not
  declared, or `owner`), the single-tenant join role, API keys, MCP, a run's requester and its
  subject nudges, the session, the roster, badges, labels, pickers, Home's counts and the activity
  words. A request is validated against the app's roles; a response reads a held role leniently.
  `rank` is order, never authority: an accepted invitation never lowers a membership by rank, and
  `checkMatrix` refuses an added role governing the organisation (`Tenant` beyond `read`), marked
  as the platform's, or a rank at or above owner's; the owner backstops stay code. A unit's grants
  reach an added role through its `unitGrantsAs` (its base by default) unless the unit names the
  role itself. No migration: roles are stored as text. **A confined role** (an outside party's,
  `confinedTo: ['/api/<prefix>', …]`) is shut by default: its session resolves only under those
  prefixes and the session plumbing (`CONFINED_ROLE_SESSION_PATHS`: `/auth/session`,
  `/auth/select-tenant`, `/auth/logout`, `/api/invite`); every other door — each authed mount, a
  kit route, a route added later, the CLI handoff, the OAuth consent, `/ws` for an organisation
  where the person holds it — answers 403 `role_confined`, and an API key or an MCP token held in
  it never resolves (`refuseConfinedRole`, `http/middleware/auth.ts`). A global admin is never
  confined, and no group's domain grant raises it. No unit's code acts for it either, even inside
  its prefixes: `startAgentRun` (and the kit's run starts), a run's requester (`runRequester`), a
  tool loop's (`authRequester`) and `memberCan` refuse it with the same 403. `buildRoleContracts` refuses an empty list, a
  prefix not below `/api/` (whole segments, no trailing `/`), and a confined role `like: 'admin'`,
  granted as `admin` or `owner`, or ranked at admin or above; `checkMatrix` refuses it any cell
  beyond a member's; a prefix not under an app unit's `/api/<id>` or outside mount, nor under one
  of the kit's per-person routes (`CONFINABLE_KIT_PREFIXES`: `/api/notifications`, `/api/me`), is
  refused on the first request. Its cells are still the matrix's: confinement shuts doors, it grants
  nothing. **A cohort ahead of rollout**: the third
  argument of `buildKitContracts` may name roles in `aheadOfRollout` (built-in or added, never
  `support`), whose members see every feature flag the deployment ships ahead of its rollout
  (§15); it grants no permission and opens no domain. **A stored role the app no longer
  declares** grants nothing (an empty ability, never another role's rules), is logged once per
  isolate and recorded as a `member.role_unknown` activity row, and stays in the roster for an
  owner to give a role that exists. **Which role tests an app runs**: the roles conformance
  suite (`@testkit/conformance/roles`, run over the app's matrix by the roles kit check,
  `packages/kit-testkit/checks/api/roles-conformance.test.ts`) checks what holds under ANY matrix and derives every
  expectation from the matrix it is handed; the kit's default cells are pinned in
  `tests/kit-only/default-matrix.test.ts`, and **every kit package's test runs under the kit's
  default cells**: over the test kit's fixture app, whose matrix is the kit's, and a plugin
  package's by rule (`packages/kit-testkit/src/setup/kit-roles.ts`, named in every web project's
  setup files; the matrix is `kitRoles` from kit-core, never the app's), so an app that changes a
  cell or adds a role edits no kit test. A plugin package test about the app's own matrix opts
  out by name (`withAppRoleMatrix()`). The app's own tests run under the app's matrix: one that
  acts as "someone who may" asks the matrix for the role (`roleThatCan`, `roleThatCannot`,
  `roleWhere` in `@testkit/integration`) and skips a case no role of the app fits;
  `withKitDefaultRoles()` in an app test is the exception, with its reason beside it (the
  examples, the route conformance file, three screen tables of the built-in roles). The app's matrix is committed as a table (`docs/roles-table.md`, `pnpm web roles:table`;
  a config test fails when it is stale). The test kit's builders compile through `buildAbility`
  over the app's units, take any registered `role`, and carry an actor by default (the person on a
  request, the run's requester or the unit's system actor elsewhere). Known gaps: a plugin cannot
  offer a role (only the app declares one); a published plugin that compares the built-in role
  names (a fixed owner/admin/member count, a recipient picked as `owner`, an audience from
  `isAdmin`) ignores an added role there, and the vendored example plugin's SSO route accepts only
  `admin | member`; the built-in roles' labels and tones are fixed (no app setting renames
  `admin`); the CLI prints the raw key; the kit's route conformance suites assume the kit's
  default member and run under the kit's cells (`withKitDefaultRoles()` in the route kit check's
  host), so they prove enforcement, never the app's matrix — an app's own
  routes need their own tests; the unit-hooks conformance suite states
  `onJobDropped` and the seed hooks without driving them; a kit release that adds a core subject
  gives it to a narrowed or added role by the kit's default (the planned fail-closed upgrade rule,
  `reviewedAt`, is not built); "administer without reading" is not checked on the kit's admin
  pages or on plugin pages; per-tenant roles do not exist.
- **Admin area.** `/admin` + `/api/admin/*` behind `globalAdminMiddleware` is the only cross-tenant
  surface, and every service it calls (`packages/kit-core/src/admin/admin-console.ts`) asserts the flag again. A global admin with no membership can still reach it, so there is always someone to
  approve the first request. Entering a tenant creates a real `support` membership; it lasts only
  as long as the role: when `is_global_admin` clears, by demotion, a claim going or a suspension,
  every `support` row of that person goes in the same transaction.
- **Invitations carry authority, so they have the same limits as a role change.** Only an
  owner-level actor (`isOwnerLevel`) may issue or resend an `owner` invitation, on the single and
  bulk routes alike (403 before any row). A member removed from a tenant takes their pending
  invitations with them, in the removal's transaction, on the members route and on every path that
  ends an `idp` or a `support` membership for good; a global admin's stay, because their authority
  is the platform flag (so leaving support revokes nothing). A role change ends the target's
  pending invitations the new role could not issue, in the same transaction (to `admin`: the
  `owner` ones; to `member`: all). And an invitation is accepted only while its issuer could still
  issue it: accept re-checks, inside its transaction, that the issuer exists, is not blocked and is
  a global admin or a member of the tenant whose role could issue the invitation's (`owner` needs
  an owner, `admin` / `member` an owner or an admin) — otherwise the row is marked revoked and
  the answer is 410 `invitation_revoked`. That covers every path that withdraws authority without
  revoking anything itself: an identity provider's block, a lost global-admin flag, an
  issuer-managed role change. The same rule (`issuerMayIssue`, one function) decides admission: a
  login counts as invited, under any `SIGNUP_MODE`, only for an open invitation whose issuer could
  still issue it, so a stale invitation admits no account under `invite_only`. Blocking a person
  from `/admin` revokes every pending invitation they issued, in every tenant and global admin or
  not, in the block's transaction; unblocking restores none.
  Accepting over an `idp` row leaves the
  row as it is (the invitation is still marked accepted). Mail is bounded by Postgres: a resend
  inside `INVITATION_RESEND_COOLDOWN_SECONDS` (five minutes) answers 429 and keeps the link
  already sent, and `invitation_send_counters` caps the mail per UTC day per person across every
  tenant (`INVITATION_EMAILS_PER_USER_PER_DAY`, 500) and per tenant
  (`INVITATION_EMAILS_PER_TENANT_PER_DAY`, 1000), an upsert per scope with a conditional update so
  simultaneous sends cannot pass it. A bulk invite stops at the limit and reports the rest as
  `failed` / `send_limit`; one that queued nothing is the 429 itself.
- **A suspended tenant is closed to its members and runs no agents.** `POST
  /api/admin/tenants/:id/suspend` sets `tenants.status`; every authenticating path (cookie, API
  key, `/ws`, the identity seam's tenant-taking methods) then answers 403 `tenant_suspended`, and
  the tenant's sockets close. A member is never stuck in one: `POST /auth/select-tenant` refuses a
  suspended organisation (403 `tenant_suspended`, the selection unchanged); a session whose
  selected organisation is suspended later still reads `GET /auth/session` — no organisation, no
  permissions, `suspendedTenant` naming it, so `/select-tenant` says why — and may select another
  active membership; a fresh sign-in picks the oldest ACTIVE membership (`defaultTenantFor`).
  Nobody joins one either: accepting an invitation into it answers 403 `tenant_suspended` before
  anything is written, it neither admits an account under `SIGNUP_MODE=invite_only` nor appears in
  the invitee's pending list. Suspension does not revoke its invitations: like its memberships,
  they work again once it is reactivated.
  Only those two routes read such a session (`resolveCookieAuthAllowingSuspended`); every other
  route keeps the refusal. `enqueueRun` / `enqueueRunBatch` refuse it the same way whoever asks
  (a plugin, an event trigger — `event.deliver` acknowledges the 403 rather than retrying). The
  suspension cancels the runs nothing is executing (`queued`, `awaiting_input`); a run already
  executing stops at its next cancel poll, and one whose Workflow reaches `execute` afterwards
  settles `cancelled` (status event `reason: 'tenant_suspended'`) before any model call.
  Reactivating starts nothing again: the cancelled runs stay cancelled. Its queued jobs do not run
  either: the jobs consumer reads `tenants.status` (one primary-key read) for every job whose
  payload names a tenant, and acks it unrun, with a log line, unless the tenant is `active` — a
  re-embed chain, an index or conversion, fact extraction (its next-day re-enqueue included),
  chat compaction, an email, an event delivery, a plugin's job. Dropped rather than deferred,
  because each restarts from its own state after reactivation: a re-embed from the stale count,
  a document from Retry (a dropped index or conversion leaves a `pending` document `failed`),
  compaction on the next turn. One always runs: `tenant.purge` (the teardown of a tenant that no
  longer exists). A dropped email's outbox row is settled `dropped`, its content cleared. A deleted tenant's
  jobs read as not active too.
- **Deleting a tenant has two halves.** The `tenantRef()` FK cascade removes everything in
  Postgres; the **`tenant.purge`** job (§5) removes the R2 prefix and runs each plugin's
  `onTenantDeleted`. The queue binding is checked *before* the `DELETE`.
- **A unit is asked before the delete** (`onTenantDeleting`, §16). Both delete routes
  (`DELETE /api/tenant`, `DELETE /api/admin/tenants/:id`) await every unit's hook, plugins and app
  domains alike, with the organisation's rows still there (`runTenantDeletingHooks`,
  `packages/kit-core/src/units/unit-hooks.ts`, called by `deleteTenant` after the queue check). Two
  outcomes stop the delete, and they are different. A hook that **returns a refusal**
  (`{ refuse: reason }`) is a domain rule: 409 `tenant_deletion_refused` with the unit's reason,
  from both routes, and no override reaches it. A hook that **throws or outlives 10 s** is a fault:
  409 `tenant_deletion_hook_failed` naming the unit (never its error text). A global admin may
  send `force: true` on the admin route (the dialog offers "Delete anyway") to skip the units that
  failed; the owner's route has no force. In every stopped case nothing is deleted and nothing is
  queued. Known gaps: a hook that timed out is abandoned, not cancelled, so it may still be
  running; nothing locks the organisation's rows between the hooks and the delete; a forced delete
  is recorded only in the Worker's log (the admin, the skipped units), because `audit_events` goes
  with the organisation; and `deleteTenantConfirmed`, `deleteCurrentTenant` and
  `deleteTenantAsAdmin` take `units` as optional, so a caller that omits it asks no unit (the
  kit's routes pass `unitsOf(c)`).
- **Groups and visibility (D29).** Tenants declare group types → groups → members;
  `AuthContext.groups` is resolved with the membership (a Bearer key uses its **creator's** groups, looked up on
  every request). A restrictable resource has an explicit `visibility` column (`tenant | groups`)
  plus a junction table. **The column decides and the rows only grant**, so an empty grant list
  means "owner and admins only". It never falls back to "public". The predicate is SQL in
  `packages/kit-core/src/permissions/internal/access.ts` (`accessScopeOf` → `visibleDocuments` / plugin predicates), **ANDed with the
  tenant predicate, never substituted for it**. Admin-level roles bypass it. On kit resources groups grant READ only; a plugin may define its own
  grants over its own resources (`edit`, `publish`) and enforces them itself.
  Deleting a group that still grants something is 409 `group_in_use` (`?force=1` narrows).
  `access.changed` nudges the affected users.
- **Domain grants: per-group roles inside one unit.** `domain_grants(tenant_id, domain, group_id,
  role)` says "group X holds role R in unit D" (an app domain or a plugin, §20; `role` is
  `member | admin`). The session query reads the grants the person's groups hold, beside the
  groups, and `resolveDomainRoles` folds them into `AuthContext.domainRoles`: the units where the
  best grant beats the tenant role (only `member` → `admin`; an owner, admin, support visitor or
  global admin is never changed). An API key (its creator's groups), an MCP token and an agent
  run's requester (`runRequester`) read the same rows per request. **Only the unit's own subjects
  follow it**: `buildAbility` runs each unit's `grants` on the person's role in that unit and the
  core matrix on the tenant role, so the one ability answers `can('manage', 'ExampleLeave')` as HR
  admin and `can('manage', 'Group')` as a member. `seesAllRows(auth)` and `ctx.isAdmin` keep the
  TENANT meaning; `seesAllRows(auth, unitId)`, `ctx.unitRole` and `ctx.isUnitAdmin` carry the
  effective role (`RequestCtx` and `DetachedCtx` for the unit whose mount answers — `api/index.ts`
  stamps it — and `ToolCtx` for the unit whose `tools(ctx)` builder runs). A unit that decides
  unit-level power on `ctx.isAdmin` and wants grants to count switches to `ctx.isUnitAdmin`.
  **A call into another unit's public function** (`public.ts`, a plugin's entry) is not gated by
  the callee's grants — `dependsOn` is a declared data flow, checked at the caller's own door —
  and the callee's subjects answer on the CALLEE's grant, because `ctx.can` holds every unit's
  rules for this person; a public function decides its own powers with `ctx.can`, never
  `ctx.isUnitAdmin` (which names the caller's unit). With no rows, every unit runs on the tenant
  role and nothing changes. `/api/domain-grants` (`manage Group`): `GET` lists every grantable
  unit with its `dependsOn` and every grant; `PUT /:domain/:groupId { role }` and `DELETE` set and
  remove one (404 `unknown_domain` / `domain_grant_not_found`, 400 `unknown_group` for a group of
  another tenant), recorded as `domain_grant.set|removed` and nudging the group's members with
  `access.changed`. A grant goes with its group (FK cascade, fail-closed); one naming an
  uninstalled unit is inert. `rocketflare groups grants` lists them. **Settings → Domains**
  (`?tab=domains`, `manage Group`, `ui/pages/settings/DomainAccess.tsx`) has a left sub-nav, one
  entry per unit (domains, then plugins, marked off / granted / budget lowered) after an Overview,
  and shows the selected one alone (`&unit=<id>`, linkable), domains and plugins alike: its grants by group (add, change role, remove, saved at once), and
  its `dependsOn` in words both ways ("example-sales reads from example-hr. Granting example-sales
  also exposes what it shows of example-hr."), shown, never edited — a plugin a domain names is an
  edge like any other. On the overview, when any unit reads from another, a diagram draws the same
  flows (`DomainFlows.tsx`, laid out by `domain-flows.ts`: readers first, an arrow per edge, domains
  filled and plugins outlined, an off unit dimmed and struck; tracing a chip highlights its flows
  and its sub-nav entry, selecting it opens the unit; the arrows are `aria-hidden`, the sentences
  stay the text). With no grants it says
  everyone keeps their organisation role. The query key `['groups', 'domain-grants']` sits under the groups
  root, so group changes and `access.changed` refresh it.
- **The unit a run or a thread belongs to.** `agent_runs.domain` is the unit that owns the agent
  (`agents.unitOf(key)` on the app's `agentDirectory`: the plugin's or domain's id, else `core`), stamped at enqueue and never
  re-derived, so a run keeps the unit it started in; `conversations.domain` is `core` for the app's
  chat (every thread today). Both are NOT NULL with default `core`, so a fixture that inserts a row
  needs nothing, and both are on the wire (`AgentRun.domain`, `Conversation.domain`, optional so an
  older server still parses). **Who sees a run** (`packages/kit-agents/src/runs/internal/visibility.ts`, the one rule the
  runs list, `GET /runs/:id`, cancel, steering, the inbox, `/stats`, Home and feedback share): its
  requester, or an admin of its unit — `isRunAdmin`: the role held there has `seesAllRows` and an
  unconditional `update AgentRun` in the matrix, so a tenant admin+ sees
  every run and a group granted `admin` of `example-hr` sees `example-hr`'s runs and no other
  unit's; a `member` grant reveals nothing. `approvers: 'admin'` asks are answered by an admin of
  the run's unit the same way. With no grants it is exactly the old rule. A thread stays its
  owner's alone. `GET /api/agents/runs?domain=` (`rocketflare agents runs --domain`) narrows the
  list within what is visible.
- **Domain access and the kill switch.** `domain_settings(tenant_id, domain, access, enabled)`,
  one optional row per organisation and unit (plugins too). `access` is `tenant` (everyone) or
  `groups` (members of a group holding ANY grant in the unit, plus the organisation's admin-level
  roles, who always may); NULL = the unit's declared default (`defineDomain({ access })`, else
  `tenant`). The mode decides and the grant rows only grant, as with document visibility.
  `enabled = false` is the **kill switch**: off for everyone, owners and global admins included,
  because off means the unit's code does not run. The session query reads the rows beside the
  grants (the Bearer, MCP and run-requester paths read them per request), and
  `resolveOpenDomains` (`packages/kit-core/src/permissions/internal/domains.ts`) folds them into **`AuthContext.domains`**: the
  installed unit ids this person may open, `[]` with no tenant; `grantedDomains` beside it lists
  the units they hold any grant in. It is read like `features` — an array, never CASL, so
  `manage all` opens nothing. **The doors**: a unit's API mounts answer 404 `domain_unavailable`
  (`unitDoorMiddleware`, after the unit stamp; one code for "not yours" and "off"); the session
  carries `domains`, and the UI assembly ANDs `{ domain: <id> }` into every guard a unit's UI offers
  (routes, nav, Home links and cards, header items, settings tabs; `createKitUi`), so its pages
  vanish; `GET /api/agents` and `/bindable` list none of its agents and `POST /runs` refuses them;
  the tool list for chat, agent runs and MCP leaves out its tools and knowledge sources
  (`openUnits`: the requester's `domains`, which `ToolRequester` carries only when some unit is
  closed to them; a run whose requester was since removed or blocked opens no unit, as its
  `scope.domains` says). **What the kill switch also stops**, for that organisation only: `enqueueRun`
  refuses (a person, a trigger, a cron, a parent run alike), a queued or parked run settles
  `cancelled` (`domain_unavailable`) at its next step, the unit's queued jobs (by declared job
  type) and event handlers are acknowledged without running, a system run's tools leave it out
  (`AgentToolContext.unitsOff`), and three doors the kit closes without a line of the unit's:
  **its public functions refuse** — every function a domain's `public.ts` or a plugin's server
  entry exports is `definePublic('<id>', fn)` from `@rocketflare/kit-sdk/auth`, one PK read per request (below), throwing
  `DomainUnavailableError` (404 `domain_unavailable`, exported from `@rocketflare/kit-sdk/auth` for a caller
  that can go on without the other unit to catch); the boundary check fails an unwrapped one in
  both. One exemption, a **pure SQL builder**: a function that is not `async` and whose DECLARED
  return type is Drizzle's `SQL` (`(tenantId: string): SQL => sql\`…\``, freeagent's
  `forReviewSql`) runs nothing — it hands the caller a fragment over the unit's tables to put in a
  query the caller runs in its own tenant-scoped transaction — so there is nothing to refuse, and
  `definePublic` (async) would make it unusable inside a query; the caller reads those tables as
  its own read of another unit's tables, which the switch does not stop. An inferred return type
  is not read, so the exemption is always written down. Publish one as
  `definePublicSql('<id>', fn)` (`@rocketflare/kit-sdk/auth`): it stays sync with `fn`'s signature
  and is tagged for its unit, so the app's runtime publish check (`units.test.ts`,
  `publicUnitOf(fn) === id`) reads it as that unit's, and an untagged builder fails it; **its cron tasks skip those organisations** — `perTenantTask(name, fn)` is called once per
  organisation and never where the unit is off, and a task that must span every organisation (a
  cleanup that also clears where the unit is off, one statement over every tenant) is a plain
  `run` marked `allTenants: true` — the one explicit opt-out — which receives `ctx.tenantsOff` and
  must honour it: whatever it does FOR an organisation (enqueue its work, start a run, write its
  rows) it skips for one in that set, and only work that is nobody's behaviour (a retention prune of
  expired rows) may still cover it. One organisation turning a unit off therefore skips its tasks
  for that organisation alone; the others still run. The choice is REQUIRED by the type
  (`ScheduledTask` is `PerTenantScheduledTask | AllTenantsScheduledTask`), so a task with neither
  does not compile; only an untyped or cast task can lack it, and the scheduler still refuses such
  a task (`UnitTaskUndeclaredError`, the task's failure) wherever its unit is off for some
  organisation, since one run cannot be split by organisation. A task may also name a feature
  flag (`ScheduledTask.feature`, `perTenantTask(name, fn, { feature })`): the organisations where
  it resolves off (no user, as `tenantFeatures`) join `tenantsOff`, and a flag the deployment does
  not ship (`environmentGated` and not in `FEATURES_ENABLED`, or no such key) skips the whole task;
  one log line per tick says which (`featureOffTenants`, kit-core `features/internal/features.ts`);
  and **its
  public mounts refuse once a
  tenant is proved** — the host stamps the unit on `/api/hooks/<id>` and on its public site, and
  `publicCtx(c).requireOn(tenantId)`, `memberCan` and every `provisionFor(…)` method that takes a
  `tenantId` answer 404 `domain_unavailable` while the unit is off there. **Sign-in through an
  identity plugin stops once it names the organisation**: `identityFor(c, id).signIn({ tenantId })`
  redirects to `/login?error=domain_unavailable` before it writes a link, an account or a
  membership; an `ssoPolicy` claim that names its `tenantId` is dropped while the plugin is off
  there, so the kit's own methods (magic link, Google, Microsoft, OIDC, dev login) sign that
  organisation's people in again — the admin who turns the plugin back on included; and under
  `TENANCY_MODE=single` `/auth/methods` leaves out the plugin's login method while it is off for
  the one tenant. **A switch tells the unit**: when `enabled` moves, `PATCH
  /api/domain-grants/:domain` runs `runUnitToggledHooks` in `waitUntil` after the commit — for a
  unit that declares `publicSites.cache` it writes a new value to the unit's switch
  (`platform.publicSiteSwitches`, `PublicSiteSwitches`: on Cloudflare the key
  `public-site-switch:<id>` in `RATE_LIMIT_KV`, `packages/kit-platform-cloudflare/src/public-site-switches.ts`;
  `null` without the binding, and then nothing is written), which the kit's public-site cache key carries, so no page stored before the
  switch is served after it (per unit, not per organisation: every site of that unit renders once
  more; KV propagation and the site's `generationMaxAgeSeconds` bound the delay, about a minute),
  then the unit's optional `hooks.onUnitToggled(db, tenantId, enabled, env)`, best-effort, for the
  caches the kit does not own. What the host cannot gate is what has no organisation yet: a public
  mount's door (the handler proves the tenant from a state, a signature or a token only it can
  read), a public site's cache hit between a switch and its propagation (served by hostname without
  a database read; a miss reaches the router, which resolves the site's tenant and calls
  `requireOn`), a plugin's login method under `multi` and its start route (the login page does not
  know whose sign-in it is), a `signIn` that names no `tenantId` and an `ssoPolicy` claim that
  names none (they prove a person, not an organisation, and refusing would lock that person out of
  every organisation they belong to — the session they make still meets every door),
  `onTenantCreated` (a new organisation has no settings, so every unit is on) and
  `onTenantDeleted` (cleanup must run). A handler that only
  verifies and enqueues is stopped downstream anyway: the job is dropped, the run refused. Turning
  an identity plugin off for an organisation also stops its SCIM provisioning there, leavers
  included. A call through a
  public function of a unit that is ON is still not gated by its grants or mode: a sales user who
  may not open `example-hr` still has `example-sales` read leave through `whoIsOnLeave`, on their
  role IN HR. **Runs and threads** carry `visibility` (`tenant | groups`, NOT NULL default
  `tenant`), stamped at creation from the unit's mode (`unitPlacement`) and never re-derived: a
  `groups` run is its requester's only while they hold a grant in the unit (admins of the unit and
  the tenant as before), so opening a unit later never widens old runs; a thread is `core` and
  `tenant`. An ask's notifications go to the run's admins: the tenant's owners and admins and the
  members of groups granted `admin` of the run's unit. `PATCH /api/domain-grants/:domain
  { access?, enabled? }` (`manage Group`, `domain_settings.changed`, a tenant-wide
  `access.changed` nudge) changes them; `GET` adds `settings` (one per unit: `access`,
  `defaultAccess`, `enabled`). Settings → Domains shows both controls in each unit's view, and
  turning off a unit other units read from asks first and names them. With no rows every unit is
  open and on, and nothing changes.
- **The switch is read once per invocation.** `isUnitOff` (every `definePublic` call,
  `requireUnitOn`, `requireOn`, the identity seam), `unitsOff`, `unitPlacement` and
  `listDomainSettings` read the organisation's `domain_settings` rows once per invocation through
  the invocation cache (below), so a list read that crosses many units' public functions pays one
  statement in all. A write to the settings forgets them (`setDomainSettings` on its client,
  `updateDomainSettingsAs` on the request's after its transaction, committed or not), so the
  request that turns a unit off sees it off; another invocation's change is seen from the next
  invocation on. `tenantsWithUnitOff` reads every time: it is cron work across organisations.
- **The invocation cache.** What every invocation reads about its organisation is read once per
  invocation: the tenant's status and name (kit-core `org/internal/tenant-status.ts`), its unit
  settings (above), its feature-flag rows and overrides (`listFeatureFlagRows`) and the AI
  resolution's rows (kit-ai `models/internal/resolve.ts`: the default config per scope, a prompt
  key's assignment, a pinned config; `planChat` reads the assignment and the default together).
  The cache is a `WeakMap` entry on the invocation's own database client (kit-core
  `db/internal/request-memo.ts`), begun by the platform's opener (`cloudflareDatabase`) on every
  client it opens: a request, a queue message, a cron tick, an inbound email and each Workflow step
  get their own, and it dies with the client; nothing is shared across invocations or isolates. A
  client the opener did not open (a script's, a test's shared handle, a plain `db.transaction`'s
  `tx`) reads every time; `withTenantScope`'s transaction shares its invocation's cache and clears
  it on a rollback. Keys start with the tenant id (`<tenantId>:kit:<fact>`), parallel callers
  share one in-flight read, and a rejected read is not kept. Every write to a cached fact forgets
  it on the handle it was given: the suspension, the deletion, a rename and an IdP rename
  (`forgetTenantStatus`), a flag override (the organisation's rows) and a platform flag save
  (everything the invocation holds), an `ai_configs` save or delete and an `agent_models`
  assignment or revert (`forgetAiResolution`). The signed-in request's one session query primes
  the status, the flag rows and the settings it already read, and an API key's lookup primes the
  status, so a request's routes and doors read none of them again. Memberships and roles, sessions,
  budgets and spend and cancel requests are never cached. A unit remembers its own facts the same
  way (`rememberForRequest` / `forgetForRequest`, `@rocketflare/kit-sdk/db`), keyed
  `<tenantId>:<unitId>:…`. The unit autonomy limits chat and MCP apply are cached too
  (`unitAutonomyLimits`; the limit writes forget them). Reads that do not depend on each other
  start together and are judged in their gates' order (kit-core `db/internal/in-order.ts`): a chat
  turn's caps, resolve, prompt and history, an agent step's prelude (three round trips before the
  agent runs), an `/mcp` member's reads, `ctx.ai.structured`'s gates and a knowledge search's
  configs and lexical leg; a test counts them with the test kit's `roundTrips`, never a clock.
- **A unit's knowledge collection.** `documents.domain` (NOT NULL, default `core`) names the
  collection a document is in: `core` for the organisation's knowledge base (every upload), or a
  unit's id when the unit's own code ingested it with `ingestDocument(ctx, { domain: '<id>' })`
  (`@rocketflare/kit-sdk/knowledge`; the id must be the namespace of `source` and an installed unit, else 400
  `invalid_domain`). A non-core document is read only by someone who may OPEN the unit —
  `AccessScope.domains`, which `accessScopeOf(auth)` fills from `auth.domains` and an agent run's
  `runRequester` from the requester's current grants (a system run: every unit not turned off) —
  ANDed into `visibleDocuments` beside `visibility` and its group grants, and applied to admins
  too, so with the unit off nobody reads it. It is the one predicate, so the documents list, the
  viewer, search, facts, Home and the knowledge tools on chat, agents and MCP all follow it; a
  scope with no `domains` reads `core` only (fail-closed) unless it is a maintenance scope
  (`fullAccessScope`). Per-document `visibility` still narrows inside the collection. `example-hr`'s
  policies (`POST /api/example-hr/policies`, HR admins) are the example: with HR open to the
  organisation every member reads them; restricted to its groups, only those groups and the
  organisation's admins do.
- **Prompts follow their unit.** A prompt belongs to the unit that registers it (`core` for the
  kit's); its override row (`prompt_overrides`) carries `domain`, stamped at write, and
  `visibility` (`tenant | groups`), which the admin sets in Settings → Prompts (`PUT { text,
  visibility? }`; a first save without one takes the unit's access mode, a core prompt refuses
  `groups` with 400 `invalid_visibility`). Who reads one (`packages/kit-ai/src/prompts/prompt-visibility.ts`, shared by
  `GET /api/ai/prompts` and `GET /:key`): an admin of its unit always; anyone else only while they
  may open the unit, and for `groups` only while one of their groups holds a grant in it. A hidden
  prompt is left out of the list and is the same 404 `prompt_not_found` as an unknown key. Writing
  stays `manage Prompt`. With no grants and no settings every member reads every prompt, as before.
- **The app's own prompt text** is an app-owned file, `apps/web/src/app-prompts.ts` (`AppPrompts`,
  `@rocketflare/kit-contracts/ai/prompts`), handed to kit-ai's base unit in `src/kit.ts`
  (`createKitAiUnit(appPrompts)`), as the role matrix is handed to kit-core's. `defaults` gives a
  KIT prompt (`chat`, …) the app's default text: the prompt stays `core`, Settings → Prompts shows
  it as the default and "revert" returns to it. `appendix` appends text whenever a prompt runs, by
  key or `'*'` for every prompt not named, after a tenant's override too; the prompt list shows it
  read-only as `appendedText`. `resolvePrompt`'s order: the tenant's override, else the app's
  default, else the kit's; then the appendix; `{{vars}}` over the whole. A unit's own prompt is
  its unit's to write (`prompts`), never an app default. The scaffold's file is empty.
- **Tenants managed by the OIDC issuer (IdP-managed tenancy, `OIDC_MANAGED_TENANCY`, §2).**
  `tenants.external_org_id` (unique, NULL for every tenant the app made) ties a tenant to an org at
  the issuer, and `tenant_users.source` (`manual | idp`) says who manages a membership. The
  sign-in reconcile creates a tenant per org in the claims, keeps its name in step, and adds or
  removes the person's `idp` rows; identity events change them between sign-ins.
  **A tenant made in the app is linked by slug — decided:** on an org's first sign-in, an
  unlinked tenant whose slug is the claim's `slug` becomes that org's tenant, so a tenant made by
  hand (or before managed tenancy) is not duplicated. The issuer's slug is trusted to name it; a
  tenant already linked to another org is never taken. When the slugs differ, a global admin links
  it (Admin → the organisation → Identity provider org; `PUT /api/admin/tenants/:id/external-org`,
  409 `external_org_taken` when another tenant holds the org), and can delete a duplicate the
  org's first sign-in made (`DELETE /api/admin/tenants/:id`, the owner's delete with its slug
  confirmation), which frees the org for the link. Under managed tenancy the issuer decides which
  organisations exist, so `POST /api/tenants` and a slug change on `PATCH /api/tenant` answer 409
  `idp_managed`, whoever asks, and the session's `canCreateTenant` is false so the UI offers no
  "Create organisation"; the slug-link path above is only reachable from a tenant that
  already had the slug, made by hand or before managed tenancy.
  `idp_synced_at` on both tables records when the issuer last spoke about the row, so a stale event
  is skipped. **A tenant created this way has no owner — decided:** managed tenancy never writes
  `owner` (or `support`), so the last-owner guard only ever counts owners a person chose, and
  losing an org at the issuer can never delete a tenant's last owner. Ownerless is a state the kit
  already allows: owner-only actions stay open to global admins (`isOwnerLevel`), and an owner can
  be made later from a MANUAL membership. An `idp` row is read-only in the app — role change and
  removal answer 409 `idp_managed` (People shows a "Managed" badge instead of controls); manual
  rows in the same tenant work as ever.
- **The group, grant, key, inbox and activity routes are thin; the rules are services.**
  `routes/groups.ts`, `domain-grants.ts`, `keys.ts`, `notifications.ts` and `activity.ts`
  validate, call one service with the caller's `auth` and the effects it needs (`defer`,
  `realtime`, and for a grant the `audit` writer and the bindings), and answer; none calls
  `guardPermission`. Each service asserts its own action first (`assertCan`) and then a raw path
  id's shape (`requireUuid`), so 403 still comes before 404: `packages/kit-core/src/org/group-admin.ts`
  (`manage Group`, `read Group` for `GET /mine`; the 409 `group_in_use` refusal and its counts,
  `?force=1` passed in as `{ force }`; the `entity.changed` and `access.changed` nudges; also the
  People page's `PUT /api/members/:userId/groups`, `setMemberGroupsAs`),
  `packages/kit-core/src/org/domain-grant-admin.ts` (`manage Group` on the TENANT role, so a group granted `admin`
  of a unit cannot grant; each change and its audit row in one transaction; the toggled hooks when
  a switch moved), `packages/kit-core/src/identity/api-keys/api-key-admin.ts` (`manage ApiKey`; `toApiKeyDto` — the prefix, never the
  key or its hash, after creation), `packages/kit-core/src/notifications/notifications.ts` (the inbox, `read` / `update
  Notification` and the `(tenant, user)` predicate) and `packages/kit-core/src/activity/activity.ts` (`listActivity`,
  admin-level on the tenant role). Lists return `{ items, total }`. They are pinned without HTTP by
  `packages/kit-core/tests/api/group-admin-rules.test.ts`, `domain-grant-admin-rules.test.ts` and
  `keys-inbox-activity-rules.test.ts`.
- **The member, invitation, tenant, profile, access-request and admin routes are thin too.**
  `routes/members.ts`, `invitations.ts`, `tenant.ts`, `tenants.ts`, `me.ts`, `access-requests.ts`
  and `admin.ts` hold no permission check, query or transaction. `packages/kit-core/src/org/members.ts`
  (`listMembers`, `changeMemberRole`, `removeMember`) asserts `read` / `manage TenantMember`, then
  the raw `:userId`; `packages/kit-core/src/org/invitation-admin.ts` asserts `read` / `manage Invitation` and records
  the four activity rows through `defer`; `packages/kit-core/src/org/tenant-admin.ts` owns the admin-level rename and
  settings checks, the owner-only slug change and delete, the 409 `idp_managed` slug, the slug
  confirmation, the `tenant:delete:<id>` and `tenant:create:<userId>` locks, an API key's
  one-organisation list and the selection after a create; `packages/kit-core/src/identity/profile.ts` is `/api/me`
  (every query names the caller). What is about the whole account (create an organisation, my
  pending invitations, an access request) asserts a signed-in session in the service as well as in
  `withAccountAuth` (`assertAccountSession`, 403 `insufficient_scope`). **`packages/kit-core/src/admin/admin-console.ts`
  asserts the global-admin flag in every entry point** (`assertGlobalAdmin`, the middleware's
  403), so an app that remounts the admin router without `globalAdminMiddleware` exposes nothing;
  it also owns `requireMultiTenant` (`@rocketflare/kit-core/org/tenancy`), the feature-key registry
  check, the self-block refusal, the single-mode rollout refusal and the `features.changed`
  nudges. Pinned without HTTP by `packages/kit-core/tests/api/org-admin-rules.test.ts` and
  `admin-console-rules.test.ts`.
- **Isolation = predicates + inert RLS (D1)** — §4, `docs/RLS.md`.

**Known gaps:** the invocation cache lives as long as its invocation, so a long one keeps what it
read: a Workflow step (up to its 10-minute timeout), a chat stream or a cron tick sees another
invocation's suspension, unit switch, flag or AI change only at its next step, turn or tick (a
run's cancel poll reads the tenant's status live, so a suspended organisation's run still stops
between turns). A unit's own `rememberForRequest` key is not checked: one starting
`<tenantId>:kit:` could collide with the kit's. A domain grant or settings change takes its audit writer as an
argument (the audit record belongs to the agents layer, above the org services), so a rewritten
`routes/domain-grants.ts` could hand in a writer that records nothing — the `manage Group` check
and the transaction stay in the service; the same holds for the effects the org services take as
arguments — `defer` (activity rows), `realtime` (nudges), `jobs` (invitation email, `tenant.purge`,
which fails closed without it), `kv` (the operation locks: without one the work simply runs, as in
local dev) and, for support enter/leave, `refreshAuth` (the session re-read): a rewritten route
can starve them, never widen a check; the activity feed, the audit export and Home's admin parts
read `read ActivityEvent` / `manage AiConfig` of the core matrix (`holdsIn`), invitation
authority reads `manage Invitation`, a run's admin `update AgentRun` and `seesAllRows`, so a cell
an app replaces in `kit.roles` governs them too; what stays service code is the owner backstops
and the platform's `support` row (an app adds a role through `APP_ROLES`, not the matrix alone); the matrix conditions cells on
three subjects only (`docs/ROLES.md`) and writes no cell on a unit's subject; a unit granting outside its own subjects
is only logged; no IdP group sync (SCIM/SAML claims); no group hierarchy; per-group roles exist only
inside a unit (domain grants) — core subjects (Documents, members, settings) and row visibility
(`scope.bypass`) stay on the tenant role, and per-row or per-person app roles are the app's own
(a unit's knowledge COLLECTION follows its access mode, not a per-document grant);
a public mount is gated by the kill switch only once its handler proves a tenant (`requireOn`,
`memberCan`, identity provisioning), and login methods, `ssoPolicy` and tenant hooks not at all
(pre-tenant or tenant-less), nor by the access mode; a public site's cached pages keep being served
after its unit is turned off, until its generation changes; a stored access mode is not written when a
tenant first sees a unit — **by design**: an organisation that never chose follows the unit's
declared default, so changing `defineDomain({ access })` in code changes it for every such
organisation at the next deploy (write the mode in Settings → Domains first to pin it); a unit's collection is
filled only by its own code (`ingestDocument({ domain })`) — the Documents page uploads into
`core` and cannot move a document between collections; a prompt's visibility lives on its
override, so a prompt at its default is `tenant`; non-Knowledge files have no visibility;
agent-written documents
are always `tenant`; no audit log beyond `activity_events`; no personal API keys (tenant keys only);
no supported pattern for organisations that must share some facts (partners, franchises, shared
venues), so an app builds its own copy-and-consent exchange; no identity for people outside every
organisation (guests, customers of a member business) other than a link or a tenant API key.
`TENANT_CREATION` is per deployment: there is no per-person or per-role right to create an
organisation (a global admin or the app's own code); `createTenantRoute`'s contract declares
neither `tenant_creation_admin_only` nor `pending_approval`, so the route conformance suite does not
provoke them (`packages/kit-core/tests/api/security/tenant-creation.test.ts` does).
`AGENT_TENANT_DAILY_COST_USD` is per organisation, not per person — the creation limit above is
what bounds one account. A deleted organisation's `ai_usage` rows go with it (the FK cascade), so
the operator's record of what it spent is lost with the organisation.

## 2. Auth

- **Where it lives: the routes are scaffold, the checks are not.** `api/routes/auth/*` only read
  the request and apply an answer; every security decision is in the identity layer, `packages/kit-core/src/identity/`
  (the future `kit-identity`), so an app that rewrites a login route keeps it by calling the same
  functions: `oauth-sign-in.ts` (the flow cookie, the state check, account linking, IdP-managed
  tenancy), `magic-link-sign-in.ts` (the request policy, the Origin check, single use),
  `cli-login.ts` (the loopback rule, the key), `dev-login.ts` (the development gate),
  `session-actions.ts` (methods offered, select-tenant's membership and suspension check,
  sign-out),
  `login.ts` (`establishSession`, the session cookie) and `login-redirects.ts`
  (`safeRedirectPath`, `/login?error=`). Two patterns hold throughout: cookies go through a
  `CookieJar` (`cookieJar(c)` in a route) and the jar's caller never chooses a name or an
  attribute; a flow answers where the browser goes as data (`AuthRedirect`), applied with
  `c.redirect`. The flows never import the unit list: a route hands them an `SsoCheck` bound by
  `units/sso.ts`, and a session lookup as a lazy `currentAuth`, so the order of checks holds.
- **Sessions are rows**: `user_sessions`, 30-day sliding TTL (`SESSION_TTL_MS`), never past the
  row's own `max_expires_at` when it has one (any sign-in under IdP-managed tenancy: sign-in +
  `OIDC_SESSION_MAX_AGE_DAYS`, at most 30 days, the cookie ending with it), cookie `__Host-session` (`HttpOnly`,
  `SameSite=Lax`, `Secure`, `Path=/`, no `Domain`) — except in development on an `http:` `APP_URL`,
  where it is `dev-session-<port>` and not `Secure` (`DEV_COOKIE_SCOPE`, missing = `port`; `host`
  keeps the deployed name), so two local apps on one host keep separate sessions and Safari keeps one
  at all; every reader (the auth middleware, CSRF, logout, `/ws`) goes through `cookieJar(c)`. `POST /auth/logout` deletes the row the cookie's
  token names (`deleteSessionByToken`) and closes its sockets whatever state the person is in —
  a blocked person's or a suspended organisation's session goes too, so lifting the block cannot
  revive a token that was signed out. `authMiddleware` resolves session → user →
  membership → groups → features in one query. The second strategy is a Bearer tenant API key
  (hashed, expiry, soft revoke), with scopes `authMiddleware` enforces on every request: `read`
  allows GET/HEAD/OPTIONS, `write` or `*` allows everything; anything else is 403
  `insufficient_scope`. The CASL check on the creator's role still applies on top. A plugin reads
  which key it was as `RequestCtx.apiKeyId` (the id, never the secret; `null` for a cookie). A key acts only
  within its organisation, plus its creator's own profile (`GET`/`PATCH /api/me`): `GET
  /api/tenants` lists that one organisation, and the routes about the person's whole account —
  `POST /api/tenants`, `GET /api/invitations/pending`, `POST /api/access-requests` — answer 403
  `insufficient_scope` to a key (`withAccountAuth`, and `assertAccountSession` in the service), as
  does `POST /api/keys` (`createApiKeyAs`): a key never creates another key.
- **Magic link** is the zero-credential path: a 256-bit, 15-minute, single-use, SHA-256-hashed
  token. With no email sender configured (§6) the URL is logged, except when `APP_ENV=production`, where it is
  never written to the logs. Past five sign-in mails to one mailbox in 15 minutes the route still
  answers 202 but mints nothing and sends nothing (KV, keyed by a hash of the canonical mailbox —
  lower-cased, a `+tag` dropped, and for `gmail.com` / `googlemail.com` the local part's dots
  dropped, so `a+1@x` and `a+2@x` share one window; the mail still goes to the address as typed). Opening the
  link consumes nothing: `GET /verify` redirects to `/magic-link/confirm`, and only its "Sign in"
  button (`POST /verify`, same-origin only) spends the token, so mail security scanners that fetch
  every link on delivery (Defender Safe Links, Mimecast) cannot. Dev-login exists and 404s in production.
- **OAuth is a registry** (D11): one generic `/auth/:provider` router over `ProviderDefinition`s
  (Google, Microsoft), each an `openid-client` code + PKCE flow (`providers/openid.ts`). Microsoft
  authenticates the code exchange with HTTP Basic, Google with the client id and secret in the
  body, because its token endpoint does not percent-decode Basic credentials. Microsoft discovers
  the `common` authority, so an `id_token` naming the person's own
  tenant is accepted and one naming another is refused; for Google and Microsoft an `id_token`'s
  claims are checked but not its signature (identity comes from userinfo / Graph). A token
  response must be `application/json`; an error body of any other type is `oauth_failed`.
  Redirect URIs come from `APP_URL`, accounts link by verified email (Microsoft: the user
  principal name, not `mail`, trusted only when its domain is among the signing-in directory's
  verified domains from Graph `/organization` — a personal account, an unlisted domain or a failed
  lookup is unverified), and an unverified address (`email_verified: false`) is refused with
  `email_unverified` only where it would match or admit an account: an identity already linked
  signs in, and link mode from a signed-in session links it. Tokens are AES-GCM
  encrypted under `OAUTH_ENCRYPTION_KEY`. The return path is `?returnUrl=`
  (`?redirectTo=` still accepted); the flow cookie carries state, PKCE verifier and a nonce.
- **Any OIDC issuer** (`providers/oidc.ts`): set `OIDC_ISSUER` + `OIDC_CLIENT_ID` (+ optional
  `OIDC_CLIENT_SECRET`) and an `oidc` provider appears, labelled `OIDC_LABEL`. Endpoints come from
  discovery (cached per isolate, refused unless its `issuer` matches exactly); code + PKCE S256 +
  `nonce`; the `id_token` is verified with jose against the issuer's JWKS (`iss`, `aud`, `exp`,
  `nonce`; an unknown `kid` refetches the set — rotation). The identity key is `${iss}|${sub}` in
  `oauth_providers.provider_user_id`, so no migration; a changed issuer falls back to
  verified-email linking. The issuer must assert `email_verified: true`: a missing flag is
  unverified (refused as `email_unverified` — no email linking, no admission) unless
  `OIDC_TRUST_EMAIL=true` opts in an issuer that controls the claim (single-tenant Entra); an
  explicit `false` is always refused. `AUTH_OIDC_ONLY=true` leaves the login page one "Continue with <label>" button (never an
  automatic redirect: a live issuer session must not become a silent login) and refuses
  `/auth/google|microsoft`. It also turns the magic-link routes off on the server: `POST /auth/magic-link/request`
  mints nothing (same 202), `POST /verify` answers `/login?error=oidc_only`, and `/auth/methods` says
  `magicLink: false`. Invitation emails carry an accept URL, not a magic link, so nothing else changes. With an `end_session_endpoint`, `POST /auth/logout` answers
  `200 { endSessionUrl }` (RP-initiated logout back to `/login?signedOut=1`, sent as both
  `post_logout_redirect_uri` and `logout_uri` — Amazon Cognito returns only on the latter); otherwise
  204. A token exchange the issuer refuses with HTTP 400 `UserLambdaValidationException` (a Cognito
  Pre Token Lambda denying the person) lands on `/login?error=no_access` — "You don't have access to
  this app" — not the generic error. Setup: `SETUP.md` → "Sign in with any OIDC issuer".
- **IdP-managed tenancy (`OIDC_MANAGED_TENANCY=true`)**: the issuer, not the app, says which of
  its orgs the person may use the app in. Its id_token carries them under `OIDC_ORGS_CLAIM`
  (default `orgs`): `[{ id, name, slug?, role }]`. The callback reads them from the payload
  `oidc.ts` already verified (zod, `@rocketflare/kit-contracts/identity/internal/idp`; missing or malformed → ignored and
  logged, the sign-in is plain OIDC) and runs `reconcileIdpClaims` (`packages/kit-core/src/identity/idp/internal/idp-tenancy.ts`) on
  **every** sign-in, before `establishSession` — linked users never reach `admitUser`, so it cannot
  live there. Roles map through `OIDC_ROLE_MAP` (`issuerRole:appRole` pairs, the app role `admin`,
  `member` or a role the app declares with `idp`; never `owner` or `support`; an unmapped role
  skips the org); an existing manual admin/member row is adopted as `idp`, an `owner` or `support`
  row is left alone. An org gone from the claims deletes its `idp` row (with the member's tenant
  settings) and unpins sessions pinned to it. Admission comes from the claims, not `SIGNUP_MODE`:
  a person with an org, `OIDC_ADMIT_CLAIM` true or `OIDC_GLOBAL_ADMIN_CLAIM` true is created if
  new and never given an access request (any pending one is closed once they hold a tenant). The
  global-admin claim sets `is_global_admin` with `global_admin_source = 'idp'`; the claim going
  clears it only when that source is `idp` (the admin console writes `manual`). A person admitted
  with no org gets the normal no-tenant pages. A person who holds an `idp` membership or the
  issuer's global admin signs in through OIDC only: a magic link (its request mints nothing, its
  verify refuses), Google, Microsoft and dev login refuse them with `oidc_only`
  (`refusesNonOidcSignIn`), so every sign-in of theirs reconciles from fresh claims. Every session,
  a magic link's or a dev login's as much as an OIDC one, ends `OIDC_SESSION_MAX_AGE_DAYS` (default
  7, at most 30) after sign-in however active it is, so everyone is reconciled at least that
  often. Writes never overwrite a newer change: a sign-in stamps what it writes with the token's
  `iat`, never over a row an event stamped later, and updates a membership only as it read it (an
  owner promotion in between wins; a row removed in between is inserted again, since the claims grant
  it); a removal deletes a row only if nothing has stamped it since the event. A first sign-in
  whose new tenant's slug clashes picks again, up to five times. Tenancy is §1.
- **Identity events (`POST /api/identity/events`)**: between sign-ins the issuer posts signed
  events (Standard Webhooks: `webhook-id`, `webhook-timestamp`, `webhook-signature`, verified
  against `IDENTITY_WEBHOOK_SECRET` over the raw body, five minutes' tolerance, two signatures
  during a rotation — `auth/standard-webhooks.ts`). `person.suspended`, `membership.removed`,
  `membership.role_changed`, `grant.revoked` (org-wide, or one person) and `org.suspended` remove
  or change `idp` memberships; `person.suspended` also ends the person's sessions and the global-admin
  role the issuer granted (a `manual` grant stays); `org.renamed`
  renames the tenant. Each does what the next sign-in's reconcile would, so nothing outlasts a
  sign-in that says otherwise (a suspended org's members are back when the issuer lets them sign
  in). The person is found by the OIDC link (`<issuer>|<sub>`), else by email: an event carrying a
  `sub` with no link can still reach an account by email, but never one linked to another subject at
  this issuer, while an event with no `sub` has only the email (a person before their first
  sign-in); the org by
  `external_org_id`. Applied before answering, idempotently and in any order: an event older than
  the row's `idp_synced_at` is stale and skipped, and a role change never creates a membership.
  204 for applied, stale, unknown person or org, and unknown type; 400 for a malformed known type;
  401 for a bad signature; 404 when not configured.
- **Plugin sign-in (the identity seam, §16)**: a plugin that proves a person itself — a SAML
  assertion, a per-tenant OIDC connection — finishes with `identityFor(c, id).signIn({ subject,
  email, emailVerified, name, tenantId?, role? })` (`@rocketflare/kit-sdk/identity`), never by writing
  a session. The kit links the identity in `oauth_providers` under provider `plugin:<id>` (the
  plugin namespaces `subject`, e.g. `<connection>|<nameId>`), else finds the person by email, else
  `admitUser`s them — by `SIGNUP_MODE`, or as an IdP admission (`admittedBy: 'idp'`) when
  `tenantId` + `role` are asserted, which also upserts an `idp` membership through the same
  primitive the OIDC reconcile uses. Then `establishSession` pins that tenant and sets the cookie.
  `emailVerified: false`, a blocked person, a stale tenant and a subject linked elsewhere are the
  usual `/login?error=` redirects. `ServerPlugin.loginMethods(cfg)` adds buttons to the login page
  (`GET /auth/methods` → `pluginMethods`, `<plugin id>:<method id>`), each a full-page navigation
  to a `startPath` under the plugin's own `/api/hooks/<id>/`, optionally behind an email field
  (`askEmail` → `?email=`, home-realm discovery). A method may carry `errors`, copy for its own
  `?error=<plugin id>.<name>` codes: its routes redirect a failed navigation to `/login` with one
  (and `?email=`, which refills that method's field), and the page shows the server-sent copy,
  never URL text; a code outside its namespace drops the method. They show under `AUTH_OIDC_ONLY` too: they are
  SSO, and `oidcOnly` turns the kit's non-SSO methods off. A plugin link is not listed on the profile's
  sign-in methods and cannot be unlinked there (`DELETE /auth/providers/:provider` knows only the
  kit's providers).
- **SSO required per email domain (`ServerPlugin.ssoPolicy`, `packages/kit-core/src/identity/sign-in/sso-policy.ts`)**: once an
  organisation turns SSO on, its people may sign in ONLY through it. Core cannot know which
  domains are theirs — the connections and their DNS-verified domains live in a plugin — so it
  ASKS every installed plugin, in parallel, once per sign-in ATTEMPT (never per request: a minted
  session is trusted until it ends): `{ required: true, methodId }` names one of that plugin's own
  `loginMethods`, or `null`. Enforced server-side at: the magic-link request (no token is minted;
  a token-free "use single sign-on" email links to the login page instead — still 202 with the
  same body, so nothing leaks to the requester, and the real person learns where to go rather than
  waiting for a link that never comes), magic-link verify (a link minted before the policy
  existed is spent and refused), the Google / Microsoft / OIDC callback (the asserted email AND a
  linked account's own, checked before anyone is admitted or linked), dev login (403
  `sso_required` + `details.method`, so development shows what production does) and every
  plugin's `identityFor().signIn` — which passes only for a plugin that CLAIMED the address and,
  when its policy names a `connectionId`, only through that connection, so a second tenant's
  connection cannot sidestep the first's. Where the sign-in involves two addresses (asserted and
  account), each must be claimed by the connection signing in. `/auth/cli` and invitation acceptance
  need a session, so they inherit it; an invitee's magic-link request gets the SSO email with the
  invite as `returnUrl`. Refusals land on `/login?error=sso_required&method=<plugin id>:<method id>`
  and the login page offers that method directly (email prefilled from the SSO email's link),
  using the label `/auth/methods` gives — never text from the URL. **Decided:** a policy that
  THROWS (or answers garbage) **fails closed** for that email, logged at `error` — failing open
  would hand the magic-link door to anyone who can make the lookup fail; the claim is attributed to
  the throwing plugin, so its own sign-in still works. **Break-glass:** `BOOTSTRAP_ADMIN_EMAILS`
  are exempt (logged at `warn` when a claim is bypassed) — they live in deployment config only an
  operator can change, so a broken connection can never lock out the console that would fix it;
  `is_global_admin` alone is not exempt (it is a database flag). A `methodId` the plugin does not
  offer keeps the requirement and drops the hint.
- **Hardening (D12)**: random tokens hashed with SHA-256, a required encryption key, CSRF by origin
  allow-list (Bearer is exempt), and a sliding-window rate limit on login routes
  (`platform.rateLimiter`, KV on Cloudflare) that no-ops without `RATE_LIMIT_KV`. Return paths pass one rule, `isSameOriginPath` in
  kit-contracts' `packages/kit-contracts/src/paths.ts`: no control character or backslash anywhere, then same-origin
  (`redirectToSchema`, `safeRedirectPath`, `safeReturnUrl`). The OAuth flow cookie is `__Host-`.
- **CLI handoff (D26)**: `GET /auth/cli?redirect_uri=http://127.0.0.1:<port>/callback` allows only
  loopback targets and creates nothing: a signed-in person goes to `/cli/confirm`, and only its
  button (`POST /auth/cli/confirm`) mints the revocable tenant key `cli:<hostname>` and answers the
  loopback URL to navigate to. The CLI sends a random per-login `state`, the server passes it back,
  and the CLI ignores a callback without it. Details: `.claude/rules/kit/api.md`.

**Known gaps:** a global admin who enters support
in a SUSPENDED organisation (`/api/admin/tenants/:id/support/enter`) points their session at it,
and `globalAdminMiddleware` then refuses `/api/admin/*` with `tenant_suspended` until they switch
to another membership or sign out — support cannot see a suspended tenant's data, by design, but
the entry is not refused up front; a session with no stored selection falls back to the oldest
membership, suspended or not, and then reads as suspended until the person switches; no provider token refresh; the rate limit is approximate — on Cloudflare a KV read, then a
write, not atomic and eventually consistent across locations, so two concurrent requests can both
take a window's last slot, and two callers can both take an operation lock (`tenant:delete:<id>`,
`tenant:create:<userId>`): a guard against a double click, not a mutex; no session management UI
beyond "log out everywhere"; a personal Microsoft account cannot sign up or be matched by address
— it signs in only after being linked from account settings, and a directory's verified domains
are read on each sign-in, never cached; CLI keys differ from other keys only by name; Microsoft
and the generic OIDC issuer send HTTP Basic credentials form-encoded (RFC 6749 §2.3.1: `-`, `_`
and `.` as `%2D`, `%5F`, `%2E`), and whether a given issuer decodes them is untested against a
real endpoint — one that does not answers `invalid_client`, as Google did. The local
cookie naming (`dev-session-<port>`) separates apps by port only — two apps sharing ONE `APP_URL`
still share a cookie — and an app signed into before it still holds `__Host-session`, which is read
as a fallback until logout clears it (clearing it signs out any other local app still using that
name); Safari over plain http was checked against WebKit's bug reports, not in the browser. OIDC: one issuer per
deployment; the `groups` claim is read into the profile but **not stored or mapped** to kit groups
or roles; no `id_token_hint` on logout (id_tokens are not kept, so the issuer may ask to confirm);
no back-channel or front-channel logout; `OIDC_TRUST_EMAIL=true` trusts every email the issuer
sends (no per-domain rule) — set it only for an issuer that controls the `email` claim; the client secret
is sent as `client_secret_basic` only (no `private_key_jwt`). IdP-managed tenancy: without
`IDENTITY_WEBHOOK_SECRET` claims are as fresh as the last OIDC sign-in, so a removal waits for the
next one or the session's end (a person holding issuer-granted rights has no other way in; a
plugin's own sign-in method, `identityFor().signIn`, is not fenced and keeps its own rules); an identity event the issuer gives up on is healed only then too;
events are applied in the request, not queued; a removal is not remembered once applied (the row
goes), so a sign-in whose id_token was issued in the second or two before a removal event, or
before a concurrent sign-in that cleared global admin, can restore what that removed until the next
sign-in or the session's end; one orgs claim, one role map and no per-org role
overrides; the app writes nothing back to the issuer; the slug is taken from the claim once and
never follows a later rename; `person.suspended` revokes no API keys: a key acts as its creator,
so the keys in the tenants they lost stop working, and those in their manual tenants do not.
Plugin sign-in: the kit trusts the plugin's word on `subject`, `email`, `emailVerified` and the
tenant entirely (proving them is the plugin's job); one plugin may not name another's id, but
nothing enforces that the id passed to `identityFor` is the caller's own; in multi mode
`deprovision` is per tenant by design and never blocks — a person a tenant's IdP deactivates keeps
their other tenants, the sessions selected to them and their keys there, and a session with NO
pinned tenant is not ended (it re-resolves to another membership, or to none); in single mode it
blocks (§16), but `removeMembership` alone leaves a signed-in person with no tenant, who can file
an access request; an IdP block is lifted only by `setMembership`, so a plugin that reactivates
without one leaves the person blocked; a link keeps working after the proof behind it is gone
(a domain removed from a connection, an address later added to `BOOTSTRAP_ADMIN_EMAILS`): the
plugin re-checks its domains before `signIn`; and a plugin link is invisible on the profile
page. SSO required: sessions that already exist when a domain turns it on are not ended
(they run to their TTL), API keys are untouched, a throwing policy locks that email's non-SSO
sign-in until it recovers (only the bootstrap admins are exempt), linking a provider to a
signed-in account is not checked, and the host trusts the plugin's word that it owns the domain.

## 3. API shell

- **One Worker, one app** (D5): `src/worker.ts` exports `{ fetch, queue, scheduled }` plus the
  DO/Workflow classes; `api/index.ts` exports `app` so tests call `app.request(req, env, ctx)`.
- **Config (D3/D4)**: `loadConfig(env)` validates `Cloudflare.Env` with zod once per isolate.
  Routes read `c.get('config')`. Each kit package declares a config SLICE (its keys and its checks
  across them): kit-core's in `packages/kit-core/src/config.ts`, kit-ai's, kit-agents' and kit-mcp's in
  `packages/kit-{ai,agents,mcp}/src/config.ts`. The app's `src/config.ts` composes them with
  `buildConfig({ slices, units })`, adds its own typed vars in `appConfig`, and validates each
  plugin's and domain's `config` shape beside them (untyped: a unit reads its keys with its own
  shape). The type is inferred per slice and intersected, so `AppConfig` keeps every key's type and
  has no index signature; the app registers it (`src/env.ts`) and kit code imports `AppConfig` from
  `packages/kit-core/src/config/registry.ts`, never `src/config.ts`. Where nothing carries a config yet (the config
  and request-logger middleware, the tool gate's stub context) kit code is handed the loader,
  `kit.config`. A key declared by two slices stops the app at load (`ConfigSliceCollisionError`).
  Known gap: a package function still takes the whole `AppConfig`; narrowing each to its slice
  type (`CoreConfig`, `AiConfig`, `AgentsConfig`, `McpConfig`) is still to do. `APP_ENV` replaces `NODE_ENV`, and `process.env` is banned in `src/`.
- **Middleware order is deliberate** (error envelope → logger → config → security headers → body
  limit → CORS → CSRF → DB → tracing → mounts). Auth is per mount. **Response headers**:
  `responseHeaders(units, APP_RESPONSE_HEADERS)` runs right after the security headers and adds
  the app's (`APP_RESPONSE_HEADERS` in `api/response-headers.ts`, an app-owned file an upgrade
  never writes) and each unit's (`ServerPlugin` /
  `defineDomain` `responseHeaders`) to every Worker response that lacks the name — never a
  public site's, never a 101. A kit-owned name (CSP, HSTS, `X-Frame-Options`,
  `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Set-Cookie`,
  `Cache-Control`, body and framing headers, any `Access-Control-*`), a malformed name, a line
  break or a name two sources set stops the app at start, naming the header. `NO_INDEX` (config,
  `true` in staging) sends `X-Robots-Tag: noindex, nofollow` and wins over a unit's robots value.
  Static assets and the SPA shell are answered by the asset layer before the Worker: their
  headers go in a `_headers` file in `apps/web/src/ui/public/`, and `robots.txt` (`Disallow: /` by default) must allow
  crawling for a noindex to be seen. The ASSETS catch-all 404s every
  API prefix, so a missing route never returns `index.html`. Order and exceptions:
  `.claude/rules/kit/api.md`.
- **Security headers and the CSP**: `createSecurityHeaders(units, APP_CSP_SOURCES)` sets HSTS,
  `nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` and the
  content security policy on every Worker response (a public site's has its own, §16). The
  policy is the kit's list (`script-src 'self'`, no inline script outside development's HTML);
  an app or a unit that loads from a third party (a payment provider's script and frames, a tag
  manager) adds https origins to a named directive through **`cspSources`**: the app's in
  `APP_CSP_SOURCES` (`api/csp-sources.ts`, an app-owned file an upgrade never writes), a unit's
  as `cspSources` on its definition. The keys are `scriptSrc`, `styleSrc`, `imgSrc`, `fontSrc`,
  `connectSrc`, `frameSrc` (`CSP_SOURCE_DIRECTIVES`); `frame-src`, absent from the kit's list, is
  added as `'self'` plus the sources. The sources reach the strict, the embeddable and the
  development-HTML policies alike, page-wide (a unit's script loads on every page). Each source
  is checked when the app is built (`contentSecurityPolicies`), and the app stops naming the
  source and its declarer on: anything but a lower-case `https://host[:port]` origin with a public
  DNS name (so no keyword — `'unsafe-inline'`, `'unsafe-eval'`, a nonce, a hash, `'self'`,
  `'strict-dynamic'` —, no wildcard, not even a leading `*.`, no `data:`, `blob:`, `http:`,
  `wss:` or bare scheme, no path, query, credentials, IP literal or `localhost`, no whitespace,
  `;` or `,`), a key outside the six (`default-src`, `base-uri`, `form-action`, `object-src` and
  `frame-ancestors` stay the kit's), a value that is not a list, and a source in one directive
  that two declarations name or one names twice. The `Content-Security-Policy` header itself
  stays refused to `responseHeaders`. Known gap: no nonce or hash seam, so an inline script a
  vendor's snippet needs must be moved into a file the app serves.
- **Body limits**: 1 MB on `/api/*`, `/auth/*` and a plugin's prefixes outside `/api`, before any
  parsing (413 `payload_too_large`). No core route takes a file (§6, uploads). The exceptions:
  - `/api/upload-content/:id`, the Worker's own upload URL when the R2 key pair is not set. It is
    capped at the largest upload target's `maxBytes` in `development`, and at
    `MAX_WORKER_UPLOAD_BYTES` (10 MB) deployed.
  - A public mount's `bodyLimitBytes` replaces the cap beneath its prefix (§16).
- **Contracts (D13)**: zod schemas from `@rocketflare/shared` are used by the server, UI and CLI.
  There is no `hono/client` RPC. Errors are `{ error, statusCode, code?, details? }` everywhere,
  and success bodies are bare.
- **Routes are thin** and never run long work (§5).
- **Local dev**: one process. `@cloudflare/vite-plugin` runs the Worker in workerd inside Vite
  (`packages/kit-tools/src/setup/dev-worker.mjs`), so the UI with HMR, the API, `/ws`, Queues,
  Workflows and cron (`/cdn-cgi/handler/scheduled`) share one `strictPort`: :3000 unless
  `DEV_PORT` is set (shell, then `.dev.vars`; `DEV_UI_PORT` is read as an alias for one release,
  `DEV_API_PORT` is retired; `packages/kit-tools/src/setup/dev-ports.mjs` is the
  one reader). It listens on `localhost` only, unless `DEV_HOST` opts in (`true` every interface,
  or an address): then the ready banner says it is on the network and shows Vite's `Network:`
  addresses. `server.fs.deny` writes Vite's defaults out and adds `.dev.vars`, `.dev.vars.*`,
  `.provision.env` and `.provision.env.*`, so no request, `/@fs/` included, reads a local secrets
  file (`packages/kit-testkit/checks/config/dev-server-files.test.ts`). Vite's own CORS is off, so the Worker answers every preflight; in development the
  app's HTML adds `'unsafe-inline'` to `script-src` for Vite's React Refresh preamble
  (`DEVELOPMENT_HTML_CONTENT_SECURITY_POLICY`). `vite build` writes the client to `dist/ui` and
  the Worker with its deployable config to `dist/api/wrangler.json`, which every deploy names.
  `APP_URL` follows the port by hand — the Worker cannot read the shell — and
  outside production CORS/CSRF also allow the loopback twin of `APP_URL` and of the request's own
  loopback origin. `SETUP.md` 1.6.
- **Local Workers AI switch**: `DEV_WORKERS_AI=off` (shell, then `.dev.vars`; `pnpm bootstrap
  --offline` writes it, `--online` sets it `on`) starts the dev Worker — `pnpm dev`,
  `pnpm dev:tunnel` — without `[ai]` and without a remote-bindings session, through the Vite
  plugin's config customizer (`packages/kit-tools/src/setup/dev-ai.mjs`). The Worker then has no `AI` at all, so the resolver falls through
  exactly as on a Worker deployed without the binding. The tracked tomls and
  `worker-configuration.d.ts` are identical online or offline, so an offline copy stays clean for
  commits and `kit:upgrade`. Any bootstrap run restores an `[ai]` block an older release commented out of the
  tomls, carrying the offline choice into `.dev.vars`. `SETUP.md` 1.6.

- **Tunnel**: `pnpm dev:tunnel` runs cfld through `packages/kit-tools/bin/cfld.mjs`, whose child
  (`packages/kit-tools/bin/tunnel-dev.mjs`) writes `apps/web/.dev.vars.tunnel` (`.dev.vars` with
  `APP_URL` = the tunnel origin; git-ignored, removed on exit) and runs the same one-process
  supervisor with `CLOUDFLARE_ENV=tunnel`, which makes the Worker read that file. cfld.mjs
  downloads cloudflared (pinned in `packages/kit-tools/src/dev/cloudflared.mjs`) the first time there is no
  override, no PATH binary and no managed copy. `pnpm install` never builds the package.
  `SETUP.md` 1.10.

**Known gaps:** while `pnpm dev:tunnel` runs, the development instance is public, and its
password-less dev sign-in (`POST /auth/dev-login`, any email in development) with it: anyone who
learns the hostname can sign in as any user (`SETUP.md` 1.10 — dummy data, stop it when done); so
can anyone on the network while `DEV_HOST` puts the dev server there (`SETUP.md` 1.6), and the
server serves every other file under the checkout that the deny list does not name;
`pnpm dev:tunnel` always targets :3000 (cfld reads `package.json`), whatever `DEV_PORT` says; no `/api/ready` smoke step against a preview; no OpenAPI (`@hono/zod-openapi` is the
path); no per-PR previews.

## 4. Database

- **Two drivers, one client per request (D35, replacing D2's "postgres.js only")**:
  `DATABASE_DRIVER` picks Drizzle over the Neon serverless driver (`neon`: neon-http per query, a
  WebSocket `Pool` opened for `db.transaction`) or over `postgres.js` (`postgres`, through
  Hyperdrive — any Postgres). A missing var means `postgres`; the kit's tomls say `neon`;
  `.dev.vars` and `.env.test` say `postgres`, so local work and the suite run postgres.js; the seam
  below is what makes that a safe stand-in for the deployed driver.
  Both drivers are kit-core's peer dependencies: `apps/web/package.json` names the versions and
  `uiBuildReport` (in every app's `vite.config.ts`) dedupes them, so the Worker bundles those; the
  build fails on another copy. An app pins a driver with a pnpm override (`pnpm-workspace.yaml`) and
  the same version there: a second version in the workspace gives `drizzle-orm` two copies.
  `openDatabase(env, schema)` (`packages/kit-core/src/db/client.ts`) is the one resolver — URL `PREVIEW_DATABASE_URL ??
  DATABASE_URL` under `neon`, `?? poolerUrl ??` in between under `postgres` (`poolerUrl`: a
  platform's pooled connection string, which the Cloudflare opener fills from
  `HYPERDRIVE.connectionString`; the driver seam names no binding) — and
  the client is built per request / consumer message / step / cron run and closed in `waitUntil` or
  `finally`. The entry points open it through the app's `kit.database(env, config)`
  (`src/kit.ts` → `cloudflareDatabase`, `packages/kit-platform-cloudflare/src/database.ts`, the one reader of
  `HYPERDRIVE`: `cloudflareDatabaseEnv` turns it into `poolerUrl`), the Workflow step and a
  plugin's `workflowCtx` included, and a request, cron tick or inbound message closes it only
  after every promise it deferred has SETTLED (`packages/kit-core/src/platform/internal/deferred.ts`, `closeWhenSettled`): a
  deferred write never runs on a closed handle, which postgres.js 3.x would answer by reconnecting
  and leaking that connection. No LISTEN/NOTIFY, advisory lock or PREPARE on the request path under either.
  Why two: Hyperdrive caps an account at 25 configs (a fleet of apps cannot each have one) and
  sandboxes have no TCP out, but Hyperdrive is also how a copy reaches a Postgres that is not Neon.
  Detail and the switch: `docs/DEPLOY.md` § Database driver, `docs/NEON-DRIVER.md`.
- **The driver seam: code never sees the driver** (`packages/kit-core/src/db/README.md`). `packages/kit-core/src/db/client.ts` is the only
  place the two differ, and every divergence is either normalised there or banned everywhere else.
  Normalised: a raw `db.execute()` is `unknown` (`Database` is drizzle's `PgDatabase` base) and is
  read with `rows()` / `affected()`, because postgres.js returns an array with `.count` and Neon
  `{ rows, rowCount }`; raw arrays parse to arrays under both (Neon's own parsers installed on
  postgres.js, `ARRAY_PARSERS`); a SQLSTATE is read with `pgErrorCode()` / `isUniqueViolation(err, constraint?)` (the constraint
  is postgres.js's `constraint_name`, Neon's `constraint`).
  Raw timestamps are Postgres's text under both. Banned by `packages/kit-testkit/checks/config/driver-results.test.ts`
  (an AST scan over `src/`, installed plugins included): a cast, index or `.rows`/`.count` read on
  a raw result, a driver import, a SQLSTATE compared by hand, session state (a statement `SET`,
  `set_config(…, false)`, a session advisory lock, a temp table) outside a transaction callback —
  neon-http runs every other query on a fresh connection — and `LISTEN` anywhere.
- **Proved under both drivers.** The `driver` vitest project runs the seam's conformance suites:
  `@testkit/conformance/database`, each marked `conformance('database:driver', …)` and run, as a
  kit check (`packages/kit-testkit/checks/driver/`, 13.6), over the database
  `src/conformance/database-host.ts` hands in (`openDatabase` under the driver the environment
  selects). Each test states one equivalence and passes unchanged under both drivers (the kit's
  `tests/kit-only/driver-conformance.test.ts` fails a skip or a per-driver expectation there, and
  kit-testkit's `conformance-suites-skip-nothing.test.ts` in the suites).
  `pnpm test` runs the suite under `postgres`, then the `driver` project under `neon` through the
  local proxy wherever the app runs both drivers — so every such gate, a copy's CI included,
  proves the deployed path; an app on one driver skips that pass with a warning (13.6). No CI job runs the
  whole suite under `neon`: locally `GATE_SUITE_DRIVER=neon pnpm gate test` does, on demand, and `pnpm dev:db:up --neon` runs the
  deployed driver on the local database. Time limits scale by one latency factor per target
  (`vitest.config.ts`: 1 local `postgres`, 4 through the proxy, 12 on a real Neon branch); no test
  carries a budget of its own.
- **The gate** (`pnpm gate`, `packages/kit-tools/src/gate/gate-lib.mjs`): verify → lint → typecheck → test → build,
  stopping at the first failure (`--keep-going` runs all; `pnpm gate <step…>` and `--skip` are for
  iterating locally — no workflow passes `--skip`). It is the pre-commit gate and a copy's one CI
  job. `pnpm gate --list --json` is the contract a step-by-step runner reads:
  `{ schema: 1, steps: [{ id, command, database }], packageTests }` in run order, validated by
  `packages/kit-contracts/src/internal/gate.ts`; `schema` rises only when an existing field changes meaning, so a
  reader tolerates a new step or field. The typecheck step runs the root `typecheck` script, then
  the kit's own fixture app program (`apps/web/tsconfig.kit-app.json`,
  `packages/kit-tools/bin/kit-app-typecheck.mjs`), which no app script names: always in the kit
  repository; in an app only when `kit:verify` finds a kit package edited (the release
  typechecked it over the same packages), a failure then named as the edit's. There is no generated-files step: `typecheck` regenerates
  `worker-configuration.d.ts` and compiles against it (commit what changes); the
  plugin API diff (`docs/plugin-surface.json`, `docs/plugin-api.md`) is the kit's own check
  (`kit.yml`), since a copy publishes no plugin API; `pnpm plugin check` runs at the end of `plugin add|upgrade --apply` (exit 8 when the written
  tree fails it) and in `plugin-ci.yml`.
  A full gate that passes records the tree it ran on (`packages/kit-tools/src/gate/gate-record.mjs`).
- **`pnpm gate --changed[=<ref>]`, the local inner loop** (`packages/kit-tools/src/gate/gate-changed.mjs`, a pure
  plan over the changed paths): everything that differs from the merge base with `origin/main`
  (or `<ref>`), committed, staged, modified or untracked. Lint checks those files with the flags
  of the checkout's own `lint` script, so it never holds an app to more than its full gate (a
  script that is not one `biome check .` runs whole); typecheck,
  test and build run only in the packages they reach, following workspace dependencies; the web
  tests are vitest's own import-graph answer, plus any changed test file and every test that
  reads the repository (its inputs are invisible to the graph): one that imports `fs` or a child
  process, a test-kit module or test helper that does, or a tooling module (kit-tools' `src/` and
  `bin/`, the root `scripts/`) that reads files itself or through another tooling module.
  The rule is "when in doubt, run more": a change to a dependency manifest, the lockfile, a
  compiler, lint or vitest config, a toml, a migration, the test harness or the gate itself makes
  it the full gate. It is for local commits only: run the full `pnpm gate` before a push, and no
  workflow passes `--changed`.
- **`pnpm test --failed` / `pnpm gate --failed`, after a failure**: a full `pnpm test` records the
  failed files of each step (`.test-results/last-failed.json`, git-ignored), and `--failed` runs
  only those, in their step's projects and driver; a step that crashed outside a file or never ran
  runs whole (`packages/kit-tools/src/gate/test-record.mjs`). Heavy runs take a
  machine-wide lock on the shared test servers, so a second checkout's run waits instead of
  pushing both into time limits (`test-lock.mjs`; `--no-wait`, `RF_TEST_LOCK=off`).
- **`TEST_FILES_FROM=<file>`, a full run over a list**: `pnpm test` (and so `pnpm gate`) runs the
  other packages, then only the web test files the file names (one path or glob a line), each in
  its own project; a line that matches nothing fails the run (`planListedTests` in
  `packages/kit-tools/src/gate/internal/test-plan.mjs`). `--failed` and `--changed` ignore it.
- **CI runners are a variable.** Every workflow job runs on `${{ vars.RF_RUNNER || 'ubuntu-latest' }}`:
  unset, GitHub's hosted runners; set (repository or organisation variable), any runner label —
  Blacksmith, larger runners, self-hosted. A called workflow reads the caller's `vars`, so a plugin
  repository calling `plugin-ci.yml` picks its own (docs/DEPLOY.md "CI runners").
- **`pnpm test` picks its target from the environment** (`packages/kit-tools/src/gate/internal/test-plan.mjs`), never by
  probing, and prints it first. **Local** (the default): it starts the compose test Postgres and
  Neon proxy itself (`docker compose … --profile neon up -d --wait`; Docker down is a failure that
  names both fixes, never a skip), then every package, the web suite under `postgres`, and the
  `driver` project under `neon`. `pnpm test <suite…> [file…]` (`api|ui|config|driver`, the
  `pnpm web test:*` aliases) is the inner loop: `postgres`, no compose management.
- **Package tests.** A kit package's tests live in `packages/<id>/tests/<project>/` and run in the
  package projects over the test kit's fixture app (a plugin package's, in the app's projects):
  every package's in the kit repository, in an app none (an edited one included), and
  `pnpm test --kit <folder>[,<folder>…]|all` (or `TEST_KIT_PACKAGES`, the same switch) adds
  packages to one run, each named by its folder under `packages/` (`kit-ai`, `plugin-<id>`, never
  a plugin's bare id). The rule and its written form: §13.6.
- **One test database per checkout** (`packages/kit-tools/src/gate/test-db.mjs`). Every checkout on a machine —
  the main one, each worktree, each copy — reaches the same test Postgres on :5433, and global
  setup truncates every table, so a shared database meant one checkout's truncate landing in
  another's run (lock queues, `deadlock detected`) and one branch's tables failing another's
  `rls-coverage`. The suite's database is `.env.test`'s (`rocketflare_test`, renamed with the app)
  plus 8 hex of SHA-256 over the checkout's real path — `rocketflare_test_1a2b3c4d`, independent
  of the cwd and of the Node version. `apps/web/vitest.config.ts` (and `pnpm eval`) rewrite
  `DATABASE_URL` / `APP_DATABASE_URL` to it before anything connects; global setup creates it on
  first use over TCP (`ensureTestDatabase`, `packages/kit-testkit/src/fixtures/db.ts`), labels it
  `COMMENT ON DATABASE … 'rocketflare-test-checkout:<path>'`, then runs role → migrate → grants as
  before (the role is cluster-wide, the grants per database; the Neon proxy reaches whichever
  database the client names). Because the role is cluster-wide, every checkout's setup runs its
  role step against the same `pg_authid` / `pg_db_role_setting` rows, so `db-roles.ts` is safe to
  run concurrently: it writes a role attribute, setting or password only when the catalog differs
  (a steady-state run writes no shared row), and retries its transaction on the conflicts a first
  run can still meet (below, Migrations). Only a local URL naming exactly `.env.test`'s database is rewritten:
  a remote target, or a `DATABASE_URL` someone pointed at another database, is used as given. A
  removed worktree leaves its database behind: `pnpm test:db:prune [--dry-run]` lists every
  labelled database and drops those whose path is gone, never one without the label. A checkout
  made again at a removed one's path (a worktree planted again) gets that path's database, which
  holds the earlier journal's migrations: setup compares them with this checkout's journal and, when
  they are not a prefix of it, drops and recreates the database if it carries this checkout's label
  (otherwise it refuses and names the `DROP DATABASE`). CI is one
  checkout, so one database, as before. Two runs in the SAME checkout still share one.
- **Remote target — an ephemeral test database** (`pnpm test` with `TEST_DATABASE_BRANCH` set): the
  whole gate's tests where there is no Docker and only 443 out — a coding sandbox, whose
  orchestrator creates a throwaway Neon branch per gate attempt and passes its owner
  connection string. The runner sets `TEST_DATABASE_EPHEMERAL=1`, `DATABASE_DRIVER=neon`, an empty
  `APP_DATABASE_URL` (the app role stays NOLOGIN) and runs every web project; the postgres half of
  the conformance pass is skipped (no TCP) and said so. `TEST_DATABASE_EPHEMERAL=1` without a
  branch, or `GATE_SUITE_DRIVER=postgres` with one, is refused. `safetyCheck()` (`packages/kit-testkit/src/internal/db-safety.ts`) still
  refuses any non-local `DATABASE_URL` unless ALL hold: that profile, the `neon` driver, a
  `*.neon.tech` host, `TEST_DATABASE_BRANCH` matching `^gate-[a-z0-9]+-\d+$`, and
  `TEST_DATABASE_ENDPOINT` equal to the `ep-…` id in the URL. The branch name is not in a Neon
  connection string, so the name alone is only a claim; the endpoint id is, and binds the claim to
  that URL (a stale opt-in in a shell cannot bless another database). The profile runs 2 forks
  (`TEST_MAX_WORKERS` overrides; a small Neon compute allows ~100 connections, the local sizing
  assumes 300), a 60 s test and 120 s hook limit (the factor of 12: real round trips, a
  cold-starting compute; `TEST_LATENCY_FACTOR` raises the factor on any target — a slow sandbox
  machine running a test by hand — and never lowers it, `packages/kit-testkit/src/setup/latency.ts`), and
  skips `db-roles.test.ts` (postgres.js over TCP, and a superuser to make owner roles). Global setup
  is unchanged: role → migrate → grants → truncate → seed, as the connecting role; its FIRST
  connection (`db-roles`) waits for the database (`waitForDatabase`, `packages/kit-tools/src/database/internal/sql.ts`) exactly
  as the migrator does, because the neon driver reports a WebSocket that failed before Postgres
  answered as an `ErrorEvent` with no message, and one such failure used to fail the whole run.
  Every Neon `Pool` comes from `createNeonPool` (`packages/kit-core/src/db/client.ts`), whose `error` listeners turn a
  dropped connection into a rejected query rather than an uncaught exception that kills the run.
  `migrate.ts`,
  `db-roles.ts` and `seed.ts` `process.exit` when done, as `db:check` does: Cloudflare's container
  egress interceptor never ends a closed database WebSocket's stream, so Node would never exit.
- **Conventions**: one file per table, `tenantRef()` + `timestamps()` (`timestamptz`), append-only
  enums, `vector(1024)` (a new dimension means a new table). `migrate.ts` creates the `vector`
  extension first. Detail: `.claude/rules/kit/database.md`.
- **Local port is chosen** (`packages/kit-tools/bin/dev-db.mjs`): each checkout gets its own compose project and
  port, written back to `DATABASE_URL`, so two copies never share a database. A chosen port
  (`--port`, `DEV_DB_PORT`, or a non-default `.dev.vars` port) is kept or refused with its holder
  named, never moved; "held" means any running container publishes it or a bind/connect test fails.
- **Or an existing database** (`pnpm bootstrap --db-url <url>`): for a machine with no Docker (a
  coding sandbox on a Neon branch). The URL goes into `DATABASE_URL` and nothing is started; a
  `*.neon.tech` URL also sets `DATABASE_DRIVER=neon` there (HTTPS + WebSocket only, which is what a
  sandbox allows; `--driver` overrides). An
  off-box `DATABASE_URL` (not loopback) is left alone by `dev-db.mjs` and skips preflight's Docker
  checks. The seed runs there with `SEED_ALLOW_REMOTE=1`. A sandbox that already installed, made
  the database and knows it is migrated says so instead of paying for it again: `--no-install`,
  `ROCKETFLARE_BOOTSTRAP_SKIP=<steps>` (any of steps 1–8 by name) and `ROCKETFLARE_ALLOW_ROOT=1`
  (its commands run as root; the container is the boundary) — `SETUP.md` Part 1.
- **Migrations**: `db:generate` → read the SQL → `db:migrate` (role → migrations → grants).
  Migrations are forward-only. The role step may run concurrently with another app's, CI job's or
  checkout's on the same server: a role is server-wide, and two transactions writing its shared
  catalog rows failed with `tuple concurrently updated` (XX000) or `deadlock detected` (40P01).
  An advisory lock cannot serialise them (it is scoped to one database), so `db-roles.ts` skips
  every write the catalog already holds — the steady state writes nothing shared — and retries the
  whole transaction (8 tries, jittered) on 40P01 / 40001 / 55P03 / 23505 / that XX000; two
  `CREATE ROLE`s at once are absorbed (`packages/kit-tools/tests/api/db-roles-concurrency.test.ts`). `db:generate` applies every migration to a scratch database on the
  local dev Postgres whenever it writes one, and names the statement Postgres refused (drizzle-kit
  can order a composite FK before the UNIQUE it needs); outside the gate, skipped for a non-local URL.
  Before drizzle-kit runs, it refuses two tables with one SQL name (drizzle-kit keeps one and drops the other).
  Without a terminal it fails (exit 1) when drizzle-kit wrote nothing and did not say the schema is
  unchanged: drizzle-kit had a question (a table or column new, or renamed?) it could not ask, and
  exits 0 itself. Run it in a terminal, or generate the removal and the addition separately.
- **SQL supplements**: an object a table file cannot declare (a function, trigger, view,
  extension, grant, or a constraint naming a higher package's table) is kept as idempotent SQL by
  the unit that owns it (`sqlSupplements`, `@rocketflare/kit-core/db/supplements`), exported from
  its schema slice. `migrate.ts` applies every one the app's schema barrel exports after the
  migrations, on every run and on every path (`db:migrate`, `db:migrate:ci` on deploy and
  provision, the test and eval setups, `db:generate`'s scratch check), in one transaction: the
  kit's units first in their composed order, then others by id. So a package's changed supplement
  reaches the database with no migration, and a unit removed from the barrel takes its
  supplements with it. A failure fails the run, naming unit and supplement, and applies none.
  Today there is one, kit-agents' `ai_usage.agent_run_id` foreign key
  (`packages/kit-core/tests/api/schema-supplements.test.ts`; the authoring rule is `.claude/rules/kit/database.md`).
- **Cross-tenant allow-list**: `packages/kit-testkit/checks/config/unscoped-allowlist.test.ts` fails a function that
  queries a `tenant_id` table without naming a tenant. Each exception carries a reason: the kit's,
  the app's (`kit-checks.ts`), and each composed unit's own `unscopedAllowlist`, a plugin's or a
  domain's alike. It does
  not prove `admin.ts` is the only cross-tenant surface.
- **RLS** ships inert: every tenant table has `tenantIsolation()` (enforced by `rls-coverage`),
  and `TENANT_SCOPE_MODE=enforce` waits on the spike in `docs/RLS.md`.

**Known gaps:** the RLS spike has not been run; no read replicas; the driver seam and the platform
capabilities have a conformance suite each, and so does every route area the CLI or the kit's UI
hooks call (`@testkit/conformance/routes/<area>`), a sign-in route's redirect target and cookies
included, and neither client holds a path literal (checked in the kit repository only: a copy that
adds one is not refused); the unit hooks have one
(`@testkit/conformance/units-hooks`: when each runs, in what order, inside or after the
transaction, what a throw does), though `onJobDropped` and the seed hooks are stated there, not
driven; `/ws` (a WebSocket upgrade, the realtime capability's) and the OAuth consent page's `/oauth` calls have no route contract; a rate limit and a lock are not
atomic (two calls racing for the last slot both win, on KV and on the fakes alike); the close-after-deferred rule
covers what goes through `deferOrAwait` / an invocation's `waitUntil` before the close starts —
work a streaming body defers after the handler returned, or a direct `c.executionCtx.waitUntil`,
is not waited for (streams write through `streamDatabase`); the kit pins postgres.js 4, under
which closing first did not leak locally, so the rule is proved by order (tests) rather than by a
connection count; the local Neon proxy is a
community image, mirrored to `ghcr.io/rocketflare-dev` and rebuilt with our start script (pinned by digest) — Neon's official "Neon Local"
needs a cloud account; `neon` in deployment has no read cache and pays a round trip per query
(p95 is measured per app when it switches, not gated); the seam's guard catches only the
divergences it knows — a new kind (a driver release that parses something differently) surfaces
in `kit.yml`'s full-neon pass or in production, not in a copy's gate, whose suite runs `postgres`;
the proxy image is pulled by every local `pnpm test` (the narrow scripts never pull it); the TEST
database is on :5433 and the proxy on :4433 unless a copy moves them in
`apps/web/docker-compose.test.yml` (`pnpm test` reads the published ports there, refuses a
`.env.test` that connects elsewhere, and reuses another checkout's servers only on those ports;
a port may come from the environment, `"${TEST_DB_PORT:-5435}:5432"` in the compose file and
`localhost:${TEST_DB_PORT:-5435}` in `.env.test`'s `DATABASE_URL`, and every reader expands it as
Compose and dotenv do: an unset or empty variable takes the default, `expandVars` in `test-db.mjs`;
the security sandbox listens where `.env.test` connects); two checkouts on the same ports share
one server, a database each (above; each app has its own Compose project,
`<slug>-test`, so switching checkouts no longer recreates the other's container). `--db-url` with a loopback URL (a native
Postgres) still looks like this checkout's Docker database to preflight and `dev:db:*`, and a
re-run of the bootstrap without the flag checks for Docker again. The remote target is proven in
the kit only through the local Neon proxy: against a real Neon branch, the owner role's
`ALTER ROLE`s on an app role someone else created, the connection count and the time limits are
the caller's to prove. Concurrent `db:migrate` runs against ONE database are not serialised:
the role step retries its conflicts, but `CREATE EXTENSION` and the drizzle migrator itself can
still race there (two deploys of one app at once). SQL supplements: nothing drops the object of
a supplement a release stops declaring or of a unit a copy removed (the release ships a dropping
supplement instead); idempotency is proved by running each one again over the migrated test
database, not by a check on the statement itself; a plugin or a domain may declare one the same
way, but no plugin entry exports the declaration yet, and a domain's own objects belong in the
app's journal as a custom migration.

## 5. Background work and realtime

**A route never runs long work (D7).** Anything under 30 s total goes to `JOBS_QUEUE`, multi-step
work goes to `AGENT_RUN_WORKFLOW`, and cron only dispatches.

- **Jobs**: one queue, envelope `{ id, type, payload, enqueuedAt }`, variants are DATA
  (`CORE_JOB_VARIANTS` + plugin `jobs`). A mapped handler table proves completeness, so there is no
  switch. `type` is the version seam (`x.v2`). An invalid envelope is acked; a handler error retries
  with backoff up to `max_retries`. A missing binding throws. Consumers await everything and never
  use `waitUntil`. The queue is the platform's `jobs` member (below): producers enqueue through
  `platformOf(c).jobs` or a job's `ctx.platform.jobs`, and the Worker's `queue` entry is
  `queueHandler(kit)` (`packages/kit-platform-cloudflare/src/queue.ts`), which hands kit-core's
  `processJobsBatch` a neutral `JobBatch` and the batch's platform. Queued today: `tenant.purge`, invitation and access-decision emails,
  `document.index`/`document.convert`/`document.reembed`, `chat.compact`. The magic link stays
  inline. A message that fails all its `max_retries` lands in the dead-letter queue
  (`<app>-jobs-dlq`, `-staging` on staging; no consumer bound, inspected from the dashboard) rather
  than being deleted. **A job is relayed to the placed `fetch` (#389).** `[placement]` places
  the `fetch` handler only, so a consumer or a cron trigger started far away would pay that
  distance on every statement (about 140 ms in the one measurement, against 10–15 ms in a request
  near the database). So each message is run by `runJob(envelope, attempts, deps)`
  (`packages/kit-core/src/jobs/internal/consumer.ts`), which answers a verdict (`ack`, or `retry`
  with the backoff) and touches no message, and the consumer hands it to the platform's relay,
  `platform.dispatch` (`Dispatcher`), when there is one: on Cloudflare a `POST
  /__internal/dispatch` to the Worker's own entry over the `SELF` service binding, answered before
  the Hono app and admitted only with `INTERNAL_DISPATCH_SECRET` on the relay's own host,
  `dispatch.internal` (`packages/kit-platform-cloudflare/src/dispatch.ts`). `request.cf` is no
  sign of the internet: a queue consumer's self-call carries it (#418). `/__internal` is in `run_worker_first`
  (`workerFirstPatternsOf`) but not an API prefix: the asset router would answer the relay's POST
  with 405, and a refused request still gets the catch-all's answer. The consumer runs a batch's messages at
  once and applies each verdict; a relay that fails is a retry. A cron tick goes the same way
  (`relayScheduled`). No `SELF` binding or no secret (tests, plain Node, `testPlatform`) = the work
  runs in-process. It works under a region hint (the one `pnpm provision neon` writes), as
  observed, not guaranteed; under Smart Placement before it decides it gains nothing
  (`docs/DEPLOY.md`, "Topology"). An inbound email is not relayed. Batch a job's writes into one
  statement all the same.
  Detail: `.claude/rules/kit/api.md`.
- **Who background work runs as (the actor).** One `Actor` type (`packages/kit-core/src/permissions/internal/actor.ts`): a
  `person` (`userId`, `tenantId`, `role`, `groupIds`, and `via` — `session`, `apiKey`, `mcp`,
  `runRequester` or `callback`), a unit's `system` actor (`unit`, optional `onBehalfOf`, no
  `userId`), or the `public`. A person is built only where an ability is built from a credential
  (`middleware/auth.ts`, `packages/kit-core/src/permissions/internal/member-ability.ts`); a system actor only by the dispatchers —
  the job consumer, the cron and inbound-email dispatchers, the event delivery and the agent-run
  Workflow (`systemActor`, kit-internal, `packages/kit-core/src/permissions/internal/system-actor.ts`); the public actor only on
  the public-route path. A kit-only scan pins all three. Every context carries one as `actor`: the
  request's auth context, `JobContext`, `TaskContext` (cron and email), the event delivery, the
  agent run's `AgentContext`, a plugin Workflow's steps, and `PluginContext`. A job with no stamp
  runs as the system actor of the unit that handles its type; an adapter handed a context built by
  hand with no actor hands on the public actor. On `PluginContext`, `ToolCtx` and `AgentCtx` the
  field is optional and deprecated, required with the plugin majors (published plugins build these
  contexts by hand in their tests).
  A `userId` condition matches nothing for a system or public actor, standing in or not.
  **The envelope's stamp.** An envelope may carry `actor` (`{ kind: 'person', userId, via,
  tenantId }` or `{ kind: 'system', unit }`, `jobActorStampSchema`). A request's `platform.jobs`
  stamps its person; a job, a cron task, an email, an event delivery and an agent run stamp their
  own actor (a job's follow-on jobs carry its unit's system stamp, whoever it ran as; an event
  subscriber's, the subscriber unit's). The stamp replaces anything the body carried, and
  `buildJobEnvelope` never copies one from an input. Wrapping a stamping platform again keeps the
  inner stamp, so a context's stamp is never replaced by accident; only a dispatcher handing a unit
  work of its own replaces it (`platformReplacingStampAs`: event delivery, and the after-commit
  unit hooks, whose jobs carry the unit's system stamp rather than the person who acted). A
  public request, and a producer outside the kit's contexts, stamps nothing. **The consumer**: no
  stamp → dispatched exactly as before, no `actor` on the context; a system stamp → that unit's
  system actor; a person stamp → that person re-derived NOW in the JOB's tenant (never the
  stamp's), through the agent run's own membership read (`currentEnqueuer`; a global admin passes
  in any tenant). `tenant.purge` and `event.deliver` are never gated: they run as
  their unit's system actor on the person's behalf. **Lost access** is one value,
  `LOST_ACCESS_POLICY` in `packages/kit-core/src/jobs/internal/job-actor.ts`: `'refuse'` (the kit's) acks the job without
  running it, runs its unit's `onJobDropped` and writes a `job.refused` activity row (as kit-core's
  system actor, naming the person, the job type and `via`; a job whose payload names no tenant is
  only logged, `jobs: the person who enqueued it no longer has access; refused`);
  `'run-as-system'` runs it as its unit on their behalf. How an app reads and passes the actor:
  `docs/KIT-API.md` §2.
- **Queues and Workflows hold ids, never content.** A queue message and a Workflow step's
  result are stored by Cloudflare outside the database's region (`docs/DEPLOY.md` § Data
  residency). A job payload carries ids, numbers, enums, times and identifiers of at most 200
  characters, and the gate (`packages/kit-testkit/checks/config/job-payloads.test.ts`) refuses one that could
  hold free text; `pnpm plugin check` warns about a plugin's job in this release
  (`packages/kit-core/src/jobs/README.md`). Content that must
  travel goes in a row first: `email.send` carries the id of an `email_outbox` row, which the
  handler reads, sends and clears (the address included), and a nightly sweep expires a row never
  sent after 7 days and deletes every row after 30. An agent run's steps return ids, statuses and
  an error code; the error's text is on the `agent_runs` row (§9). An activity row is inserted
  where it happens: there is no `activity.record` job.
- **Workflow**: `AgentRunWorkflow` (§9). **Concurrency is a DB claim row, never a `Map`**:
  `ACTIVE_RUN_STATUSES` (exclusive index, includes parked runs) ⊃ `CLAIMABLE_RUN_STATUSES`
  (the claim). Keep those two lists separate. A lost instance is settled on read, and by the
  `sweepLostRuns` cron for a run nobody reads (below).
- **Cron**: hourly at a minimum by default — every trigger that touches Postgres wakes a deployed
  Neon compute, so a sub-hourly cron (a minute field of `*`, a step, a list or a range) keeps it
  awake. `pnpm plugin check` warns on a plugin's (a released plugin cannot reschedule
  retroactively); an app domain's fails the config test (`units.test.ts`), as its plain cron tasks
  do. `plugin upgrade` and `plugin remove` take the crons a plugin stops declaring out of both
  tomls, keeping any expression another installed plugin, an app domain's source, or the kit
  still declares — the kit's read from the `scheduledTasks` of the kit units this checkout carries
  (`kitCronsIn`, a patched unit's own schedule included), always together with the shipped list
  (`KIT_CRONS`), so a key the reader cannot see (a constant) never lets a kit cron be stripped —
  provisioning only ever adds them.
  `scheduled.ts` looks up the task by expression; the Worker's `scheduled` entry is
  `scheduledHandler(kit)` (`packages/kit-platform-cloudflare/src/scheduled.ts`), which relays the tick
  (`relayScheduled`, above: `platform.dispatch` when there is one) to kit-core's
  `dispatchScheduled(inv, cron)` with an `Invocation` (config, platform, database opener and a recorded
  `waitUntil`, `packages/kit-core/src/platform/host.ts`); a task gets `ctx.platform`, required. `0 4 * * *` prunes; `16 * * * *`
  (hourly, so an idle Neon compute can suspend between sweeps; an app moves it with
  `createKitAgentsUnit(agents, prompts, { sweepCron })` in `src/kit.ts`, carries the expression
  in both tomls' `[triggers] crons` in place of `16 * * * *`, and `kitCronsIn` reads it from there
  so a plugin removal never strips it) runs `sweepLostRuns` — up to 100
  active runs untouched for 10 minutes, oldest first, each
  through `sweepRun`: a `queued` row that never got its instance gets one, `queued`/`running`
  goes through `reconcileRun` (settles only what the runtime says has ended), `awaiting_input`
  through `expireParkedRun`. Without it a dead run nobody opens holds its exclusive slot and counts
  toward the tenant cap forever. Plugins add their own tasks, and each expression must appear in
  both tomls.
- **Realtime (D8)**: `NotificationsHub` DO, one per tenant, stateless, using the hibernation API
  with RPC publish; addressed inside `DATA_JURISDICTION` when set (`namespace.jurisdiction(j)`). `GET /ws` resolves the cookie itself, and refuses an `Origin` outside the same
  allowlist as CORS and CSRF. Removing a member, signing out, blocking a person, suspending a tenant
  and the identity provider's removals close the affected sockets (`close{User,Session,Tenant}Sockets`,
  code 4001); an open run stream notices the same changes at its next viewer re-check. **"DB is the truth, WebSocket is a
  nudge"**: events carry ids, and the UI invalidates the query-key roots from
  `REALTIME_INVALIDATIONS`. The `entity` of `entity.changed` IS the query-key root. All nudges go
  through `packages/kit-core/src/realtime/internal/realtime.ts` inside `defer`, after commit.
- **The platform seam.** Kit code reaches runtime capabilities through `Platform`
  (`packages/kit-core/src/platform/types.ts`, the names Rocketpod uses), never a binding: the app's `src/kit.ts`
  maps its bindings to one per invocation (`kit.platform(env, config)` →
  `cloudflarePlatform`, `packages/kit-platform-cloudflare/src/`). A request reads `platformOf(c)` (set by
  `platformMiddleware`, right after `configMiddleware`); a queue batch gets one from the host that
  `worker.ts` hands `queueHandler` (`JobContext.platform`, required), a cron tick and an inbound
  message from `invocationOf(host, env, ctx)` (`TaskContext.platform`, required); the Workflow class
  builds one per `run()`. The host's third factory, `kit.database`, opens each invocation's handle
  (§4). `jobs` is the binding itself (`JobsQueue`, `null` without `JOBS_QUEUE`, and every
  `enqueueJob` then throws `JobsQueueNotConfiguredError` as before). Realtime is a member too: a `Realtime` is `{ defer, hub }`, `hub` being
  `platform.realtime` (`null` without the `NOTIFICATIONS_HUB` binding, and then every nudge is a
  no-op), and `/ws` hands the upgrade to `hub.accept(request, member)`, which forwards a FRESH
  request carrying only the identity the route resolved. The hub class is
  `createNotificationsHub()`, exported by `worker.ts` as `class NotificationsHub extends …` (a
  class, never a `const`, or the generated binding type turns `any`).
  Rate limits and operation locks are the second: `platform.rateLimiter` / `platform.locks`
  (`packages/kit-platform-cloudflare/src/internal/rate-limits.ts`, a KV sliding window and `op_lock:<key>` entries in
  `RATE_LIMIT_KV`; both `null` without the binding, and then nothing is limited and a locked
  operation simply runs). The policy stays in `middleware/rate-limit.ts` (`rateLimit`,
  `enforceRateLimit`, `operationLock`); a service that limits or locks takes the one capability it
  uses as a REQUIRED `RateLimiter | null` / `Locks | null` field, so leaving it out is a type error,
  never a silent "no limit".
  The public-site kill switch is the same KV's third use, and a capability of its own:
  `platform.publicSiteSwitches` (`PublicSiteSwitches`, `read(unitId)` / `write(unitId, value)`;
  `packages/kit-platform-cloudflare/src/public-site-switches.ts`, `public-site-switch:<id>` in `RATE_LIMIT_KV`;
  `null` without the binding). `packages/kit-core/src/org/internal/public-site-switch.ts` keeps the policy (the value, when
  to bump it) and takes the capability as a required argument.
  Storage is the third: `platform.storage` (the kit's store, `FILES`) and `platform.bucket(binding,
  s3Name?)` (an upload target's or a plugin's own bucket, by binding name), both `StorageService |
  null` (`packages/kit-platform-cloudflare/src/storage.ts`, the R2 adapter and the SigV4 presigner beside it).
  `presignPut` is present only with the R2 key pair AND the bucket's S3 name; without it the
  upload service hands out the Worker's own URL, which writes with `put(…, { ifAbsent: true })`
  (`StorageObjectExistsError` when an object is there). A route passes `platformOf(c).storage`
  into the service (still `null` → 503 `storage_not_configured`), a job reads
  `ctx.platform.storage`.
  What jobs and storage promise is a conformance suite each (`@testkit/conformance/platform/jobs`
  and `/storage`: the rules at their head, each promised or a Cloudflare detail), run over the
  Cloudflare implementation and over the in-memory fakes a test is handed, so the two cannot
  drift; another runtime runs them with an implementation object of its own. So do durable runs
  (`/runs`), realtime (`/realtime`), rate limits and locks (`/limits`), the public-site switches
  (`/switches`), the hosted models (`/ai`, read through the kit's Workers AI adapters), the
  converter (`/converter`), an inbound email message (`/email`) and the outbound mailer
  (`/mailer`). The runs suite's replay rule
  (a completed step is answered from its record, never run again) holds on the in-memory engine
  too: `RecordingRunEngine.serve` runs a body and replays it from the top on every wake, as
  Workflows does.
  Hosted models and document conversion are the fourth: `platform.ai` (`ModelRuntime`, `run(model,
  inputs)` — on Cloudflare the `AI` binding itself) and `platform.converter` (`DocumentConverter`,
  Workers AI `toMarkdown`; a plugin's tool reads it as `toolCtx(ctx).platform.converter`), both
  `null` without the binding (§9), from
  `packages/kit-platform-cloudflare/src/ai.ts`, the one file that reads `AI`.
  The run engine is the fifth: `platform.runs` (`RunEngine`: `create`, `get(id)` → `status`,
  `terminate`, `sendEvent` — on Cloudflare the `AGENT_RUN_WORKFLOW` binding itself) and
  `platform.versionId` (`CF_VERSION_METADATA.id`), both `null` without the binding, from
  `packages/kit-platform-cloudflare/src/runs.ts`. Every service that starts, wakes or cancels a run takes
  `runs: AgentRunEngine | null` as a REQUIRED argument (`null` → 503 `agent_runs_not_configured` on
  a start, a no-op on a wake). The Workflow class is `createAgentRunWorkflow(kit)`
  (`packages/kit-platform-cloudflare/src/agent-run.ts`), declared by `worker.ts` as a class.
  The runtime's own email sender is the sixth: `platform.mailer` (`Mailer`, `send(OutgoingEmail)` →
  `{ id }`, rejecting on any refusal), on Cloudflare Email Sending through the `EMAIL`
  `[[send_email]]` binding (`packages/kit-platform-cloudflare/src/mailer.ts`, the one file that reads it; `null`
  without it, which neither shipped toml declares). `sendEmail` uses it only under
  `EMAIL_SENDER=cloudflare` (§6); Resend is kit-core's over `fetch` and needs no platform.

**Known gaps:** `/api/admin` paths do not nudge; `notification.read` is never emitted;
a job refused for lost access is only logged when it names no
tenant (there is no activity log to write to); a row written on sign-in or by an IdP identity
event carries no actor, since none exists yet; a plugin's own Workflow class gets no actor on its steps (`WorkflowInvocation.actor`
exists, nothing sets it); the DO 101 upgrade is untestable under Node; nothing reads or
replays the dead-letter queue (no consumer, no alert, no admin view); a job and a cron tick reach
the database through the relay only as far as placement puts the Worker's own `fetch` (observed
under a region hint, never documented; nothing under undecided Smart Placement), and a relayed
tick runs under a request's `cpu_ms`, not a cron trigger's 15 minutes; an inbound email, and as
far as Cloudflare documents a Workflow step, run where Cloudflare starts them; residency pins
storage, never processing: the database's region, and `DATA_JURISDICTION` for the R2 buckets, the
KV namespaces and the notifications hub, but no jurisdiction exists for jobs or crons, a plugin's
own Durable Object is not placed by it, and an app provisioned before it moves its storage by hand
(`docs/DEPLOY.md`, "Data residency"); no vitest-pool-workers smoke
project. Every member is on the platform, but the run body still defaults its agents to the app's
registry (the host has no agent directory yet). Plugin contexts carry the platform their invocation holds (`PluginContext.platform`, §16);
only a context a plugin assembled by hand has none: the kit-sdk forms refuse it, and the app's
deprecated barrel members fill it from `env` (`searchKnowledge`, `chatModelAvailable`,
`provisionFor`, the ingest helpers, `createStepRealtimeFor(env)`). `workflowCtx(step, env, …)`
still takes Cloudflare's objects by its published signature. A plugin upload target's `confirm` is
still handed the raw `R2Bucket` beside `storage` (`PluginConfirmedUpload.bucket`, deprecated). An
inbound email handler is still typed against Cloudflare's `ForwardableEmailMessage`. An agent's
`ctx.env.JOBS_QUEUE` (the example agents) is still the binding.

## 6. Email and storage

- **Email**: `sendEmail(...)`, neutral templates, through the ONE sender `EMAIL_SENDER` names:
  `resend` (the default: Resend over `fetch`, the `RESEND_API_KEY` secret) or `cloudflare`
  (Cloudflare Email Sending through the `EMAIL` `[[send_email]]` binding, no key: the platform's
  `mailer`, §5, which every caller with a platform in reach passes). There is no
  fallback: the other sender is never tried, so a failed send is reported as one. When the named
  sender is not configured (`hasEmail`: no key, or no binding), messages are logged (`[email:dev]`,
  without the link when `APP_ENV=production`, which also warns), never errors. The magic link is
  sent inline; other email is `email.send` jobs. A subject is sent on one line: `sendEmail` turns
  each run of control characters or line separators into a space, whoever built the message, and
  an organisation name (`tenantNameSchema`) refuses them. `docs/DEPLOY.md` § Email sender. Known gaps:
  `pnpm provision` does not onboard a Cloudflare sending domain (by hand; `email verify` only checks
  the binding), and the local dev Worker simulates the binding, so under `cloudflare` the link is not
  logged locally.
- **A unit's own email** uses the kit's layout: `emailShell(ctx.config, subject, bodyHtml)` (the
  app's name above, "Sent by …" below), `emailButton(url, label)` and `escapeHtml` from
  `@rocketflare/kit-sdk/email`, the same functions the kit's templates use
  (kit-core `email/internal/layout.ts`). The body is the unit's: it escapes what it puts in. It
  is queued with `queueEmail(ctx, { to, subject, html, reason, tenantId })` from the same module,
  which writes the `email_outbox` row and enqueues its id (§5), never inline and never a
  hand-built `email.send` job. It enqueues at once, so a unit calls it after its own transaction
  has committed, never with the transaction's handle (the job could run before the row is
  visible and drop it). For an email that must commit with its cause, the same module splits it
  as the kit's own invitations do: `writeEmail({ ...ctx, db: tx }, …)` writes the row inside the
  transaction and answers its ref, and `enqueueEmail(ctx, ref)` queues the job after the commit
  (a failure between the two leaves the row `pending` until the nightly sweep expires it).
- **Storage (D23)**: the `StorageService` seam, `platform.storage` (the `FILES` R2 binding on
  Cloudflare; §5 "The platform seam"). Keys are
  `tenants/<tenantId>/<scope>/<uuid>-<name>`. The `files` table is the immutable index and the only
  thing the browser can name. Writes go object first, then row, and a failed insert deletes the
  object. Downloads still stream through the Worker, which is what applies the tenant and
  visibility checks.
- **Uploads (`packages/kit-core/src/files/`, `/api/uploads`)**: direct to R2 when the R2 key pair is set
  (opt-in), through the Worker otherwise; the client cannot tell which. There are three steps:
  1. `POST /api/uploads { target, name, contentType, size, fields? }` runs every check the target
     makes BEFORE a byte moves: permission, 415 type, 413 size, 400 `file_empty`, 503
     `storage_not_configured`, and for documents 503 `conversion_not_configured` and the embeddings
     503. The key must be under the tenant's prefix (a plugin's under its own, naming the upload;
     500 `upload_key_invalid`), and nothing may be stored there yet (409 `upload_key_exists`). It
     records a `pending_uploads` row and answers a `PUT` URL valid for 10 minutes: a
     presigned R2 URL (the store's `presignPut`: SigV4 over the S3 API,
     `packages/kit-platform-cloudflare/src/internal/sigv4.ts`) when the key pair and the bucket's S3 name are set, else the
     Worker's own `/api/upload-content/:id?token=`.
  2. The `PUT` must carry the declared `Content-Type` and `Content-Length` and `If-None-Match: *`.
     R2 holds them because the URL signs them; the Worker URL holds the same rules itself (token
     hash, type, length, expiry, and write-once as ONE conditional put, so two concurrent `PUT`s
     cannot both land). Another type, size or a second write is refused. The Worker URL is also
     spent once the upload is confirmed (403), even if the confirmed file was deleted since.
  3. `POST /api/uploads/:id/confirm` resolves the row's target and bucket — a target since
     uninstalled is 400 `unknown_upload_target`, a bucket since unbound 503, both leaving the row
     unclaimed — then claims the row (compare-and-set on `confirmed_at`), `head`s the
     object and refuses a size or type other than the one declared (400 `upload_mismatch`, object
     deleted). It then runs the target's `confirm`, whose answer it returns: a `files` row (201), or
     a document (201, or 200 `deduplicated: true` — dedupe can only be decided here, once the bytes
     exist). Every target's `confirm` asks its permission again (`guardPermission`, 403), and
     `documents` asks its visibility again too (`resolveRequestedVisibility`: 403 `group_not_yours`
     for a group the person has left since prepare); a refusal deletes the object.

  The rules around the steps:
  - Another tenant's or another person's upload id is a 404, as is a second confirm.
  - Past the URL's expiry plus a 15-minute grace, confirm is 410 `upload_expired`.
  - A failed confirm un-claims the row, so the nightly `prunePendingUploads` (`0 4 * * *`) still
    deletes the object of an upload nobody confirmed. For a CONFIRMED core upload (`avatars`,
    `uploads`, `documents`) it also deletes the object when no `files` row records the key — a
    file deleted since and written again through its still-live R2 URL. A confirmed row waits until
    its claim is past the grace too, so a running confirm is never pruned under.
  - `pending_uploads.user_id` is `set null` when the person is deleted: the row outlives them, can
    be neither `PUT` nor confirmed, and the prune deletes its object.
  - The targets are the core `avatars`, `uploads` (kit-core's unit) and `documents` (kit-ai's,
    `packages/kit-ai/src/knowledge/documents/internal/upload-target.ts`), plus each plugin's or domain's `uploadTargets` (§16), composed
    in unit order by `uploadTargets(units)` over the request's `unitsOf(c)`.
  - Signing needs `R2_ACCOUNT_ID`, `FILES_BUCKET_NAME` (vars) and an R2 API token's
    `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` (secrets), plus a CORS rule on the bucket. Provision
    writes the vars and the CORS rule (`docs/DEPLOY.md`). Under `DATA_JURISDICTION` the URL is
    the jurisdiction's endpoint (`<account>.<jurisdiction>.r2.cloudflarestorage.com`), where the
    buckets were created.
  - Without the key pair the bytes pass through the Worker, so a deployed target is capped at
    `MAX_WORKER_UPLOAD_BYTES` (10 MB; a larger file is 413 with `details.directUploads: false`).
    `development` takes the target's own `maxBytes`, so local dev needs no R2 credentials.
  - **A route that takes the bytes itself gets the 1 MB cap.** A plugin's own multipart route
    (`parseBody()` / `formData()`) is held to the host's 1 MB body limit: a file above 1 MB is a
    413, whatever the route's own `bodyLimit` says; its file belongs in an upload target (§16).
    `pnpm plugin check` warns about such a route.
- **`/api/files`**: files arrive through the `avatars` / `uploads` targets (avatars allowlist
  images); tenant-scoped read (another
  tenant's file is 404) with ETag/304; **only allowlisted types render inline, everything else is
  an attachment**. Uploaders can delete their own files, admins any. A document-owned file is 409
  `owned_by_document` to a reader its document admits, and the same 404 as no file to one it is
  hidden from (on DELETE as on GET, so a refusal never confirms the file exists). Every one of those decisions — and the inline/attachment and framing
  choice — is `packages/kit-core/src/files/files.ts` (`openFile`, `deleteFile`); the route only applies its answer.
  kit-core never names the documents table: the upload target named by a file's `scope` may carry
  an `owner` (`FileOwner`), and kit-ai's `documents` target does; a unit's own target may too
  (`PluginUploadTarget.owner`, §16), its rows then carrying the target's id as their `scope`
  (`StoredFileScope`: a kit scope or `<unit>.<name>`, a TypeScript type over the plain `text`
  column, no migration). A scope no installed unit claims
  (an original left after knowledge was removed) reads as 404 and deletes by the ordinary rules.
- **Framing is opt-in per response**: only a route that proved the type (`isEmbeddableMimeType`, PDF)
  sets `embeddable`, which relaxes `DENY` to `SAMEORIGIN` for that one response. It is set before
  the 304 early return. Never use a path allowlist for this. A plugin route reaches the same flag
  through `ctx.embeddable(contentType)` (§16), which applies the same `isEmbeddableMimeType` test
  and also lets a raster image (`EMBEDDABLE_IMAGE_MIME_TYPES`, never SVG) be framed.
- A missing `FILES` binding is 503 `storage_not_configured`. `tenant.purge` pages through the
  tenant prefix and is idempotent.

**Known gaps:** `avatarUrl` is global but the object is tenant-scoped (initials fallback elsewhere);
re-uploads leave the old object; no listing endpoint or quotas; unbranded templates. Direct uploads
are a single `PUT`, so 5 GiB is the ceiling (no multipart upload, no resume). Without the R2 key
pair a deployed Worker holds each upload in memory, up to 10 MB. Whether R2
itself enforces the signed `Content-Length` and `If-None-Match` is not tested here (the confirm
`head` is the backstop for the size and type). A document is deduplicated only after its bytes are
stored, then deleted again. A presigned R2 URL is not spent by the confirm: while it lives (10
minutes) it can write the key again once the confirmed object is gone. For a core target the prune
deletes such an object; for a plugin target it does not — the kit cannot tell which of a plugin's
rows records a key, so a plugin deleting a confirmed object inside that window owns the cleanup.

## 7. UI shell

- **Design tokens (D20)**: a DaisyUI theme per app theme in `shared/theme-tokens.css` (read by
  `ui/index.css` and by public-site stylesheets; the kit ships two) and the semantic tokens in a
  `[data-theme]` block per theme of `ui/theme.css`; colour literals live nowhere else, and `contrast.test.ts` checks both files
  against the WCAG floors. In an app a pair below its floor is a printed warning (the palette is
  the app's; a missing token still fails); the kit's own tokens are held to every floor strictly
  in `tests/kit-only/kit-look-pins.test.ts`.
  **The stylesheet is four files**: `ui/index.css` is the app's entry and imports, in this order,
  `../shared/theme-tokens.css` (the brand), `./theme.css` (the tokens) and `./styles/kit.css`
  (the kit's structure and primitives, with its own `@source` lines for the kit's folders and
  the prop-built safelist), then its own `@source` globs for pages, plugins and domains; an app's
  own rule goes at its end and wins over the kit's at equal specificity. The order is forced:
  with the kit's stylesheet before the tokens, shared rules are emitted in another order, and an
  `@import` after a rule is refused. A rebrand edits `theme-tokens.css` and `theme.css`, never
  `kit.css`. Every token the kit reads is in `KIT_TOKENS` (`packages/kit-ui/src/styles/internal/tokens.ts`) with a fallback
  built from DaisyUI's colours; `kit.css` opens with those fallbacks in a zero-specificity
  `:where(:root)` block, so the app's `[data-theme]` blocks always win and a token a theme leaves
  out degrades instead of breaking. kit-ui's own `tests/config/kit-tokens.test.ts` holds the list and the block in step; the
  `kit-tokens` kit check (`packages/kit-testkit/checks/config/kit-tokens.test.ts`) fails a token
  the kit reads that nothing declares and `index.css`'s imports out of order (an app may add its
  own, a font), and warns in an app when `theme.css` leaves a token to its fallback (then holding
  the fallbacks to the contrast floors). The kit's exact import list and its fallbacks under the kit's brand are pinned
  kit-only (`tests/kit-only/kit-look-pins.test.ts`).
  **The themes are the app's**: `apps/web/src/ui/themes.ts` is the list (each theme's `name`,
  the switch's `label`, which are `dark`, which is the `default`), handed to
  `createKitUi({ themes })`; none handed means `KIT_THEMES` (`rocketflare-light`, the default,
  then `rocketflare-dark`). An app may rename them, add a third (high contrast) or ship one.
  `ThemeToggle` reads `useThemes()` and steps through the list (with the kit's two, a light/dark
  toggle; with one, it renders nothing). The no-flash script `public/assets/theme-init.js` cannot
  import, so the list is written onto `index.html`'s `<html>` in dev and at build by
  `uiBuildReport` (the kit's plugin every app's `vite.config.ts` calls, which reads `ui/themes.ts`;
  `applyThemeList`, `@rocketflare/kit-tools/design/theme-list`: `data-theme` the default,
  `data-themes` every name, `data-theme-dark` the theme an OS preferring dark starts on; no line of
  the app's config carries it, so an edited config keeps it), and the build's bundle check reads
  the built page back (`⚠ [kit-check] theme-list` in an app when it carries no list or another;
  a flash, not a broken page), and the
  script and the switch decide the first theme the same way (`initialTheme`): a saved
  `localStorage['theme']` outside the list falls back to the OS preference, and the switch then
  saves a listed name. In an app, `packages/kit-testkit/checks/config/theme-agreement.test.ts` fails only what breaks a theme
  it ships: a listed theme with no DaisyUI theme in `theme-tokens.css` or no block in `theme.css`,
  and a first paint that differs from the switch's; `ui/contrast` and `ui/kit-tokens` check every
  listed theme by name. The kit's own names, and that its four files are the only ones naming them,
  are kit-only (`tests/kit-only/kit-look-pins.test.ts`). The rename, `--colour` and
  `design:docs --adopt-default-look` keep the kit's names; the brand step recolours a theme found
  by its `-light` / `-dark` suffix, so a third theme is recoloured by hand.
  The default look is ember: a warm rust hue (35) with quiet neutrals, IBM Plex Sans, and the
  logo's gold as the flare. It is a tinted shell on ONE hue at low chroma, a default any brand
  recolours from that one hue: every hued colour is a literal `oklch(L C 35)` — the tinted canvas
  (`--surface-app`), near-white panels, a warm charcoal ink, the primary, the side rail (`--rail-surface`, `-text`, `-text-muted`, `-hover`, `-active`,
  `-active-text`, `-focus-ring`), five chart series (`--series-1…5`, for categories; a state uses
  the state colours) and `--selection-surface`. The state colours are hex and `--flare` (the logo's
  gold: the sign-in drawing's flame, never text or a state) keeps its own hue, so a rebrand that turns
  the hue (`applyHue` in `packages/kit-tools/src/design/brand.mjs`: the rename's `--colour`, brand.css
  `--brand-hue`) keeps every lightness, and with it the contrast floors. Shape is in `@theme`
  (`--radius-control` 8px, `--radius-panel` 14px, `--radius-popover` 12px → `rounded-control`
  …); depth is `--shadow-panel` / `--shadow-popover`, light only, a shadow or a border and never
  both, while dark raises a surface by lightness. Fonts are self-hosted `@fontsource-variable`
  packages imported in `ui/main.tsx` (IBM Plex Sans, JetBrains Mono for code); `--font-heading`
  (default `var(--font-sans)`) is the face of h1–h3 alone — page and section titles, the sign-in
  heading — so a brand can set a heading serif without touching the body. Density is
  comfortable; `data-density="compact"` on the root tightens it. Tailwind scanning is
  `source(none)` + explicit `@source` lines. A plugin's pages get the `../plugins/**/ui/**` line, a plugin package's
  UI half (`packages/plugin-<id>/src/ui/`) the `packages/plugin-*/src/ui/**` line,
  every app domain's the `../*/ui/**` line (so a new domain needs no edit), and precompiled
  dependency CSS gets none; the dev server, which also reloads the Worker, skips only what neither
  half reads (`devWatchIgnored`, `packages/kit-tools/src/setup/dev-worker.mjs`), and
  `packages/kit-testkit/checks/config/ui-sources.test.ts` holds both. The floors and pairs live in
  `packages/kit-tools/src/design/internal/contrast.mjs` — text on every surface, the semantic fills, and the shell's
  `SHELL_PAIRS` (rail text on the rail and its hover and active fills, the rail focus ring, each
  series ≥3:1 on a panel, ink on the selection and the active row, the flare on the rail) —
  which the test and the design pages share.
- **Pages are layout and choices.** A file under `ui/pages/` holds route params, layout, copy and
  which blocks to use; what a rewritten page would still want lives beside it: server calls and
  their state in `packages/kit-ui/src/hooks/` (`useSignIn`, `useOAuthConsent`, `useMemberAccess`,
  `useShareableGroups`, `useLiveRun`, `useMayAnswer`…), pure rules and models beside the component that serves them, or in kit-ui's `display/`
  (`member-access.ts`, `knowledge-search.ts`, `home-runs.ts`, `format.ts`…), reusable blocks in
  `packages/kit-ui/src/components/` (`components/agents/` — the run timeline, the action panel, the schema form
  builders, the runs table, the run modal; `components/documents/` — the add forms;
  `components/chat/ChatStatsPanel`). A block never imports a page; a page passes it what is the app's
  to choose. The forms registry (`pages/agents/forms`) and the outputs registry stay in pages, as
  app-owned choices: each page that opens `RunAgentModal` passes it the app's `formFor`, which
  `createFormFor` (`components/agents/forms/registry.ts`) builds over the registered forms.
- **The UI assembly** is `ui/kit.ts`, the browser twin of `src/kit.ts`: `createKitUi({ units, nav,
  quickLinks, settings })` (`packages/kit-ui/src/kit-ui.tsx`) over the app's units (`units/ui.ts`), its nav
  (`ui/nav.ts`: groups of `KIT_NAV` items, picked by id, `packages/kit-ui/src/navigation/kit-nav.ts`), the Home quick links
  (`pages/home-links.ts`) and the core settings tabs with their guard (`pages/settings/tabs.ts`).
  It ANDs each unit's `{ domain }` into its doors and composes the nav with the units' groups.
  `App.tsx` mounts it outermost (`KitUiProvider`); the kit's chrome reads it with `useKitUi()`
  (`SideNav`, `Home`, `SettingsLayout`, `useNavigationEntries`, `useUiExtensions`), which throws
  `KitUiMissingError` with no provider; `useBrand()` falls back to a neutral brand (the name
  `App`, no mark, no drawing), so a leaf rendered alone never throws. `shell: { sideNav: false }`
  drops the side nav (and its drawer and menu button) at every width, for an app that draws its own
  nav in the top bar (`Layout`'s `headerCenter`), and moves `sidebarFooter` into the top bar before
  `headerEnd` from `md` up; none given, the shell is the kit's. A kit page's
  route guard is the const its `KIT_NAV` item carries (`CHAT_GUARD`, `SETTINGS_GUARD`…), so a link
  never points at a page its reader cannot open. A copy edits its nav in `ui/nav.ts` (order, groups,
  dropping an item) and adds pages in `App.tsx`; tests mount the app's assembly through
  `renderWithProviders`, or `testKitUi()` (`@testkit/integration`) for a block on its own.
- **Sign-in page**: a split screen — the form on the left (dev quick-login below it, marked as
  development-only), a rail-toned panel on the right that collapses on a narrow screen. The panel
  shows the app's drawing, `ui/brand/LoginArt.tsx` (the kit's: the rocket as tonal linework
  coloured from the rail and flare tokens by the `.login-art` rules at the end of `ui/index.css`),
  so it follows a new hue until someone replaces it; `LOGIN_PANEL_ART = "type"` switches to
  a type-only panel of the app's name and tagline, and `"none"` drops the panel at every width,
  leaving the form alone and centred (the choice for an app with no artwork of its own).
- **The sign-in frame is the app's to replace**: the nine pages outside the shell (sign-in, the
  magic-link pages, invitation, CLI and MCP consent, organisation picker, pending, no access)
  each render through kit-ui's `AuthCard`, which draws `brand.AuthFrame` when the brand has one
  (`ComponentType<AuthCardProps>`: the page's content, `width`, `footer`, and `split` on the
  sign-in page), else the kit's `KitAuthFrame`. A replacement may draw `KitAuthFrame` inside its
  own, or rebuild its header from the public `@rocketflare/kit-ui/hooks/useAppInfo` (the
  deployment's name, tagline and panel art) and `@rocketflare/kit-ui/components/shell/ThemeToggle`.
  The pages stay the kit's; the frame is set once in `ui/brand/index.ts`.
  `brand.authHeaderTagline: true` puts the tagline beside the name in the kit frame's header, and
  `brand.AuthBrand` (`ComponentType<{ name, size }>`, `size` `split` on the sign-in page, else
  `card`) draws that header's mark and name in the brand's own type, the frame staying the kit's.
- **The side nav's brand row is the app's to replace too**: `brand.NavBrand`
  (`ComponentType<{ collapsed, name }>`) renders inside the row's link in place of `LogoMark` and
  the name, told whether the rail is collapsed (a mark with another drawing for the rail) and
  handed the app's name. The link keeps that name as its accessible label, so the row may render
  no text (a logo that already spells the name). Unset, the kit's row.
- **Branding is deployment configuration** (`@rocketflare/kit-contracts/branding`): the name, the sign-in
  tagline, the panel art and the mark are `[vars]` — `APP_NAME`, `APP_TAGLINE`, `LOGIN_PANEL_ART`
  (`rocket|type|none`), `APP_LOGO_URL`, `APP_FAVICON_URL` — read through `loadConfig` and served by the
  public `GET /api/health` (`name`, `tagline`, `loginPanelArt`, `logoUrl`, `faviconUrl`), the request
  the page already makes for the version. One build serves deployments that differ in all five,
  and changing one is a `[vars]` edit and a deploy, never a code edit. An unset var is absent from
  the answer and the page falls back to the app's brand: `src/brand.ts` (plain data: `name`,
  `tagline`, `devAccountDomain` and `slug`, written by the rename) and `ui/brand/` (`BrandMark`, `LoginArt`
  and the panel's default art, `rocket`), handed to the kit as `createKitUi({ brand })` and read
  with `useBrand()`; then `public/favicon.svg`. The kit's UI names no brand value: `LogoMark` draws
  the configured logo or `brand.Mark`, `AuthCard` draws `brand.LoginArt` for `rocket` (nothing
  when the brand has none), `useAppInfo` falls back field by field. A copy rebrands in those two
  places, never in a kit component. A logo or favicon is an
  `https://` URL or a root-relative path into the app's own static assets (`/brand/logo.svg` is
  `brand/logo.svg` under `apps/web/src/ui/public/`); anything else stops the Worker at `loadConfig`, and the page
  drops a value the same schema refuses. `LogoMark` renders the configured logo as an `<img>` and
  returns to the bundled mark if it fails to load (and draws the bundled mark until `/api/health`
  answers): `pnpm preflight` warns when a toml sets `APP_LOGO_URL` while the bundled mark,
  `logo.svg` or `favicon.svg` are still the kit's placeholder rocket. That `<img>`, and never the bundled mark,
  carries `data-brand-logo`: the stable hook an app styles its logo by, with a plain rule in
  `shared/theme-tokens.css` (`[data-brand-logo] { border-radius: 22%; }` for a JPEG on a filled
  square; a ring, padding or `object-fit` the same way; `[data-theme$="-dark"] [data-brand-logo]`
  for a per-theme `filter`). An unlayered rule wins over the component's utility classes, and the
  size stays the caller's `className`. `BrandFavicon` (mounted once in `App`) points
  `<link rel="icon">` at the configured favicon once it has loaded as an image, so a wrong URL
  leaves the bundled icon in place. The tagline is neutral in the kit; the rename
  sets `APP_TAGLINE` in both tomls from `docs/design/design.json` `app.tagline`. The tab title
  and the meta description are the one part set at build, not at run time: the Vite build
  (`pageIdentityPlugin` in `vite.config.ts`, `packages/kit-tools/src/design/page-identity.mjs`) fills `index.html`'s
  `<title>` from `APP_NAME` and its description from `APP_TAGLINE` (the name when there is no
  tagline), read from `[vars]` in `wrangler.toml`. So the first paint, a bookmark and a link
  preview carry the name with no request and no Worker in front of the page, and changing the
  name is one `[vars]` edit and `pnpm run deploy`, which builds. What is written in `index.html`
  is only what shows when the toml sets no `APP_NAME`; the build fails on a page with no
  `<title>`, and leaves a page with no description element without one. `theme-color` is a
  colour, so it belongs to the build-time brand (`--apply-brand` writes it). Known gaps: until
  `/api/health` answers, the page shows the bundled name, mark and tab icon; the tab title and
  description come from `wrangler.toml` for every build, so a staging toml with another
  `APP_NAME` or `APP_TAGLINE` still gets production's, a `.dev.vars` override does not reach
  them, and neither does a change made without a build (`wrangler deploy --var`, the
  dashboard), which moves the name on the page and leaves the tab's; a
  configured logo is one image for
  both themes (a dark-theme rule on the hook can filter it, not swap it); the logo's styling is
  compiled in, so deployments of one build share it — a per-deployment `APP_LOGO_STYLE` was
  weighed and left out, because a copy has one brand and the setting needs a CSS allowlist that
  still could not carry a per-theme rule; colours and type
  remain a build-time brand (`docs/design/brand.css`), because their contrast is checked at
  build.
- **Home sections**: Home is an operational dashboard laid out from `pages/home-sections.ts`, a
  registry of `{ id, placement: 'lead'|'main'|'aside', order, guard?, Component }`. A feature owns
  its own section — the chat composer (`lead`), recent agent runs, recent documents — as one entry
  pointing at a lazily imported component in its own directory, and the file is listed in each
  feature surface's `registries`, so deleting a feature deletes its area. Core owns Team, AI spend
  and Activity (`pages/home/`); Team counts the team (owners, admins, members) and names a support
  membership apart ("· 1 support visitor", `team.support`), because People lists it. One request, `GET /api/home/summary` (`@rocketflare/kit-contracts/home`),
  feeds every section; each renders nothing when its part is `null`. On the server, core answers
  Team and Activity; chat, agents, knowledge and AI spend are each a unit's `homeSections` part
  (chat: `kit:chat`'s; knowledge: `kit:knowledge`'s; spend: the base AI unit's,
  `packages/kit-ai/src/spend/home-spend.ts`), so `packages/kit-core/src/home/home.ts` reads no feature's
  tables. A plugin does not edit the
  registry: it contributes `UiPlugin.homeCards`. The hand-rolled SVG primitives the sections use
  are in `components/shared/`: `RunsChart` (bars over days, stacked by status), `TrendLine` (only
  beside a number that moves) and `AvatarStack`, token-coloured, no chart library.
- **Provenance**: one treatment for "where this came from" — `components/shared/Provenance.tsx`,
  `<Provenance sources work? layout="list"|"inline" />`, with the builders `sourceFromCard`,
  `sourceFromCitation` and `sourceFromFact` and the pieces `ProvenanceLink` / `ProvenanceQuote`.
  Chat answers (`ChatBubble`), `Markdown` document links (`DocumentLink` renders through
  `ProvenanceLink`), agent outputs (`hooks/useCitationSources.ts`), the run timeline's
  tool results and Knowledge facts all use it. A plugin imports it from `@rocketflare/kit-sdk/ui-kit`.
- **Design pages** (`pnpm design:docs`, `packages/kit-tools/bin/design-docs.mjs`): renders `docs/design/*.md` (a
  numeric prefix orders them; the first is `index.html`) and inlines `docs/design/diagrams/*.svg`
  into `docs/design/html/`: static HTML pages in the app's own tokens, light and dark, committed
  with the design. `/rf-design` writes the markdown and runs it. The markdown is untrusted: the
  renderer (`packages/kit-tools/src/design/markdown-lite.mjs`) knows a fixed subset and escapes everything else, and an
  SVG is re-serialised through an allowlist (`packages/kit-tools/src/design/svg-sanitize.mjs`). A brand being tried
  goes in `docs/design/brand.css`, written in the token files' own block shapes (`@theme`,
  `@plugin "daisyui/theme"`, `[data-theme]`, matched by the `-light`/`-dark` suffix) and holding
  only what it changes. `packages/kit-tools/src/design/brand.mjs` layers it per property over `theme-tokens.css`
  and `theme.css`: the pages' stylesheet, `--contrast` (the gate's floors, pairs below them printed per
  theme; warnings and exit 0 in an app, exit 1 in the kit repository) and `--apply-brand` (writes each property into whichever file defines it, plus
  `<meta name="theme-color">`) all read that one result, and each warns about a derived tone
  (`--focus-ring`, `--surface-active`, `--tone-*`, `--rail-active`, `--rail-focus-ring`,
  `--selection-surface`) that a changed colour left at the kit's value. A brand may set any token
  either file defines — colours, rail, series, depth, and in `@theme` fonts and radii — and
  `@theme { --brand-hue: <deg|colour>; }` turns the whole palette first. `--adopt-default-look`
  (only when asked: an upgrade never restyles) takes the kit release's default token files —
  from the upgrade's mirror `.upgrade/kit.git` at `.rocketflare.json` `kit.commit`, or
  `--from <kit checkout>` — translated into the copy's names: `theme-tokens.css` whole, the
  `[data-theme]` blocks of `theme.css` (anything else in it untouched), `theme-color`; a token of the app's
  own the defaults lack is kept, and so is everything of the app's in `theme-tokens.css` outside
  the token blocks (a `[data-brand-logo]` rule, an `@media` block, its `:root` logo colours, each
  printed as `kept …`); then brand.css on top (`adoptDefaultLook`). An app keeping its OWN look
  runs `--add-missing-tokens` instead (same `--from` / `--kit-ref`): it writes each token the
  release's look defines and the app's blocks lack, into the block the kit keeps it in, and
  changes no token the app has (`addMissingTokens`). Each value is derived from the app's
  palette: a token the kit holds equal to one of the app's (`--rail-active` is the primary,
  `--radius-control` is `--radius-field`) takes the app's value; a colour keeps the kit's
  lightness, chroma and hue offset from its nearest colour the app also has; `--flare` keeps its
  own hue; a shadow is turned to the app's hue; a face in `--font-sans`/`--font-mono` is left
  out. Each added colour's lightness is then nudged until every `contrastPairs()` pair it is in
  passes, each printed as `added …`; a pair that cannot pass (against a token of the app's that
  already fails) means exit 1 and nothing written. `--adopt-default-look`, `--add-missing-tokens`
  and `--apply-brand` then warn about each face `@theme` names that nothing loads — not imported
  in `ui/main.tsx` or not in `apps/web/package.json`, and no `@font-face` (in the tokens,
  `ui/index.css`, where an app self-hosts its own face, or `ui/theme.css`) or stylesheet link in
  `ui/index.html` for it (`fontLoadingInputs` names the files read) — with the import and the
  `pnpm --filter ./apps/web add <pkg>@<version>` to run, the version read from the kit's own
  `package.json` (`fontLoading`); they never write either file. The script works on
  `--root <dir>`, else the checkout it sits in, so a newer kit's script runs on a copy
  whose own is older as `node <kit>/packages/kit-tools/bin/design-docs.mjs --root <copy> --from <kit> …`; run
  from inside another checkout without `--root` it exits 2 naming the flag, and a `--from` that
  is the checkout being worked on is refused. `/rf-design` also
  writes `docs/design/DESIGN.md`, the visual system in one page, which `.claude/rules/kit/ui.md` sends
  agents to before they build a screen.
  `--check` exits 1 when the pages are stale. The output is deterministic, and a rebuild deletes only
  pages carrying the generator's meta tag. The script is not kit-only, so it ships in every copy.
- **Providers**: RoutePreload → ErrorBoundary → QueryClient → Auth → Ability → WebSocket → Router.
  A global 401 clears the cache and redirects to `/login?returnUrl=`.
- **A page's code loads early** (kit-ui's `navigation/route-preload.tsx`). `App.tsx` declares each
  lazy page with `lazyPage(() => import(...))`, which keeps its loader, and writes its routes once,
  as values (`APP_ROUTES`, and `SHELL_ROUTES` for the shell's nested `<Routes>`) that both its
  `<Routes>` and `RoutePreloadProvider` read: the provider derives its table from them
  (`createRoutesFromChildren`), each route's preload being the first `lazyPage` in its element, so a
  page inside its guard is found. A unit's route given as `load: () => import(...)`
  (`PluginRoute`) renders as a `lazyPage` (`routePageOf`) and preloads like a kit page; one given as
  `Component: lazy(...)` ranks but loads only when it renders. As it first renders,
  above `AuthProvider`, the provider matches the address against the table with React Router's own
  ranking and starts that page's import, so a deep link or a refresh loads the page's chunk
  alongside the session request rather than after it; a side nav link starts its page's import on
  `pointerenter` or `focus`, once per path. A page whose module is in renders it directly, never
  through `lazy()`: a `lazy()` over a settled promise still suspends once, and outside a transition
  React then commits the fallback and holds the page behind its reveal throttle (about 300 ms,
  measured). A load that fails is forgotten, so the page's own load tries again and reports the
  error as before (the error boundary; a chunk a deploy removed reloads once).
- **The start-up ceilings** (`uiBuildReport({ startUp, views })` in `vite.config.ts`) are a
  tripwire for an accident, a whole library landing in start-up, and only warn; the kit's are
  500 000 gzip bytes for start-up and 65 000 for Home's lazy sections. What holds the bundle's
  shape is the structural checks in `check-ui-bundle.mjs` (heavy libraries out of every start-up
  file, the kit's list and the app's `uiBuildReport({ eagerForbidden })`; one
  copy of each shared library, chunk discipline).
- **Guards**: one `RequireGuard` primitive; nav items use the same guard as their page. A guard
  list is AND, `{ any: [...] }` is OR; `RequireGuard`'s `fallback` replaces the redirect for a
  reader who fails it.
  `/login?as=` dev sign-in only works when the server reports `devLogin` and the email is a seeded
  account — one of `brandDevAccounts(BRAND)` (`devAccounts(domain, extra)`,
  `packages/kit-ui/src/components/identity/dev-accounts.ts`) over the app's `devAccountDomain` and
  `devAccountsExtra` (`src/brand.ts`): the assembly builds the list for the quick-login buttons
  (`useKitUi().devAccounts`) and the seed's entry hands the same call to `pnpm seed`, so the two
  cannot drift. The three tenant accounts are `@example.test`; the global admin is
  `admin@<devAccountDomain>` (`admin@rocketflare.local` in the kit, the copy's `--domain` after the
  rename). A role the app adds (`APP_ROLES`) gets its account from `devAccountsExtra`, listed after
  the three (`{ email, name, role }`, a tenant role and an address of its own, or the list throws).
- **Role labels**: a role reaches the screen through `useRoleLabel()` / `RoleBadge`, which read
  the app's role contracts (`useContracts().roles`: the built-in four and every role in
  `APP_ROLES`, with its label and tone) — badges, pickers, menus, the quick-login buttons
  (`useRoleLabel`, over `roleLabelIn`). The stored keys never change. The built-in
  roles' labels are the kit's; an app whose people say "Manager" has no setting for it yet
  (`docs/ROLES.md`, Known gaps).
- **Data**: `api-client.ts` parses with shared schemas, there is one hook file per resource, and
  every kit hook builds its request from its route's contract and parses with its answer (`callRoute` / `routeUrl`,
  `packages/kit-ui/src/api/route-call.ts`), so it writes no path; the two AG-UI stream clients take their URL,
  method and terminal events from the stream's contract. Keys come from `queryKeys` (the kit's) or the unit's own; the app's UI assembly merges the kit's,
  the app's own (`createKitUi({ queryKeys })`) and every unit's into `kitUi.queryKeys` and refuses a
  root two of them declare, at start. zustand holds only websocket state. Detail: `.claude/rules/kit/ui.md`.
- **The shell on a phone (`Layout`)**: below `lg` the side nav is a drawer that opens under the
  56 px top bar, so the menu button stays in reach and toggles it; its label ("Open navigation" /
  "Close navigation") and `aria-expanded` follow the drawer. The state is the `#drawer-toggle`
  checkbox, kept for apps and plugins that drive it (one that sets `checked` dispatches `change`,
  which is how the shell hears of it). `Layout` closes the drawer on every change of route,
  whatever navigated, so the bar's controls stay live while it is open; a side-nav entry that
  opens a level navigates with router state that keeps it open. Below `lg` the top bar draws the
  brand (`LogoMark` and the name, a link home) and `SideNav` drops its own brand row; while
  `headerStart` renders something the brand shows beside it as `brandBesideHeaderStart` says:
  `from-sm` (the default, so on a phone the row is the switcher's), `always` or `never`. Where the
  top bar's brand gives way, the drawer shows its brand row again (`kit.css`), so the brand is
  never in neither place. On a
  coarse pointer every header control, the user menu's rows, `ConfirmModal`'s buttons and the
  breadcrumb links take a 44 px target (`pointer-coarse:min-h-11`, or `kit.css`'s `.touch-target`,
  which grows the hit area and leaves the look), the environment badge is its icon alone below
  `sm`, and the organisation switcher shrinks and truncates first: the header fits a 360 px row.
- **Deploy skew**: Workers Static Assets serve only the current deploy's files, so a tab left
  open across a deploy fails on its next lazy page (its chunk's hash is gone). One build has one
  id (kit-tools' `buildIdentity()` in `vite.config.ts`, `<time>-<sha>` or `RF_BUILD_ID`; `dev`
  under `vite`, which turns all of this off): the Worker answers it in `X-App-Build` on every
  `/api/*` response (kit-core's `appBuildHeader`) and as `/api/health`'s `build`, and
  `index.html` carries it as `<meta name="rf-build">` (never in a JavaScript chunk, so a build
  alone moves no chunk's hash). kit-ui's `api/app-version.ts` compares: `api-client` reads the
  header on every answer, and `/api/health` is asked when the realtime socket closes for a deploy
  and when the tab comes back into view (at most every 30 s). A newer build marks the tab stale:
  `Layout` shows `UpdateBanner` (a thin bar in the brand colour above the top bar: "An update to
  the app is ready" and a Refresh button) and `NavigationBridge` turns the next in-app navigation into a full page load. A chunk that will not load (Vite's
  `vite:preloadError`, or the error a lazy import throws) reloads the page once; a second within
  10 s (a session-storage guard) does not, and the `ErrorBoundary` says a new version of the app
  is available, with a Reload button, in place of "Something went wrong". A domain or plugin that
  renders its own shell in place of `Layout` mounts `UpdateBanner` above its top bar, or reads
  `useAppStale()`: both from `@rocketflare/kit-sdk/ui-kit`. Its test marks the tab stale with
  `markAppStale(serverBuild?)` and puts it back with `resetAppVersion()` (`@testkit/integration`,
  or `@rocketflare/kit-testkit/fixtures/ui`; `resetKitUiState` resets it too), never kit-ui's
  store, which the units kit check refuses from a domain.

**Known gaps:** a stale tab reloads only where it could not go on (a missing chunk) or at a
navigation, never on a timer, so what someone has typed is not lost by surprise; a form left open
across a deploy stays on the old build until then, and an old UI's call to a route the new API
changed fails as any error does. A chunk that fails twice within the guard window shows the
new-version fallback rather than reloading again. A unit's route given as `Component: lazy(...)` (rather than `load`) gives no loader, so its page loads only when it renders; no per-route data prefetch (a page's queries start when it renders); no "system" theme or cross-tab sync; the theme switch is
one button stepping through the list, never a menu (an app with many themes draws its own from
`useThemes()`); the brand step (`brand.css`, `--colour`) recolours only a `-light` and a `-dark`
theme; a plugin's `end`
header items can still push a 360 px top bar past the edge (the kit's own controls fit); a
`checked` set on `#drawer-toggle` without a `change` event leaves the menu button's label stale
until the next render; every dev account is
seeded into the one main tenant (an app wanting a second tenant's owner seeds that tenant itself);
only the global admin's address follows `devAccountDomain` (the three tenant accounts stay
`@example.test`), and changing the domain after a seed leaves the old global admin in the database
with no button until the next seed; the CLI prints raw role keys, not labels. The rendered design's markdown has no raw HTML,
footnotes, task lists or reference-style links. It inlines only SVGs under `docs/design/diagrams/`,
and a brand font is linked from Google Fonts whenever it is not a known system font, without
checking that Google serves it. A hue turn keeps lightness, not WCAG luminance: the light
`--color-primary` on `--surface-active` falls just under 4.5:1 for hues near 165–210 (cyan), which
the contrast check reports (`--contrast`, and the app's tests: a warning in an app, a failure in
the kit repository) and a brand.css nudge fixes. `--adopt-default-look` never ports the new
look's components (they arrive with the upgrade's patch) and never writes a font import or
dependency: it names them, and a family outside `@fontsource` gets a guessed package name.
`--add-missing-tokens` derives a value by its nearest colour, so a token with no near relative in
the app's palette can land somewhere the eye would not pick; the contrast floors hold, the taste
is the app's to tune.

## 8. Analytics

**The `analytics` PLUGIN, opt-in (D31).** `plugins/analytics` in
`rocketflare-dev/rocketflare-plugins`; `defaultPlugins` is empty, so a fresh clone has no
dashboards until `/rf-plugin add analytics` (SETUP.md §2.7). It is one of several published
plugins: `pnpm plugin list --available` lists them all, live (§16), and
https://rocketflare.dev/plugins is the page for browsing. Once installed, its docs are its own
`CLAUDE.md` files. drizzle-cube cubes scope every `sql()` by tenant, dashboards are jsonb `DashboardConfig`s
restrictable to groups, fact tables rebuild on the `:15` cron, and its cube-isolation test is
mandatory. The kit core knows nothing about drizzle-cube, and other plugins extend it through
`analyticsExtensions({...})`. The kit's CI installs it as a canary (`.github/ci-plugins.json`), so a
kit change that breaks it fails on the kit's pull request.

The kit still owns `activity_events`, the catch-all and `run_worker_first` files its
prefixes must be added to, and the visibility registry it registers into.

**Known gaps (kit side):** `activity_events` has no retention; nothing proves a plugin's cron reached
the tomls beyond parity between the two files; fact refresh/check need a running server and CLI;
opting in is a manual `plugin add` — the bootstrap has no flag for it.

## 9. AI layer

Server: the `kit-ai` and `kit-agents` packages (read their `README.md`), `packages/kit-ai/src/prompts/internal/registry.ts`,
`packages/kit-platform-cloudflare/src/agent-run.ts`. Contracts: `packages/shared/src/ai/*`. Rules: `.claude/rules/kit/api.md`
§ AI services.

- **Three units, chat and knowledge removable**: kit-ai registers as `kit:ai` (the base: models,
  prompts, spend, autonomy limits, the spend part of Home), `kit:chat` (`conversations`,
  `messages`, the `chat.compact` job, the chat Home part and prompts) and `kit:knowledge` (the six
  knowledge tables, the `document.*` and `knowledge.extract` jobs, the `documents` upload target and
  visibility resource, the knowledge Home part, tools and prompts, the re-embed after an embeddings
  change through the `onEmbeddingsModelChanged` unit hook), each a line in `apps/web/src/kit.ts`
  with its own schema slice and relation parts. Both depend on `kit:ai`; nothing depends on them.
  `pnpm examples remove feature-chat|feature-knowledge` removes one whole (the unit line, the
  schema line, mounts, pages, nav, Home, the `docs`/`facts` CLI commands), and the migration it
  names drops only its tables; the examples that ingest or search (`example-hr`, `example-sales`,
  the summarize, research and triage agents) go with knowledge. Without `kit:knowledge`, chat, agents and MCP
  are offered no knowledge tool and the plugin API's knowledge writes answer 503
  `knowledge_not_installed`; without `kit:chat`, feedback, eval export and traces answer a message
  id with a 404. A queued job whose unit is gone is acknowledged without running. The app types
  its database against every kit-ai table (`env.ts`) and hands openers `registeredSchema`, so the
  kit compiles whichever units are listed. The `--demo` seed writes conversations and documents
  only when their units are composed, and the app's own tests read the composed units
  (`@rocketflare/kit-testkit/fixtures/composition`), so a copy without either passes them.
  **Known gaps:** the database type keeps every kit-ai table after a removal (`env.ts`: the
  kit's own code reads them), so app code's `db.query.<table>` on a removed table compiles and fails
  when run (a table imported from `@/db/schema` fails to compile; the recipe's steps say so); the
  `AI` binding stays typed with `[ai]` removed (`platform.ai` is then null); the closed contract sets stay whole
  (the job types, the `Conversation`/`Document` subjects, the `knowledge-facts`/`knowledge-context`
  flags, the `documents` upload target id); `files` rows of scope `documents` outlive their table;
  `kit-agents` is not removable.
- **One resolver (D17)**: `resolveChat` / `resolveEmbeddings` are the only readers of `ai_configs`
  / `agent_models` and the only place credentials are decrypted. Chat order: per-agent assignment →
  tenant default → platform `ANTHROPIC_API_KEY` → **Workers AI `glm-4.7-flash` via `[ai]`** → 503
  `ai_not_configured`. The platform key answers with `platformChatModel(cfg)`: the optional
  `AI_PLATFORM_CHAT_MODEL` var (a `[vars]` entry; blank is unset; a value must be a Claude model id
  `MODEL_PRICES.anthropic` prices, or config loading fails naming the key), else
  `DEFAULT_MODELS.anthropic`. The same reader seeds the provider catalogue's Anthropic
  `defaultModel`, so Settings → AI offers it first. **A unit's prompt may choose its platform
  model**: a `prompts` entry is a `UnitPromptDefinition`, whose server-only `platformModel?:
  { provider, model }` is the model that prompt runs on when the call falls to the platform tier,
  that tier's provider is the one named, and no assignment names a model (a tenant's own row or an
  `agent_models` assignment always wins; another provider keeps its own model). `ctx.ai.structured`,
  agent runs and replay pass it as `resolveChat`'s `platformModel` (`promptPlatformModel(units,
  key)`; a unit's `streamChat` does not); it never reaches the UI-safe `PromptDefinition`.
  Embeddings order: tenant → Workers AI `bge-m3` (1024-dim) →
  `EMBEDDINGS_API_KEY` → 503. Rerank order (`resolveRerank`, never a 503): tenant `rerank` row
  (a Cohere-style `/rerank` as `openai_compatible`, or `workers_ai`) → Workers AI
  `bge-reranker-base` via `[ai]` → none (search keeps its fused order). Workers AI calls are **billed** to the account; removing `[ai]` from
  both tomls makes the kit zero-spend. The resolver never reads the binding: it takes the
  platform's hosted models (`platform: Pick<Platform, 'ai'>`, REQUIRED, `ai` null without `[ai]`
  or under `DEV_WORKERS_AI=off`), so the Workers AI steps are "when `platform.ai`" (§5).
  Credentials never leave the server (`hasCredential`), and a
  stored key stays with the provider and normalised base URL it was entered for: changing either
  needs the key again. A save decides that on the row it overwrites, read `FOR UPDATE` inside its
  transaction, so of two concurrent saves the second decides on what the first wrote; every
  error is normalised to `AiError` with secrets redacted. **A cost cap holds priced models
  only**: a cap counts priced `ai_usage` rows, so while one applies (any of
  `CHAT_TENANT_DAILY_COST_USD`, `CHAT_USER_DAILY_COST_USD`, `AGENT_TENANT_DAILY_COST_USD`,
  `KNOWLEDGE_TENANT_DAILY_COST_USD`, or a unit's own `budget.dailyCostUsd` for its `streamChat` and
  `ctx.ai.structured`) `resolveChat` refuses a model the deployment pays for (the platform key, the
  Workers AI binding, a tenant's `workers_ai` row) that the price table cannot cost: 503
  `ai_not_configured`, `details.reason: 'unpriced_model'`, before any call. Every caller shares it
  (chat, compaction, a unit's chat and structured calls, the knowledge jobs, agent runs).
  `PUT /api/ai/agent-models/:promptKey` refuses to pin such a model (400 `validation_failed` on
  `model`). A tenant's own key is its own spend and is never refused.
- **Providers**: `anthropic`, `anthropic_compatible`, `openai`, `openai_compatible`, `workers_ai`.
  There is no Vercel AI SDK and no Bedrock (a SigV4 adapter behind `ChatClient` is the extension).
  Workers AI quirks — two response shapes, per-model `tool_choice`/streaming lists, fragmentary tool
  calls, GLM's own `<tool_call>…<arg_key>` markup passed through unparsed, schema-flattening retry —
  are in `packages/kit-ai/src/models/README.md`. The floor model was chosen
  because it can run the *agents*. Defaults: `claude-haiku-5-5`, `gpt-6-luna`.
  Gemini is `openai_compatible` on Google's endpoint; a tool call's `extra_content` (Gemini's thought
  signature) rides the transcript as an opaque `reasoning` block and goes back with the call.
- **Pickers are frontier-class, and never validation.** Each provider's picker lists frontier-class
  models only; a stored config naming one that left the list keeps working, stays priced and
  selectable. Settings → AI marks it on the config's row and in the form (`modelNotice` in
  `@rocketflare/kit-contracts/ai/config`): "not offered", or, from the vendor retirements in
  `MODEL_RETIREMENTS`, "retires <date>" before the vendor's date and "retired" after it (calls then
  fail), with the vendor's replacement.
- **The request body is per MODEL, not per provider** (`shared/src/ai/models.ts`). Claude 4.5 and
  earlier take a thinking budget. 4.6+ take `adaptive`. "Off" is `disabled`, Sonnet 5.5's
  `between_tools`, or no field on models that always think (Opus 5.5, Fable). The Claude API takes
  no `temperature` (API version `2026-10-21`); an `anthropic_compatible` vendor still gets it.
  Opus/Sonnet 5.5 and Fable 5.1 refuse a forced tool, so a forced tool becomes a prompt instruction.
  First-party `openai` speaks the **Responses API** (`store: false`), because
  Chat Completions cannot call tools on GPT-6 Astra/6.1 Sol, nor on Luna while it reasons.
  `openai_compatible` stays on Chat Completions. Reasoning (Claude thinking blocks, OpenAI reasoning items) rides a tool loop
  as opaque `reasoning` blocks, returned unmodified to the provider that produced it. It is kept
  in checkpoints and never in chat history. Each adapter recovers ONCE from a refusal the traits
  misjudged (thinking, sampling, forced tool, effort, a replayed block's signature) and remembers
  it. So an unknown id costs one call, and it is read as the newest generation.
- **Reasoning is one setting with five values, mapped per MODEL**: Off · Light · Standard · Deep ·
  Maximum (`REASONING_LEVELS`, `@rocketflare/kit-contracts/ai/config`). `reasoningControl(provider,
  model)` (the kit-internal `ai/internal/models`) says which levels a model offers and what each
  sends, and the settings form, the server (`thinkingIssue`) and the adapters all read it:
  - a **budget** (Claude 4.5 and earlier, Anthropic-compatible vendors): 4,096 · 8,192 · 16,384 ·
    the model's ceiling, its output limit less the answer's room and never above 32,000 (Anthropic
    advises batch above that), so Opus 4 and 4.1 stop at 31,488;
  - an **effort**: Claude 4.6+'s `output_config.effort`, OpenAI's `reasoning.effort` (GPT-5.x and
    the o-series stop at Deep), Gemini's `reasoning_effort` on Google's endpoint (`xhigh` only on
    helium, neon and hydrogen): low · medium · high · max;
  - **Off** sends the model's "off" (`disabled`, `between_tools`, `none`). A model that cannot
    stop (Opus 5.5, Fable, GPT-6 Astra, 6.1+ Sol, Gemini 3+) offers **Default** instead, which sends
    no setting, so the provider's recommended depth applies.
  A level the model lacks sends the nearest below it; a model with no control ignores it. A config
  saved before levels (`thinking.level` absent) sends what it always did: its budget, or the
  model's default depth. A budget model's `max_tokens` above what the Anthropic SDK sends unstreamed
  (21,333) makes `complete()` stream and return the final message.
- **Per-call model options** (`ModelCallOptions`, `@rocketflare/kit-contracts/ai/config`, re-exported
  from `@rocketflare/kit-ai/models/types`): `{ privacy?: 'standard' | 'strict'; requireConfigured?:
  boolean; temperature?: number; reasoning?: 'off' | ReasoningLevel }`, taken by `runToolLoop`, `callStructuredTool`,
  `runStreamingChat`, `ctx.decide(key, request, options)` (and the same fields on `sift` / `pick`),
  an agent's `meta.modelCall` (every call of every run; a call's own options only tighten it:
  strict or `requireConfigured` from either side holds, the call's temperature and reasoning win)
  and a unit's
  `ctx.ai.structured`. They ride each request as `ChatParams` fields, so the resolver's client, the
  adapter and the trace wrapper each see them per call. Unset, every request is the one it always was.
  - `requireConfigured`: only a model the organisation configured answers, an `agent_models`
    assignment's config or its default `ai_configs` row (for decisions, also its own `decisions`
    row). The platform key, `TYPESAFE_API_KEY` and Workers AI never do, and an assignment naming a
    model but no config does not fall to them. Nothing left is the zero-key 503
    `ai_not_configured`, `details.reason: 'require_configured'`. A client resolved without it
    still refuses a call that carries it when it came from the platform tier.
  - `privacy: 'strict'` asks the provider for no retention, no training and no rerouting where it
    takes a request flag, and claims no more than that flag:
    `openai_compatible` on `openrouter.ai` sends `provider: { data_collection: 'deny', zdr: true,
    allow_fallbacks: false }` (only zero-data-retention endpoints that collect nothing, no fallback
    to another provider); on `api.openai.com` it sends `store: false`; on any other host it sends
    nothing (the vendor's own terms are the only guarantee). `openai` (the Responses API) sends
    `store: false` on every call already. `anthropic` / `anthropic_compatible` have no per-request
    flag: the body is unchanged, and retention is the account's agreement with the provider
    (Anthropic's zero data retention is contractual). TypeSafe takes none either. **Workers AI is
    refused**, a shared platform model: the resolver answers 503 `ai_not_configured`,
    `details.reason: 'strict_privacy'`, rather than falling to it, and its adapter refuses a strict
    request built by hand. Strict also keeps the call's prompt and completion out of every trace
    sink even with `OBSERVABILITY_CAPTURE_CONTENT=true`: the span is recorded without content
    (`content: false` on a span, a trace or a generation; everything opened below it inherits it),
    so neither the OTLP export, `ai_spans` nor an app's own span sink is handed it. A strict
    decision's span holds no state; its `agent_run_decisions` row does, because replay needs it.
    An agent with `meta.modelCall.privacy: 'strict'` is strict end to end: every span of its runs,
    root included, has no content, and its tool-loop journal (`agent_run_turns`) is deleted when the
    run settles. The checkpoint is cleared at settle as always, so a strict run can be resumed and
    retried while it is active but not replayed from its journal afterwards (a strict replay
    reports a MISS for each turn), and `agents inspect` shows its turns only while it runs. Its
    input, output, events and decisions are the app's records and stay.
  - `temperature` reaches the provider where the model takes one and is dropped by the model's own
    request rules (above: the Claude API, a reasoning OpenAI model), never refused.
  - **Gaps**: strict on a per-call basis inside a standard agent keeps that loop's journal until the
    nightly retention; a run settled by the sweeper (not its Workflow's `finish`) keeps a strict
    agent's journal until then too.
- **Images** (`ImageBlock` in `ContentBlock`, `@rocketflare/kit-ai/models/types`): a `user` turn
  may carry `{ type: 'image', mediaType, data }` (base64, PNG/JPEG/WebP/GIF) or `{ type: 'image',
  url }` (`https://`) — a document photo, a receipt — in `runToolLoop`, `callStructuredTool` and
  `ctx.ai.structured({ images })`. Anthropic gets an `image` block (base64 or URL source), Chat
  Completions an `image_url` part, the Responses API an `input_image`, Workers AI an `image_url`
  with a `data:` URI on the models whose schema takes one (`WORKERS_AI_VISION_MODELS`); a turn
  without an image keeps its plain-text shape. Every client checks first
  (`models/internal/images.ts`) and refuses with `AiImageRefusedError` (`AiError`
  `invalid_request`, a `reason`) before the provider sees anything: a type off the list or bytes
  that are not it, over `AI_IMAGE_MAX_BYTES` decoded (5 000 000), over `AI_IMAGE_MAX_TOTAL_BYTES`
  across the call (20 000 000) or 20 per call, an image in an assistant turn, a URL that is not
  https, carries credentials or names an internal address (a trailing dot ignored; IPv6 forms that
  carry an IPv4 address, NAT64, 6to4 and site-local included; names are not resolved), a URL
  on Workers AI, a model whose rules say it reads no image (`ModelTraits.images`: GPT-3.5, the
  original GPT-4, o1/o3-mini, every Workers AI model off the list). **A URL is passed to the
  provider, never fetched by the kit**, so it cannot reach the deployment's own network; a
  self-hosted OpenAI-compatible server fetches from its own, so such a deployment sends bytes. A trace
  holds an image's type and decoded size (`source: 'url'` for a URL), never its bytes or URL; strict
  holds nothing. A tool-loop checkpoint keeps the images of its transcript
  (the organisation's own data, in its database). **Gaps**: the kit chat (`/api/chat`, AG-UI)
  takes no image; a tool result is text only; a stored file is passed as bytes the caller read
  under its own access (`openFile`), not by id.
- **Kit** (`packages/kit-ai/src/tool-loop/agent-loop.ts`): `runStreamingChat`, `runToolLoop`, `callStructuredTool`, prompt
  caching helpers. Prompts are code (`PROMPT_REGISTRY`) with per-tenant override rows.
- **AG-UI is the wire protocol (D28)**: `@ag-ui/core` is pinned exactly and imported only by
  `shared/src/ai/agui.ts`. The kit emits 15 events plus a `kit.` CUSTOM namespace (apps use their
  own prefix). It supports SSE (`data:` only, no `event:` line) or protobuf.
  `POST /api/agui/run` is the `RunAgentInput` endpoint. The server owns the transcript, the client
  supplies only the new message, and client `tools[]` are refused.
- **Chat**: owned by `userId`; `chat-turn.ts` is the one implementation behind `/api/chat` and
  `/api/agui`. Everything that can fail as JSON runs before the stream opens, and stream writes use
  `streamDatabase(c)`. A cancelled run emits no terminal event. Chat can call its tools,
  capped at 6 turns; `CHAT_KNOWLEDGE_TOOLS=false` turns off every chat tool (the knowledge tools
  and each unit's), not only the knowledge ones — the name is historical. **One tool list, filtered per surface**:
  `buildAgentTools(ctx)` builds every tool (the knowledge tools, then each plugin's `tools`), and
  chat, agent runs and the MCP server each ask `toolsFor('chat' | 'agents' | 'mcp', ctx)`
  (`packages/kit-ai/src/tool-loop/internal/surfaces.ts`). A tool names its surfaces (`Tool.surfaces`, absent =
  all); on `mcp` a terminal tool or one with an approval gate is never offered, and
  `mcpToolProfile(tool)` derives the scope a call needs (`mcp:read`, or `mcp:write` for
  `sideEffects`) and the annotations (`readOnlyHint`/`destructiveHint`/`idempotentHint` from
  `sideEffects` and `durable`, `openWorldHint` false), each overridable in `Tool.mcp`. **Two
  governance facts per tool**: `Tool.egress` answers *can this tool send your data outside your
  organisation — by email, a webhook, a web request, or by publishing a page?* about what its
  HANDLER does (the app's own embeddings, reranker and chat model are not outside it, so
  `search_knowledge` is `false`; which surfaces it reaches is judged separately), and
  `Tool.readsContent` says it returns tenant text a model reads (private and untrusted; absent
  reads as `true`). Every kit tool answers both. **`egress` is required** (`readsContent` stays
  optional): it is a required field of the `Tool` type itself, so neither `defineTool` nor a plain
  `Tool` object compiles without it, a terminal tool included (it answers `false`), and since an
  `as unknown as Tool` cast compiles anyway, the **value check** (`packages/kit-ai/src/tool-loop/internal/egress.ts`) CALLS every unit's `tools(ctx)`
  with a stub context (every flag on, every permission, no database) and reads `egress` off the
  values; a tool without it FAILS the gate (`packages/kit-testkit/checks/config/tool-egress.test.ts`, naming the unit,
  the tool and the file) and `pnpm plugin check` (`<unit>:egress:<tool>`). A builder that queries
  the database is unreadable there, and one gated on something the stub lacks (a connection, a
  configured secret) returns fewer tools than it defines, so both also read every plugin's and
  domain's `defineTool({ … })` calls statically and fail each defined tool the values did not
  show without an `egress:` key; a plugin with a builder that showed no tool either way is
  `<id>:egress-unverifiable`, never zero. At run time `buildAgentTools` refuses a list holding a
  tool with no answer (`ToolEgressUnansweredError`, `tool_egress_unanswered`, naming the tool and
  its unit): chat, an agent run (settled `failed`, never retried) and the MCP server all refuse,
  and nothing runs — for a tool the gate never saw. **The autonomy tier and the
  trifecta** (`packages/kit-ai/src/tool-loop/internal/governance.ts`, one pure judge for the gate, the runtime and
  the inventory) are computed from those facts, never declared. A write is `sideEffects: true`;
  egress is `egress: true`, and a tool that does not answer counts as egress; approved means
  `requiresApproval: true` with no `requiresApprovalWhen` (a predicate makes the gate conditional,
  as the loop runs it, even beside `requiresApproval: true`). A set whose every tool
  only reads is `suggest`; one whose every write or egress tool asks a person is `approve`;
  anything else is `act`. The **trifecta** is a set holding a `readsContent` tool and an egress
  tool nothing answers (one tool can be both — a page fetch). An egress tool is answered by
  `requiresApproval: true`, by a **source rule** (`Tool.egressGuard: { urlInput, urlFrom }`,
  `packages/kit-ai/src/tool-loop/internal/egress-guard.ts`), or by a **recorded acceptance** (`Tool.egressAccepted:
  '<reason>'`, shown with its reason in the inventory). A source rule is the kit's, judged in
  the dispatch of every surface so a plugin cannot skip it — the tool loop, `runStreamingChat`
  and `toolsFor('mcp')` — modelled on the URL-provenance rule of hosted web-fetch tools: the
  exact URL (normalised, no fragment) runs without approval only when the person wrote it (chat:
  their turns in the window; a run: the input they submitted, `ToolLoopJournal.requesterUrls`) or
  it is a `url` value in a successful result of a listed tool, in this loop's transcript or the
  chat window's stored tool calls. A listed tool counts only when it is in the same set and has a
  recorded acceptance. Links in fetched content, the model's own text, the system prompt and every
  other tool's results never count, so an attacker page offering one link per letter cannot spell
  data out. Any other URL asks a person once in an agent run (an approval, `onReject:
  'tell_model'`); chat answers a typed `{ error: 'egress_refused', reason, tool, url }` result; MCP
  a 403 `egress_refused` tool error (no transcript of ours to trace a URL to). A URL carrying a
  credential-like parameter, a JWT, a long opaque value (≥ 32 characters, letters and digits) or a
  user:password is refused on every surface, before any approval. The kit has no tenant domain
  allowlist, so none is consulted. An agent may assert
  `meta.maxAutonomy: 'suggest' | 'approve'` as a ceiling: every tool loop is judged before its
  first turn over the REAL set — `ctx.tools` plus the agent's own — and a set above the ceiling
  is refused: the run settles `failed`, event code `agent_autonomy_exceeded`, nothing sent.
  **Admission is not optional**: `runToolLoop` REQUIRES `admission` (`ctx.admission`, a
  `ToolLoopAdmission` the runtime builds; `ctx.toolLoop` passes it for a plugin), whether or not
  the loop has a journal, so a loop built without it does not compile, and one that dodges the
  type (`as any`, or an object shaped like one) is refused before the model is asked anything:
  event code `tool_loop_unadmitted`, never retried. A test of the loop alone passes
  `ADMIT_ALL` (`packages/kit-testkit/src/fixtures/ai.ts`); a replay judges nothing again. The trifecta is **refused** (since 0.51): an agent loop fails before its first turn
  (`AgentTrifectaError`, event code `trifecta_refused`, never retried); chat's set is judged in
  `toolsFor('chat')` and each unanswered egress tool stays listed but answers `{ error:
  'trifecta_refused' }`; the gate (`packages/kit-testkit/checks/config/tool-governance.test.ts`) and `pnpm plugin
  check` (`<unit>:trifecta`) fail it. There is no warn-only switch (`TRIFECTA_ENFORCEMENT` is
  gone): an emergency off would be one config value between a planted instruction and the data,
  and the fix for a refused tool is one line on it. The gate
  judges each unit's own set, and chat's and the agents' whole sets at their largest (a union
  violation is blamed on the unit owning the egress tool); it also warns (`<unit>:autonomy:<agent>`)
  when an agent's ceiling is below the tier of the tools it is OFFERED — only the run can see its
  own tools, so only the run refuses. MCP is never judged: the remote client runs its own loop.
  **An organisation may tighten a tier, never loosen it** (`packages/kit-agents/src/governance/autonomy-limits.ts`,
  `autonomy_limits`, tenant-scoped): an admin sets a limit on one agent or on every agent of one
  unit (`core` included) in Settings → Domains (`PUT|DELETE /api/agents/autonomy-limits/:scope/:key`,
  admin+). `approve` makes every tool with a handler that writes or may egress ask a person on
  every call in that agent's loops (`tightenTools`, applied by the loop's `ToolLoopAdmission` to
  the tools it runs and to the set it judges); `suggest` refuses a loop handed any such tool before its first turn,
  `agent_autonomy_exceeded` with `details.limitedBy: 'organisation'`. The lower of the agent's and
  its unit's rows applies, read at every attempt, so a change reaches a resumed run; a value above
  the agent's own `maxAutonomy` is a 400 `autonomy_above_ceiling`. Each change is an
  `autonomy.changed` row in the audit record (`{ scope, key, from, to }`), in the change's
  transaction. **Chat and the MCP server honour a UNIT's limit**
  (`packages/kit-ai/src/tool-loop/internal/surface-limits.ts`, in `toolsFor('chat' | 'mcp')`, and
  in a unit's own chat turn, kit-sdk's `streamChat`, over the tools it hands in; an agent's own
  limit has no agent to apply to there). Neither can
  ask a person — chat has no host to park a turn on, an MCP call is one stateless request from a
  client acting as the person — so under `approve` or `suggest` every tool of that unit with a
  handler that writes or may egress is still listed but REFUSED at call time, its handler never
  run: chat's model reads `{ error: 'autonomy_limited', tool, unit, maxAutonomy, message, hint }`
  and can tell the person why; an MCP client gets a 403 `autonomy_limited` tool error (`isError`,
  in `mcp_tool_calls` with that code). Reads are untouched. The limits are read once per turn or
  call, and only when the set holds an ungated write or egress tool. MCP elicitation is not used:
  the server keeps no session to carry the answer, and it would ask the caller, not an approver.
  **The unit inventory** (`packages/kit-agents/src/governance/inventory.ts`, `GET /api/agents/inventory`, admin+):
  for core and every unit, its tools (writes, egress, readsContent, approval, the surfaces each
  is really offered on — chat drops approval-gated tools), its agents (the tier of the tools they
  are offered, `maxAutonomy` and this organisation's limit, the events that start them), crons,
  events emitted and handled, the functions it publishes to other units (`definePublic`) with the
  units that import each, `dependsOn` both ways and where it is reached (`api`, `public`, `sites`,
  `email`, `mcp`), each set judged — shown in Settings → Domains → Agents and tools and in each
  unit's view, and by `rocketflare agents inventory [--json]`. The public functions come from
  SOURCE: a bundled function does not know the name it was exported under, so
  `node packages/kit-tools/bin/unit-doors.mjs` writes them with the boundary check's parser
  (`publicFunctions` in `packages/kit-tools/src/plugins/internal/units.mjs`) to `apps/web/src/units/public-functions.json`,
  which the inventory serves and `packages/kit-testkit/checks/config/units.test.ts` fails on when stale (run it after
  changing a `public.ts`, an import of one, or the installed plugins; `kit:upgrade --apply` runs it
  after a clean apply, since the kit's copy names the kit's examples). **Long threads are compacted**: a
  character-budget window (`CHAT_HISTORY_MAX_CHARS`), with the dropped prefix folded into
  `conversations.summary` by the `chat.compact` job (compare-and-set). A reply asks for
  `AGENT_MAX_OUTPUT_TOKENS` output tokens, or fewer when `CHAT_MAX_OUTPUT_TOKENS` is set (unset by
  default; set it, 4096 say, where a tenant's small-window provider refuses a 16k output
  reservation; agents keep their ceiling, and the inspector reports the same cap). Document cards come from
  `kit.document` events produced by a pure mapper, so nothing about a card is stored. **A unit's
  cards**: a unit's tool may declare `cards(result, input)` (`Tool.cards`), a pure mapper of the
  call's result to `{ name: '<unit id>.<name>', value }[]`. The kit chat (`chat-turn.ts`, through
  `aguiToolEvents`' optional third argument) sends each as `CUSTOM <name>` after the call's
  `TOOL_CALL_RESULT` and the kit's own cards, and keeps them on the call's record
  (`toolCalls[].cards`), so a reloaded thread shows them. A name outside the tool's unit (another
  unit's, `kit.`, malformed), a value that is not JSON, a failed call, a mapper that throws and a
  tool of no unit make no card, and each drop is a log line. The browser renders a card with the
  component its OWN unit registers (`UiPlugin.chatCards['<id>.<name>']`, lazy), inside its own
  `Suspense` and error boundary; a name nobody registers renders nothing. A card that acts calls
  its unit's own route: the kit adds none. Chat only: an agent run's timeline, MCP and a plugin's
  `streamChat` do not emit them (not built). The admin inspector (`/stats`) is derived per request.
- **A tool's words for people and for the model**: `Tool.label` is what the chat UI shows for a
  call (`kit.tool.label`, emitted after its `TOOL_CALL_START` by `aguiToolEvents`; kit-ui's
  `useChat` swaps it into the row), with kit-ui's own map for the kit's tools and a generic label
  from the wire name (`toolLabel`: `crm_list_deals` → "Looking up deals"; a name with no read or
  propose verb keeps itself) as the fallbacks; a JSON result's top-level `summary` string becomes the finished row's
  label (`toolResultLabel`). `Tool.promptHint` is one sentence appended to the system prompt's stable part
  (`withToolHints`, `packages/kit-ai/src/tool-loop/agent-loop.ts`) on every request whose tool set
  offers that tool: chat (`runStreamingChat`, which withholds a gated tool and so its hint),
  `streamChat` and agent loops (`runToolLoop`). A set with no hint sends the prompt unchanged.
  The chat inspector (`/stats`) counts the hints in its `systemPrompt` share, as the turn sends them.
  Known gap: a reloaded thread's past calls are not relabelled (the tool steps are the live turn's).
- **A plugin's chat turn**: `streamChat` (`@rocketflare/kit-sdk/chat`, §16) streams a conversation the
  PLUGIN owns — no `conversations` row, no compaction, only the plugin's tools — over the same
  pieces as chat: `resolveChat` (its `promptKey` may carry an `agent_models` assignment),
  `runStreamingChat`, `aguiTextSegmenter` + `aguiToolEvents` (the tool half, shared with
  `chat-turn.ts`), `withAgentTrace`, and `recordUsage` under the plugin's `feature`. Its CUSTOM
  events are `<plugin id>.…`, checked at emit time. Tests script the platform model with
  `scriptPlatformChat` (the `AI` binding stub) rather than mocking the resolver.
- **A unit's one-shot structured call**: `ctx.ai.structured({ promptKey, vars?, input, images?,
  schema, feature, model?, maxTokens?, ...ModelCallOptions })` (`@rocketflare/kit-sdk/ai`, `UnitAi`) on a
  route's `RequestCtx`, an event handler's `EventCtx` and a job's `JobCtx` (which names its
  `tenantId` per call, a job carrying none). One `callStructuredTool` call (one forced
  `submit_answer` tool; a reply failing `schema` is asked again once, then `StructuredOutputError`;
  a provider failure is an `AiError`, exported with `AiErrorCode`, `isRetryableAiError` and
  `describeAiError` (the sentence a person reads, from the code, never the vendor body) from
  `@rocketflare/kit-sdk/ai`, so a unit retries `rate_limit` / `unavailable` and fails a bad answer)
  in the context's organisation, outside any agent run. `promptKey` must be registered by an
  installed unit, and that unit is the one charged (on a route it must also be the answering
  unit's own); `feature` is `<unit>`, `<unit>:…` or `<unit>.…`. Before any model request, in order:
  the unit is on for the organisation (404 `domain_unavailable`), the organisation is active (403
  `tenant_suspended`), a person actor belongs to it (403), the unit's daily cap and the
  organisation's `AGENT_TENANT_DAILY_COST_USD` are unspent (429 `ai_budget_exceeded`), then
  `resolveChat` under the call's options (503 `ai_not_configured`), the `images` against the
  resolved model (400 `validation_failed`, `details[0].code` the refusal's reason) and the prompt (the
  organisation's override, `appName` / `tenantName` / `vars` filled in). Each model request is one
  `ai_usage` row as it returns: `domain` the unit, `user_id` the actor's person (null for a system
  actor), `unit_call = true`, which is what counts it toward the tenant's agent cap beside run
  rows (`tenantAgentSpendToday`); chat and `streamChat` rows stay out of that sum as before. It is
  traced as a `structured <feature>` span with the `chat <model>` generation under it: a child of
  the active span when there is one, else a trace of its own on the context's tracer (tenant,
  person, tags `[unit, 'structured']`); `privacy: 'strict'` opens both without content. A public
  mount (`PublicCtx`) has no `ai`. `@testkit/unit`'s `makeRequestCtx` / `makeJobCtx` carry the
  real one, with a `tracer` option to record its spans.
- **Agents (D7)**: `POST /api/agents/runs` enqueues (row → Workflow instance → 202); the exclusive
  index dedupes, per (tenant, agent, `agent_runs.concurrency_key`) — the SLOT a run holds: `''`
  for an exclusive agent (one per tenant), a caller's `concurrencyKey` (`enqueueRun`,
  `startAgentRun`, `POST /api/agents/runs`) to narrow it to one active run per key, whether or not
  the agent is exclusive, NULL for an agent declaring `exclusive: false`, whose rows sit outside
  the index so any number may be active at once — one person's conversation with an agent, which
  parks on their answers while others hold conversations of their own. A caller who finds the slot
  held gets that run back (202, `deduplicated`) only if they may see it; otherwise a bare 409
  `agent_run_active`, under `?strict=1` too. `enqueueRun({
  idempotencyKey })` goes further — at most one run EVER per (tenant, agent, key): the run id is
  derived from the three (`idempotentRunId`, a SHA-256-shaped v8 UUID), so the primary key is the
  gate and a repeat answers the first run, settled or not; a failed `create()` deletes the row
  rather than failing it, so the retry can start it. A plugin starts a run from a job, cron, email
  or public handler with `ctx.startAgentRun` (§16), the same `enqueueRun`, and from a route as
  the signed-in person with `RequestCtx.startAgentRun` (the kit route's own `startRun`). **An
  agent may ship behind a feature flag** (`meta.feature`, §15): where the flag is off for the
  organisation, `GET /api/agents` and the bindable picker do not list it, and a person's start
  (`POST /runs`, `/runs/batch`, `RequestCtx.startAgentRun`) is a 404 `feature_disabled` before
  any row, read from the session's `features` (`assertMayStart`, `agentsOpenTo`). A start with no
  person — a job's or an event handler's `ctx.startAgentRun`, `ctx.startBoundAgent`, an event
  trigger, a `ctx.spawn` child — reads the ORGANISATION's features (`tenantFeatures`, no user, as
  a scheduled task's `feature` does) and is refused with the same 404 before any row
  (`runs/internal/feature-gate.ts`): a caller gets it thrown (a parent may catch it), an event
  delivery logs and acknowledges it. A run already started, a parked run's restart included, runs
  on when its flag turns off. **An agent its unit alone starts** (`meta.startedBy: 'unit'`), as a
  domain's page starts its own agents, is kept off the kit's generic doors for everyone but a run
  admin of its unit (owner, admin, support, a member granted the unit's admin): `GET /api/agents`
  does not list it, and `POST /runs` / `/runs/batch` answer 403 `agent_unit_only` before any row,
  whatever the person's `create AgentRun` cell allows. It is never bindable, to anyone: the
  bindable picker does not list it, `EventCtx.startBoundAgent` answers 403 `agent_not_bindable` for
  it (a form's stored choice is not its unit's code), and `plugins.test.ts` refuses an agent that
  declares both. Its unit's
  code still starts it as the person (`RequestCtx.startAgentRun` passes `door: 'unit'`, from its
  own unit or one that `dependsOn` it), and a job's, trigger's or child's start is untouched. So a
  member a role's cell lets start the agent from a domain page cannot start it from the Agents
  page. A plugin agent
  reaches `ctx.interrupt`, the resolved `chatModel` and `storage()` through `AgentCtx` (`@rocketflare/kit-sdk/ai`).
  **A run needs a chat provider only to call the model**: `execute` resolves one up front, and with
  none (`ai_not_configured`) the run goes on with a `ctx.chat` whose model, provider and client
  throw that same error at first use (`unconfiguredChat`) — so an agent that calls no model runs
  with zero providers, records no model on its spans and no `ai_usage`, and one that does settles
  `failed` with the resolver's sentence, as it always did. The Workflow runs `claim → execute#N → (resume#N | expire#N) → finish`, and
  **every step name carries its round**, because a repeated name replays the recorded result.
  A step returns ids, statuses and an error code (`RUN_ERROR_CODES`), never text: the platform
  stores step results outside the database's region (§5), so the failure's sentence is the
  `agent_runs` row's `error`. An app's own Workflow holds whatever its steps return: keep it ids.
  That body is `runAgentRun` (`workflows/agent-run-body.ts`), written against the neutral `Step`
  in `packages/kit-core/src/platform/types.ts` — the run-engine seam shared with Rocketpod, whose OpenWorkflow
  adapter drives the same body; `AgentRunWorkflow` is the Cloudflare adapter, built by
  `createAgentRunWorkflow(kit)`, which hands the body the host's config and platform (§5: the
  body reaches the engine only as `platform.runs`). A retry resumes:
  `ctx.checkpoint` keeps the tool-loop transcript and `ctx.once(key, fn)` gives once-per-run
  effects (a DB unique index; at-least-once with a recorded result).
- **A run's subject**: a run may name the record it is about, `subject: { type, id }` — `type` a
  unit entity name `<unit id>:<name>` (`unitEntityProblem`, the rule a unit's query-key roots
  follow), `id` opaque (≤ `RUN_SUBJECT_ID_MAX`). Set by `POST /api/agents/runs`, `rocketflare
  agents run --subject <type>:<id>`, `startAgentRun({ subject })` and an event trigger's
  `subject(payload)`; a child run (`ctx.spawn`) inherits its parent's. Stored on `agent_runs`
  (`subject_type`, `subject_id`, indexed per tenant), returned on every run read, listed by
  `?subjectType=&subjectId=` THROUGH the run visibility rule (a filter never reveals a run its
  caller cannot see), shown in the timeline's run. Each state change of such a run — enqueue,
  claim, each exit of `execute`, `finish` / `expire#N`, every cancel, a settle on read or by the
  sweeper — sends ONE `entity.changed { entity: type, id }` to the run's audience (its admins,
  and its requester while they may see it), never the tenant, so a page keyed on that record's
  query-key root refreshes with no socket code. A subject is a label, not a grant and not a lock:
  one active run per record is `concurrencyKey: \`${type}:${id}\`` (the exclusive slot, above).
  The agent reads it as `ctx.subject`. Inside a run, `ctx.nudge(entity, id?)` sends the agent's
  own unit's entity tenant-wide, as a plugin route's `ctx.nudge` does; an entity outside the
  agent's unit's `<unit id>:` names throws. The example: `example-sales`' qualify agent.
- **A run's settle is an event**: when a run settles (`succeeded`, `failed`, `cancelled`) the
  Workflow's `finish` step — or its `claim`, for a run cancelled while queued — emits the kit's
  `kit.agent-run.settled` (`KIT_RUN_SETTLED_EVENT`) through the plugin event seam (§16):
  identifiers only (`runSettledPayloadSchema`: id, agent, unit, status, requester, subject,
  parent, trigger, `depth`), never the input, output or error. ONCE per run — keyed `run:<id>`,
  so a retried `finish` and a restarted instance add nothing — and never at the run's expense
  (`announceRunSettled` logs and swallows every failure; with nobody subscribed it reads
  nothing). Heard by the kit's own subscribers and by the run's unit or a unit that `dependsOn`
  it — a run nobody may hear records no event. Subscribe as to any event: a unit's
  `eventHandlers`, or an agent's `triggers` — `eventTrigger(KIT_RUN_SETTLED_EVENT, { where,
  input, subject? })` is "after A, run B" with no code. Such a FOLLOW-UP starts as the settled
  run's requester (a system run stays one), about its subject unless `subject(payload)` says
  otherwise, through `enqueueRun` (the budget chain, the active-run cap, the unit's switch), and
  is refused as that person's own start would be: no longer a member or unable to start runs
  (403), the agent's unit closed to them (404 `domain_unavailable`) — acknowledged, not retried.
  Once per settle per trigger (`event:<event id>`). The loop guard: a follow-up is one deeper
  than the run it follows (a child as deep as its parent), and a trigger refuses at
  `RUN_FOLLOW_UP_MAX_DEPTH` (8), so A → A or A → B → A stops. Only the kit emits a `kit.` event:
  a unit's `emit` of one is 400 `event_unknown`. The example: `example-sales`' lead follow-up.
- **The agents routes are thin; the rules are services.** `routes/agents.ts` only validates and
  calls one service with the caller's `auth` (its CASL `ability` included), handing in the
  registry as `agentDirectory`; it guards nothing. **No agent service imports the app's list of
  agents**: `packages/kit-agents/src/definition.ts` says what an agent is (`AgentDefinition`,
  `AgentContext`, and `AgentDirectory` — `keys()`, `get(key)`, `unitOf(key)`), and
  `services/agents/registry.ts` (the app's, like the examples it lists) builds `agentDirectory`
  from `CORE_AGENTS` and every unit's agents. A route and a script hand it to the services they
  call (`enqueueRun({ agents, … })`, `executeRun(…, { agents })`, a deps object's `agents`, or an
  `agents` argument after `db`/`cfg`); `src/kit.ts` hands it to the agents unit with the app's own
  agents' prompts (`createKitAgentsUnit(agentDirectory, AGENT_PROMPTS)`; the kit's own prompts
  are `CORE_PROMPT_REGISTRY`'s), which uses it for its cron tasks, Home and trigger
  subscribers and CARRIES it, so kit code holding only the unit list reads it back with
  `agentDirectoryOf(units)` (`packages/kit-agents/src/unit.ts`): the Workflow body's `agents` default
  and the `startAgentRun` / `startBoundAgent` a background or event context carries. A list with
  no agents unit throws `AgentDirectoryMissingError` there rather than refusing every key as
  unknown: a test passes the app's (`testHost.units`, what every `@testkit` builder uses). A
  plugin lists agents with `listAgents(ctx)` / `listBindableAgents(ctx, event)`
  (`@rocketflare/kit-sdk/ai`), over `ctx.units`. A test builds its own directory
  with `createAgentDirectory` (`packages/kit-testkit/src/internal/agent-directory.ts`). Each service entry point asserts its own CASL
  action first (`assertCan`, `packages/kit-core/src/permissions/internal/assert-can.ts` — the same 403 `guardPermission` throws),
  then a path id's shape (`requireUuid`), so the 403-before-404 order holds. Who sees a run, who may
  start, cancel, steer or answer, answer validation, the list queries and the stream cursor live in
  `services/agents/` — `visibility.ts` (`canSeeRun`, `canAnswerRun`), `run-reads.ts`,
  `run-actions.ts`, `asks.ts`, `stats.ts`, `inventory.ts` (`tenantInventory`), `interrupts.ts`
  (`validateAnswer`), `run-stream.ts` (`resolveStreamCursor`) — and are tested there, so an app that
  rewrites the route keeps them. Known gap: `streamRunAgui` still takes the Hono `Context` (it
  asserts `read AgentRun` itself all the same).
- **The knowledge-base, AI-config and file routes are thin the same way.** `routes/ai-documents.ts`,
  `routes/ai-config.ts` and `routes/files.ts` validate, call one service in its package with
  `auth` and narrow capabilities (`defer`, `realtime`, `jobs`, a `StorageService` or null, the AI
  bindings), and answer; none calls `guardPermission`. `documents.ts` holds the CASL actions,
  tenant AND `visibleDocuments` on every read (hidden = the absent 404), the owner rules for delete,
  retry and visibility, the list and facet queries and every activity row; `configs.ts` the upsert
  transaction, stored-key retention (`keepsStoredKey`), the default swap and `toAiConfig` (never the
  key); kit-core's `files/files.ts` the owning record's visibility of a file (through the upload
  target's `owner`) and the inline/framing choice.
  `packages/kit-ai/tests/api/knowledge-document-rules.test.ts` and `ai-config-rules.test.ts` pin them without
  HTTP. Known gap: the `POST /api/ai/config/test` rate limit is a route middleware, so a rewritten
  route can drop it (the `manage AiConfig` check it guards stays in the service).
- **Durable loop (D44)**: `runToolLoop({ journal: ctx.journal })` records every model turn and
  every tool result in `agent_run_turns` AS IT SETTLES, and checkpoints the assistant turn BEFORE
  its tools run. A retry — the 10-minute step timeout, an evicted isolate, a database blip — is
  served what was recorded: a model turn asked about the same transcript (`request_hash`) is not
  billed again, a tool call with a settled result (keyed by its `toolCallId`) is not run again,
  even part-way through a turn, and steering notes folded into a recorded turn are re-applied
  rather than re-asked. A transcript that changed underneath a record (an unrecorded read re-ran
  and answered differently) asks the model and replaces the record. An unrecorded read simply
  runs again; a tool marked `Tool.sideEffects` writes `started` first, and a retry that finds
  `started` with no result settles it as an **unknown outcome** the model sees
  (`UNKNOWN_OUTCOME_RESULT`) — unless the tool is also `durable`, which re-runs it with
  `call.idempotencyKey` (the `toolCallId`) for the system it writes to. The policy's salvage call
  is journaled too (turn 0). A loop inside a `ctx.scope`/`ctx.map` item has its own journal
  (`items[2]/tool-loop`), so it resumes from the record although scopes have no checkpoint; a
  plugin's `ctx.toolLoop` binds the journal for it. The journal outlives the settle (the
  checkpoint does not) for `AGENT_TRANSCRIPT_RETENTION_DAYS` (default 30, nightly
  `pruneAgentTurns`), which is what makes a tool-loop run strictly replayable. **Cancel reaches
  the call in flight**: each `execute` attempt polls its row every 3 s (`watchCancel`,
  `packages/kit-agents/src/runtime/cancel.ts`) and aborts `ctx.signal` on a cancel; every call through
  `ctx.chat.client` (and `decide`'s client) carries the signal and is RACED against it, so even a
  provider that ignores it (Workers AI) stops being waited for, and an aborted attempt settles
  `cancelled`, never as a retryable `unavailable`. Pass `ctx.signal` to `runToolLoop` and your own
  `fetch`es; a plugin's `ctx.toolLoop` / `ctx.structured` pass it already. A settled cancel
  projects as AG-UI's `RUN_FINISHED { outcome: { type: 'cancelled' } }`, not a `RUN_ERROR`. A
  cancel of a `running` run silent for longer than a step can run (`ATTEMPT_DEAD_MS`, 12 min — its
  attempt died with its isolate) settles at once; and a run settled OUTSIDE its attempt (cancel,
  force, the sweeper, a read reconciling) still ends its log with a `status` event carrying a
  `reason`, so the timeline — which shows a settled run's unclosed work as stopped — tells the end.
  **Tracing a run**: the first claim exports a zero-length `run started` span under the run's root
  id (`rocketflare.run.pending`, the trace's name and tags), so a backend lists the run while it
  is still going; the root `invoke_agent <key>` is still recorded once, at `finish` — an OTLP span
  cannot be updated, and a backend that keeps the first copy of an id would keep the unfinished
  one. Every span of a run carries `gen_ai.conversation.id` = the run id (AG-UI's `threadId`);
  the `ai_spans.conversation_id` column stays a chat thread's. **Keys**: tool
  calls are keyed by the model's `toolCallId`, never an author key; a loop's own key is
  `RunToolLoopOptions.key` (default `tool-loop`); `ctx.once(label, fn, { inputs })` keys on the
  label plus a hash of `inputs` (`label#<12 hex>`), so `for (q of queries) ctx.once('search', fn,
  { inputs: q })` is one record per query; and any key used twice in ONE attempt — two `once`
  calls, or two loops — throws `EffectKeyConflictError` (event code `agent_effect_key_conflict`,
  never retried). Order-derived keys were rejected: Workflows cannot pin an instance to the code
  it started on, so a run parked across a deploy would replay new code against old positions; data
  keys survive that. Why: a mid-turn crash re-billed the turn and re-ran every tool that had finished.
- **Versions, children, inspector (D44 phase 3)**: **version pinning** — every run records the
  agent's `meta.version` (`agent_runs.agent_version`, default 1) and the Worker deployment it last
  ran on (`worker_version_id`, from the `[version_metadata]` binding `CF_VERSION_METADATA`). An
  attempt that finds a different `meta.version` applies `meta.onVersionChange`: `continue` (the
  default — sound because every key is data-derived; a `status` event `reason: 'version_changed'`
  says so), `fail` (code `agent_version_changed`), or `rerun` (cancel, then a NEW run of the same
  input, idempotency key `rerun:<runId>` — the old run's record is the audit trail). `pinned: true`
  forces `fail` and is the one place order-derived keys are allowed: a repeated `ctx.once` label
  becomes `label@2`, `label@3` instead of a conflict. **Bump `meta.version` when a change moves or
  renames a top-level `once`/`decide` key or changes what a decision is about**; the recordings
  check (`apps/web/tests/agent-recordings/*.json`, written by `agent:replay --record <dir>`)
  replays each committed run on every gate and fails with "bump `meta.version`" when such a change
  arrives at the same version. **HITL**: `meta.hitl = { timeout, remindAfter, onTimeout }` — an
  ask's deadline is `timeout` capped at `AGENT_INTERRUPT_TIMEOUT`; the hourly `16 * * * *`
  cron's `sendReminders` reminds ONCE at `remindAfter` (up to an hour late); `onTimeout: 'reject'`
  answers an expired ask as a rejection by nobody (`cancelled`, note `Nobody answered before the
  deadline`) and wakes the run, where the default `expire` cancels it. An ask may name
  `assignees: { userIds, groupIds }` (visibility groups): they are the ones notified, see it in
  their inbox, may read the run and answer — the requester then may not; an owner/admin always
  may. An ask's notifications (the first and the reminder, every recipient's) are marked read
  the moment it stops being pending —
  answered, declined, expired or settled with its run (`resolveInterrupt` / `expireInterrupts`),
  with a `notification.read` nudge — so the bell never counts a question that is over. "Waiting on
  you" (the Agents nav badge and button) is `GET /interrupts?mine=true`: only the asks ADDRESSED to
  the reader, the same people `recipientsFor` notifies — an assignee; else the requester under
  `approvers: 'requester'`, or the run's admins under `'admin'` (and for a run nobody requested) —
  the roles that administer runs (`seesAllRows` and an unconditional `update AgentRun`: owner and
  admin in the kit's matrix), and the members of groups granted `admin` of the run's
  unit (§1, "Domain access and the kill switch") — never every ask an admin or a support visitor
  may read and answer. **Child runs**: `ctx.spawn(key,
  agentKey, input)` starts another agent as its own run (`parent_run_id`, id from
  `spawn:<parent>:<key>`, so a retried parent finds the same child), parks the parent with NO ask
  while it runs, and the child's `finish` (or a cancel of it) wakes the parent, which gets the
  output (recorded as effect `spawn:<key>`, what replay serves) or `ChildRunFailedError`. The
  child's budget is what the parent could still spend (`agent_runs.budget`), and the parent's meter
  counts every descendant's spend; a cancel cascades down; a parent that ends unsuccessfully
  cancels its active children. Children are left out of `GET /runs` unless `?parentRunId=` and
  carry `rocketflare.parent_run_id`/`parent_trace_id` on their spans. **Inspector**: `GET
  /api/agents/runs/:id/timeline` (`@rocketflare/shared/ai/agent-timeline`) merges events, turns,
  tool calls, effects, decisions, asks and children by time, with versions and spend vs budget —
  `rocketflare agents inspect <runId>` and the run page's admin **Inspect** tab read it; `runs list`
  gains `--parent`, `--since`, `--agent-version`. The agents UI scales by agent: `/agents` is one row
  per agent (last run, 30-day runs/tokens/avg time/cost from ONE `GET /api/agents/stats`, scoped like
  the runs list), each agent has `/agents/:agentKey` (metrics + its runs), and `/agents/runs` lists
  every run. Why: the durable-agents review's phase 3 (#156).
- **Human-in-the-loop (#17)**: `ctx.interrupt({ key, spec })` parks the run on
  `step.waitForEvent`. The key must be stable across attempts. Answering is a compare-and-set on the
  row, *then* a nudge to the instance (`not_found` → restart as `<runId>-rN`). There are four
  closed interrupt kinds (approval/choice/input/form). Model-called tools are gated on the tool
  (`requiresApproval`) before any handler runs, and an approval runs only the call the person was
  shown: that tool, those arguments (or their edit), once. Chat cannot park a turn, so
  `runStreamingChat` neither offers nor runs a tool that declares a gate. Artifacts are an upserted
  table, and steering notes are event rows delivered once.
- **Decisions (D37)**: `ctx.decide(key, { state, questions })` asks typed questions — `noul`
  (yes/no), `choice`, `score`, in TypeSafe's own vocabulary — and gets back an answer, a
  distribution and a `confidence` per question; `ctx.decide.sift` asks the same yes/no of every item
  in ONE request, `ctx.decide.pick` chooses one item or none. **A question decides what a thing IS;
  the agent's code decides what follows**, so a threshold is a number in code, not a prompt. Engine
  order (`resolveDecisions`, the one resolver): tenant `ai_configs(scope='decisions')` (provider
  `typesafe` — Jev, Settings → AI like any provider, with the same Test button) → platform
  `TYPESAFE_API_KEY` → the chat model on prompt key `agent-decide`, which reports its own
  probabilities and is recorded `method: 'llm_self_report'` (uncalibrated, labelled as such in the
  UI) → 503. Every call is one `agent_run_decisions` row, once per `(run, key)` like `ctx.once`: a
  re-entered `run()` replays the recorded answer, and the same key with different questions fails
  the run (`questions_hash` — the policy fingerprint, over the questions and not the state). Each
  call also writes `ai_usage` (`agent:<key>:decide`), a `decide <key>` span, and a thin `decision`
  event projected as `kit.agent.decision`; `GET /runs/:id` returns `decisions[]`. `triage-research`
  is the worked example (screen → triage → answer / not covered / escalate to `research-topic`), and
  evals score decisions per question with `DecisionJudge` (`expected.decisions`, accuracy + Brier)
  without a model call. Why: AgentRun-style decomposition — cheap, recorded, separately testable
  judgments instead of a model turn per decision.
- **Replay (D38)**: `pnpm web agent:replay <agent> --tenant <slug>` runs the agent's CURRENT code
  over its settled runs and reports what would change — the change you are about to make, checked
  against a thousand past cases in minutes, not against production. The replay context answers from
  the record: `decide` from `agent_run_decisions` (same questions about the same state → `served`;
  reworded → `drift`; same questions about a different state, because upstream code changed what the
  decision is about → `stale`), `once` from `agent_run_effects`, `interrupt` from
  `agent_run_interrupts`, a tool loop's turns and tool results from its journal (`agent_run_turns`,
  D44 — same transcript and system prompt → `served`; changed → served and flagged `drift` in
  strict, asked again in live); anything the record cannot answer is a MISS (`strict`, the default — no
  model call at all) or asked for real (`--live`, which also re-runs a `ctx.once(key, fn, { replay:
  'rerun' })` — a pure model call whose prompt may have changed). `--live` reads the tenant's
  knowledge base, prompts and model choice as they are TODAY, through the Worker's own resolver —
  the tenant's configs first, then the Workers AI binding, borrowed through wrangler's
  `getPlatformProxy` — and warns before starting when knowledge search would be degraded (no
  provider, or a key where the Worker uses Workers AI: the dense leg reads only chunks of the
  query vector's model, so another tier quietly degrades to keyword search). Each run replays in a READ ONLY
  transaction and `ctx.db` refuses writes before they are sent (listed, not fatal). Per run: a
  verdict (`match` / `differs` / `incomplete`), the output diff by JSON path, each decision's
  status, each loop turn's (`turns`), and `orderDrift` when today's code asks its top-level `once`
  / `decide` keys in a different order from the run (a moved step — what a run parked across that
  deploy would feel); a drifted turn or a moved key makes the verdict `differs`; exit 1 unless
  every run matches. `--candidate <file>` replays another definition with the
  same key — how a compiled variant is proven against the full agent's history. Local script only:
  no route, no UI. Why: D37 made the judgments recorded; replay makes the CODE around them testable.
- **Volume (D39)**: exclusivity is the `concurrency_key` slot above (PR #77), so a non-exclusive
  agent (`triage-research`) runs any number at once. Two tenant-wide gates sit on
  every enqueue: `AGENT_MAX_ACTIVE_RUNS_PER_TENANT` (default 50, 429 `agent_runs_limit` — a soft
  cap, counted then inserted) and `AGENT_TENANT_DAILY_COST_USD` (429 `ai_budget_exceeded`),
  after the tenant itself — a suspended one is 403 `tenant_suspended` (§1).
  `POST /api/agents/runs/batch` takes up to 100 inputs of one non-exclusive agent (400
  `agent_exclusive` otherwise), validates each, inserts them under one `batch_id` and makes ONE
  `createBatch()` call; that call is all or nothing, so on failure each instance is created alone
  and only the rows that really cannot start are failed (`GET /runs?batchId=`, `rocketflare agents
  run <key> --batch x.jsonl`). Inside a run, `ctx.scope(prefix)` namespaces every keyed primitive
  (`once`, `decide`, `interrupt`, `artifact`, `step` → `prefix/key`; no checkpoint) and
  `ctx.map(key, items, fn, { concurrency, keyOf })` runs each item as a `once` in its own scope, at
  most `min(concurrency ?? 4, 6)` at a time: a retry replays the items that finished, the first
  error stops scheduling, and asks from several items become ONE park. No parent/child runs. Every
  call through `ctx.chat.client` and `ctx.decide` is metered — one `ai_usage` row carrying
  `agent_run_id` and the run's `domain`, awaited as the call returns, so a run cancelled or failed mid-loop has a row for
  every turn it paid for (issue #2) — and an agent writes no ledger rows (`ctx.recordUsage` for a
  client of its own); `GET /runs/:id` returns `usage`. The meter checks the run's budget before each call
  (`meta.budget` over `AGENT_RUN_MAX_TOKENS` / `AGENT_RUN_MAX_COST_USD`, plus the tenant's daily
  cap; tokens include prompt-cache reads and writes), starting from every earlier attempt's rows; over → `failed`, event code
  `agent_budget_exceeded`, never retried. Why: "thousands of cases a day" needs many runs, cheap
  fan-out inside one, and a ledger that can say what each run cost.
- **Budgets per agent and per domain** (`packages/kit-agents/src/budgets/budgets.ts`, `@rocketflare/kit-contracts/budgets`; the
  scope-neutral 429 `BudgetExceededError`, the microcents arithmetic and the chat caps
  `assertChatBudget` are `packages/kit-ai/src/spend/internal/budgets.ts`, which chat uses without the agents): the
  check is a chain, tightest first — **run → agent → domain → tenant** — and the first cap reached
  answers. The run is `meta.budget.maxTokens` / `maxCostUsd` over `AGENT_RUN_MAX_*` (the meter,
  above). The agent is `meta.budget.dailyCostUsd` / `maxActiveRuns`, across all its runs in one
  tenant. The domain is `defineDomain({ budget: { dailyCostUsd, maxActiveRuns } })`, across every
  run of the unit's agents, its own `streamChat` turns and its `ctx.ai.structured` calls
  (`ai_usage.domain`); a plugin declares no
  ceiling but can still be given one. The tenant is `AGENT_TENANT_DAILY_COST_USD` and
  `AGENT_MAX_ACTIVE_RUNS_PER_TENANT`; its spend also counts units' `ctx.ai.structured` calls
  (`ai_usage.unit_call`). **Ceilings come from code and config; a tenant
  admin may only lower them**: one `budget_overrides` row per (tenant, `agent` | `domain`, key)
  (`tenantIsolation()`), set through `/api/budget-overrides` (`manage AiConfig`; a value above the
  ceiling — the code's cap, and the tenant's above it — is 400 `budget_above_ceiling`) or Settings
  → Domains. An override may set a cap where code set none. The cap in force is the lower of the
  two per axis. At enqueue each level checks its active runs first (counted `agent_runs` rows by
  `agent_key` or `domain`, the DB claim, never a `Map`; 429 `agent_runs_limit`), then its spend
  today (`ai_usage`; 429 `ai_budget_exceeded`). Both name the cap that answered in `details:
  { scope, key, limit, spent }` (the older `usedUsd` / `maxUsd` and `active` / `max` stay). A
  running run's meter checks the agent's and the domain's daily caps before every call, beside its
  own and the tenant's (event `agent_budget_exceeded`, `details.limit` `agent_daily_cost` /
  `domain_daily_cost`, `details.key`). `core` is no domain here: the kit's own agents meet the
  agent and tenant levels only. With no ceilings and no rows nothing new is read beyond one indexed
  query of the overrides, and every cap is what it was. **Chat is a core budget**:
  `CHAT_TENANT_DAILY_COST_USD` and `CHAT_USER_DAILY_COST_USD` (unset = no cap) are checked before a
  kit chat turn, on both `/api/chat` and `/api/agui/run`, before any row is written (429
  `ai_budget_exceeded`, scope `chat` / `chat_user`). They sum the `chat` and `chat:compaction`
  rows only, so a tool a turn calls stays chat spend and a unit's `streamChat` is its domain's.
- **The audit record** (`audit_events`, `packages/kit-agents/src/governance/audit.ts`, `@rocketflare/kit-contracts/ai/audit`):
  what the agents did and who changed their rules, kept apart from the transcript for
  `AGENT_AUDIT_RETENTION_DAYS` (190, nightly `pruneAuditEvents`), with no foreign key but the
  tenant's, so it outlives the 30-day journal, the run row and the account (a tenant delete
  removes it). Events: `run.settled` (status, requester, timing, input digest, spend from
  `ai_usage`), `decision.made` (inputs hash, questions hash, answers, model), `tool.called` (tool,
  `egress`, args digest, result digest, outcome, who approved it), `approval.settled` (answered,
  declined, expired; who), and the admin changes `domain_settings.changed` (access mode, kill
  switch), `domain_grant.set|removed`, `budget_override.set|removed` and `autonomy.changed` (an
  autonomy limit set or removed, `{ scope, key, from, to }`). `run.refused` is reserved for the
  governance checks. Arguments and results are SHA-256 digests;
  `AGENT_AUDIT_FULL_ARGS=true` keeps the arguments too, secrets redacted. Each row, like each
  `activity_events` row, has three nullable actor columns, `actor_kind` (`person`, `system`,
  `public`), `actor_unit` (a system actor's unit) and `actor_via` (a person's credential), written
  from the writer's actor (`AuditInput.actor` and `recordActivityAs`'s, both required: tool calls
  and decisions carry the run's, admin changes and answers the request's, `run.settled` the person
  who cancelled or else the run's unit on its requester's behalf) and null on every row before
  them; the export, `GET /api/activity` and Home's activity answer them as `actorKind`,
  `actorUnit`, `actorVia`. **Nothing is written in
  `waitUntil`**: a tool call is recorded BEFORE its handler runs, and a call whose row cannot be
  written does not run; a settle, an answer and an admin change commit in one transaction with
  their audit row; a decision is re-recorded (a no-op through `dedupe_key`) whenever a resume
  replays it. The runtime wraps `ctx.tools` and, through `ctx.admission`, every tool a `runToolLoop`
  runs, so an agent's own tools are recorded too and none twice. Read it
  with `GET /api/agents/audit/export?from&to&type&runId&limit` (tenant admin+, NDJSON streamed by
  keyset, a `{ end, count }` trailer proves it is complete) or `rocketflare agents audit
  export|list`. **Known gaps:** chat's tool calls are not in it (MCP keeps its own call log,
  `MCP_CALL_RETENTION_DAYS`); a handler an agent calls directly, outside `ctx.tools` and outside a
  loop, is not recorded; the record is append-only by convention, not tamper-evident.
- **Policy (D39, issue #1)**: `meta.policy { maxTurns, maxToolCalls, maxConcurrentToolCalls,
  maxDurationSeconds, repeatedFailureLimit, onExhaustion }`, passed to `runToolLoop` as `policy`, is
  how far one run's loop may go; `AGENT_MAX_TURNS` stays the ceiling. Tool calls execute concurrently
  up to `maxConcurrentToolCalls` (default 4; cap 1 is sequential) even with no policy configured; the
  remaining limits are opt-in. Every limit counts across attempts — turns and ACTIVE time ride the
  checkpoint (time parked on a person is not counted), tool calls and the failure streak are read
  back out of the transcript — and every call in the turn that crosses a budget still gets a result,
  because the next request must not carry an unanswered `tool_use`. Running out is behaviour the loop
  owns: `'final-answer'` (the default) makes ONE forced call to the loop's single terminal tool over
  the transcript (`salvaged: true`; what `research-topic` used to do by hand), and a salvage that
  fails fails the run; `'fail'` throws `ToolLoopExhaustedError` → `failed`, event code
  `agent_policy_exhausted`, never retried. **`authorizeTool(call)`** on the same loop is the
  deny-by-rule half of #3 (`requiresApproval` is the ask-a-person half, #17): a refused call is never
  gated, never run, and the model is told why.
- **Reading runs**: `agent_run_events` is the durable log, and AG-UI is a pure read-time
  projection (`/agui`), also streamed live by tailing `seq` (`/agui/stream`, #7). A read-stream
  failure emits no `RUN_ERROR` (clients reconnect); `id:` goes on the last frame of a row's group,
  and reconciliation runs once before the first frame. Nothing can push to an open stream, so it
  re-checks its viewer every `RUN_STREAM_RECHECK_MS` (30 s): the request's credential resolved
  again (`reauthenticate`), the same tenant, then `requireRun`; a no closes it with no terminal
  event, and the reconnect is refused. Payloads never go over the tenant-wide DO,
  because run visibility is per run. **The runtime records what a step did** (#117,
  `packages/kit-agents/src/runtime/recording.ts`): every call through `ctx.chat.client` is a `tool.start` /
  `tool.end` pair marked `kind: 'model'` (named for the model; the forced tool, usage, stop reason,
  the tools called and a forced answer's SHAPE — counts, never text), its end written even on a
  throw; a `runToolLoop` that passes `ctx.journal` and no `onEvent` gets a row per text block, tool
  call and result through `ctx.journal.onEvent` (terminal tool skipped), and a loop with its own
  `onEvent` owns its rows. Served work (`ctx.once`, a journaled turn) makes no call and writes no
  row; ids name the `execute` invocation (`model:<round>.<tag>:<n>`), because a Workflows step
  retry keeps `run.attempt`; the timeline shows a call an earlier invocation left open as stopped
  once a `willRetry` error lands. Model rows count apart from tools (stage header, Usage tab) and
  are skipped by the AG-UI projection and the evals export. A stage with no rows is a plain line,
  not a disclosure (#116). A stage that closed and opens again (a resumed run re-entering `run()`)
  is a new row, never stretched across the park; a run that waited on a person reads "Ran 12s ·
  Waited 18h 2m" (`runWaitMs` over its asks), and durations roll into hours and days. The demo
  seed writes its runs in these same shapes (`packages/kit-tools/src/seed/seed-run-events.ts`): model
  rows, tool rows under the model's call ids, and past runs derived from them.
- **Knowledge (D18)**: `documents` + `chunks` (pgvector HNSW). Text is ingested inline or by job;
  uploads go to R2, then `AI.toMarkdown`, then the same indexer. Every text write strips NUL and
  the other C0 controls except tab / LF / CR (`stripControlChars`, `packages/kit-core/src/db/internal/text.ts`) —
  some PDFs convert with NULs, which Postgres refuses (22021); the span store does the same over
  `ai_spans` (jsonb refuses `\u0000`, 22P05); line endings are normalised to LF before the text
  is stored. **Chunks are structure-aware** (`chunking.ts`, 800/100-token windows): each is an
  exact slice of `documents.content` at `[char_start, char_end)` — the overlap comes from starting
  the next window earlier, never from carried text — every chunk begins and ends at a markdown
  heading: consecutive whole sections that fit a window share one chunk, only a longer section is
  cut inside, and each chunk stores the headings its sections share as `heading_path`
  (`Pricing › Annual plans`); on the Brightside corpus this keeps 54 chunks where one chunk per
  section made 343 fragments, and recall@10 fell with them; a GFM table (how `toMarkdown`
  renders a spreadsheet sheet) splits only between rows, and a chunk holding rows without the
  header stores it as `table_header` — the whole header when it fits a quarter of the window,
  else the header row's first columns and ` …`, so header plus rows always fit one window and a
  wide header is never repeated whole on every chunk. Heading path and table header are prefixed
  to the text that is EMBEDDED and indexed, never to the stored chunk, and that prefix is cut to
  `EMBEDDING_CONTEXT_MAX_CHARS` (a heading title to `HEADING_TITLE_MAX_CHARS` in the path), so
  stored and embedded text grow with the document. Headings and table delimiter rows are found
  by a linear scan of each line, never a backtracking regex. `page` is always null (see gaps).
  Search is hybrid dense + lexical (the lexical half matches ANY query word against
  `chunks.search_vector` — a GENERATED tsvector over context + heading path + table header + text with a GIN
  index, in `SEARCH_TEXT_CONFIG` — ranked by `ts_rank_cd`; `anyTermTsquery`, so a sentence's filler
  words cannot veto it) with RRF, scoped by `AccessScope` (§1). Every leg breaks score ties by
  `chunks.id`, and so does the fusion, so equal-scored passages come back in one order. **Each dense leg reads only chunks
  whose `embedding_model` is the query vector's model** (migration `0027` backfilled it from the
  document), so a document embedded by another model stays findable by keyword alone. A hit
  carries `headingPath`, `page` and `charOffset` (the stored `char_start`; `position()` of the text
  for a chunk written before 0.37.0). **Filters**: `POST /search` takes `filters`
  (`searchFiltersSchema`: `sources`, `contentTypes`, `createdFrom` / `createdTo` as inclusive UTC
  days) — one predicate over `documents` (`documentFilterPredicate`) ANDed with the tenant and
  visibility predicates, so a filter only ever removes hits. Server code may also pass
  `sourcePrefixes` (`KnowledgeFilter`: `starts_with(source, prefix)` ORed, ANDed with the rest),
  not in the HTTP contract; `searchKnowledge(ctx, { filters })` and `knowledgeSearchTool(ctx,
  { name, description, filters })` (`@rocketflare/kit-sdk/knowledge`) take it — the latter a narrowed
  `search_knowledge` under the unit's own tool name, whose filter the model cannot widen and whose
  empty answer lists no other document. The kit chat's tool is unchanged. A unit that presents
  the documents it (or a sync) wrote reads them with `listKnowledgeDocuments(ctx, { sourcePrefix,
  limit? })` (a required prefix, else 400 `invalid_source`; the limit held to 1–500; by title,
  never the text) and `readKnowledgeDocumentText(ctx, id)` (the whole text through the window
  reader, `null` for absent, hidden or not yet converted alike), both under the caller's
  `AccessScope` (kit-ai's `listSourceDocuments` / `readDocumentText`). `GET /api/ai/documents/facets` lists the
  sources and content types (with counts) and the date span of the indexed documents the reader
  may see, which is what the Search page's filter column offers; the page keeps every filter in the
  URL (`?source=&type=&from=&to=&documentId=`). The facets also carry `staleEmbeddings` — the
  reader's visible documents embedded by another model than today's, i.e. invisible to the dense
  leg — and the page shows a notice with "Re-index now" (`POST /reembed`) for `manage Document`,
  polling the facets until it reaches 0 (`/health` is admin-only, so the count comes from here).
  The response's `lexical` is `no_terms` when Postgres leaves no lexeme after stopwording
  (`numnode(to_tsquery(…)) = 0`, run beside the legs — `anyTermTsquery` keeps every word, so the
  stopword decision is Postgres's), and an empty answer then says the word is too common rather
  than "no matches". **Reranking** (`packages/kit-ai/src/models/internal/rerank.ts`, the `RerankFn` seam
  — `(query, documents) => scores` in [0, 1]): the top `RERANK_CANDIDATES` (default 20) fused candidates go to the resolved
  reranker with their title and section in front, are reordered by its score (`rerankScore` on the
  hit; `rank` is the final order, `score` stays the RRF score), filtered by `RERANK_MIN_SCORE` when
  set (unset = off), then cut to `limit`. The Cohere-style client reads its request dialect
  (Cohere, Voyage, Fireworks) from the base URL's host; Workers AI's logits are sigmoided onto the
  same scale. No reranker, fewer than two candidates, `rerank: false` (internal callers only), a
  failure or a 3 s timeout answer the fused order, and the `retrieval` span says which
  (`rocketflare.rerank.*`) with a `rerank <model>` child. On the kit fixture a Fireworks
  `qwen3-reranker-8b` lifts MRR from 0.66 to 0.84 and recall@5 from 0.87 to 1.00 at a median
  465 ms per search over 20 candidates; 50 candidates scored the same at 810 ms, because every
  answer passage was already in the fused top 20, hence the default (`docs/EVALS.md`). **Metering**: every embedding (index, re-embed, query) and
  rerank call is an `ai_usage` row, `knowledge.embeddings` / `knowledge.rerank`, and every fact
  extraction call a `knowledge.extraction` row (a contextual prefix a `knowledge.context` row), with the provider's token count or a 4-chars
  estimate; a ledger failure is logged and never fails an ingest or a search (the search route
  writes it in `waitUntil`). `KNOWLEDGE_TENANT_DAILY_COST_USD` (unset = no cap) bounds them
  per UTC day through `knowledgeExtractionAllowed`, which only extraction and contextual prefixes
  consult: indexing and search never pause. **Content hash**: `documents.content_hash` is sha-256 of the
  normalised text (CRLF → LF, trimmed). A plain ingest — or a text upload — whose hash matches a
  non-failed document of the same tenant and `source` answers THAT document (`200`,
  `deduplicated: true`, nothing stored), only when both are tenant-wide so a dedupe never reveals a
  restricted document.
  **Upkeep** (`packages/kit-ai/src/knowledge/documents/reindex.ts`): a document is **stale** when it is `indexed`, has text, and
  holds a chunk whose `embedding_model` is not (or is null against) the model `resolveEmbeddings`
  picks for the tenant today; `GET /api/ai/documents/health` (admin+) counts documents by status
  plus `staleEmbeddings` (documents) and `staleChunks`. The `document.reembed` job rebuilds them
  through `indexDocument` in bounded batches (≤ 20 documents / 400 chunks per message,
  re-enqueued while more remain), vectors first so a failure keeps the old chunks searchable; it
  runs from `POST /api/ai/documents/reembed` (admin+, 202) and automatically after an
  `ai_configs` save or delete that changes the resolved embeddings model (after the commit; without
  `JOBS_QUEUE` the save still succeeds and the health count shows what is owed). The message names
  its model, and one for a model the tenant no longer resolves is acked, so chains do not pile up;
  there is no claim row. `POST /api/ai/documents/:id/retry` (owner or `manage Document`) puts a
  `failed` document back on `document.convert` (no text) or `document.index` (202; `409
  document_not_failed` otherwise), and the Documents page offers it as Retry. Inline indexing is
  an `ingest document` span — under the active span, else a root on the request tracer — with
  its embeddings batches nested.
  **Contextual prefixes** (`knowledge-context` flag, off by default, tenant rollout;
  `packages/kit-ai/src/knowledge/documents/internal/contextualize.ts` — Anthropic's "Contextual Retrieval"): a passage cut from its
  document often never names what it is about ("the fee rises to £300 from April"). After an
  index whose text changed (`afterTextIndexed`, beside fact extraction), the
  `document.contextualize` job asks a model — prompt key `knowledge-context`, point it at a cheap
  one — for one or two sentences placing each passage in its document, with the document (or,
  past 48 000 characters, the window the passage falls in) as the cached system prompt and the
  passage as the user turn. The answer is cleaned and bounded to `SITUATING_CONTEXT_MAX_CHARS`,
  stored in `chunks.context` (+ `context_model`), and the passage is re-embedded with it in front
  of the heading path (`embeddingInput`); `search_vector` reads the column too, so keyword search
  finds it. The stored text, offsets, citations and everything a reader is shown are unchanged.
  Progress is per window and only passages without a context are asked, so a retry resumes; a row
  is written only while the document still has the text the job read. A re-index of the SAME text
  (a re-embed, a retry) keeps each passage's context, matched by `seq` and exact text; new text
  starts with none until its own job runs. Every call is a `knowledge.context` usage row and the
  re-embed `knowledge.embeddings`; the daily knowledge cap pauses the job for the next UTC day
  like extraction. Existing documents: the Search page tells a `manage Document` reader how many
  visible documents have no context on any passage (`/facets` `withoutContext`, 0 without the
  flag) and offers "Add context", which calls `POST /api/ai/documents/contextualize` (admin+,
  flag on, 202 `{ enqueued, remaining }`, ≤ 200 per call) until nothing remains, then polls the
  count down. The document's text is
  untrusted: the prompt tells the model to ignore instructions in it, and a context is only ever
  a retrieval aid — never shown, quoted or fed to another document's processing.
  `pnpm eval retrieval --context` measures it (`docs/EVALS.md`): on the kit fixture, without a
  reranker, recall@5 0.88 → 0.94 and MRR 0.68 → 0.73 over 3 runs a side, at about $0.0002 a
  passage on Haiku.
  `document-content.ts` is the one text reader behind both
  the viewer and `get_document`. Agent tools resolve the requester's access at execute time.
  **External ids (D34)**: `documents.external_id` is unique per `(tenant_id, source)` (partial
  index, `0016`); an ingest carrying one is an upsert — one `ON CONFLICT` statement, grants
  replaced, chunks rebuilt (the old chunks go in the upsert's transaction, so a pending or failed
  re-index never serves the replaced text), a replaced original removed from R2 — so a connector's re-sync never
  duplicates. An upsert whose hash matches an `indexed` row whose chunks are all of today's model
  is `mode: 'unchanged'`: no chunking, no embedding, chunks kept; title, owner, visibility and
  grants still follow the source. Plugins reach it through `ingestDocument` (§16).
  **Platform documents**: a `documents` / `chunks` row with `tenant_id` NULL is knowledge about the
  APP itself (a plugin's user guide), readable by EVERY tenant by design. RLS pairs
  `tenantIsolation()` with a SELECT-only `platformReadable()` policy (`tenant_id IS NULL`), declared
  on the knowledge unit too (`platformReadTables`, which `rls-coverage` holds the live policies to), so a
  scoped connection reads platform rows and can never insert, update or delete one; they are
  written only on the owner connection by `ingestPlatformDocument` from a job or cron (§16). A CHECK
  requires `source` + `externalId`, unique among platform rows. They are always embedded, by
  `resolvePlatformEmbeddings(cfg, platform)` (`EMBEDDINGS_API_KEY`, else Workers AI via `[ai]`, else
  none, and then nothing is written), so every tenant's query meets vectors of one model.
  `searchChunks` reaches them only when a caller names their sources (`platformSources`, never
  from a request body). The query is embedded once per model when the tenant's embedder differs,
  with one dense leg per corpus fused by the same RRF, and the answer reports `semantic: 'used' |
  'unavailable'`. Every tenant document view (the list, viewer, `/search`, `get_document`,
  `list_documents`, delete) keeps `tenant_id = $t` and never shows one; `search_knowledge` includes
  them for the sources `ServerPlugin.knowledgeSources` names, marked `platform`, and chat and agent runs show no document card for one (the documents page cannot open it).
- **Knowledge facts (D43)**: typed facts read from documents and attached to the app's own rows,
  or to a staging entity until one exists, each with its source span, trust, validity and state,
  so people and agents are told when a fact is unconfirmed or contradicted. **Off by default**:
  the core flag `knowledge-facts` (per tenant, Admin → Feature flags) AND at least one registered
  entity type switch it on; without both nothing is extracted, `/api/knowledge` is a 404 and the
  UI shows none of it. Why it is built this way: a fact never writes a domain column (a person
  promotes or applies it), an uncertain match becomes a staging entity with a "same as …?" item
  rather than an automatic link (attaching a fact to the wrong customer is the worst failure), and
  review never blocks retrieval (an open fact is used and labelled). **Contracts** (`shared/src/ai/knowledge-facts.ts`): an entity type declares `type`,
  `label` and `facts`, a zod object whose keys are snake_case fact keys and whose values are the
  value schemas (`.describe()` steers extraction; the object must render through
  `z.toJSONSchema`, so a date is `z.iso.date()`); `FACT_STATES` `accepted · unconfirmed ·
  conflicting · superseded · rejected` (the middle two are open review items, used AND labelled —
  review never blocks retrieval); `SOURCE_TRUST` `person > upload > agent > integration`
  (`trustRank`), which only decides which side of a conflict an answer leads with — both are
  kept and cited; the fact, entity-card, review-action, possible-match and `factHitSchema` shapes.
  **Tables** (migration `0028`, which with `packages/kit-tools/src/database/migrate.ts` creates `pg_trgm`):
  `knowledge_entities` — staging entities (`type`, `name`, `aliases text[]`, `promoted_type` /
  `promoted_id`, `merged_into`, an embedding of name + aliases, `possible_matches` jsonb = an open
  "same as …?" item and its `reviewer_user_id`), a GIN trigram index on `name` and a
  `(tenant_id, type, lower(name))` lookup; `knowledge_facts` — identity (`entity_kind`
  `domain|staging`, `entity_type`, `entity_id` text, no FK), content (`key`, `value` jsonb,
  `value_text`), source (`document_id` **cascade** — deleting a document removes its facts, and
  the delete — `DELETE /api/ai/documents/:id` or a connector's `deleteExternalDocument` — first
  runs the same repair as re-extraction, in one transaction (`deleteDocumentsWithFacts`, `knowledge/remove.ts`), so a
  fact one of them superseded or conflicted with alone is current again;
  `chunk_id` **set null** — a re-index replaces chunks and the fact keeps its span and quote),
  trust (`source_kind`, `confidence` 0..1), state (`state`, `superseded_by_id`, `conflicts_with
  uuid[]`), time (`valid_from`/`valid_to`, `observed_at`, `confirmed_by`/`confirmed_at`) and access
  (`reviewer_user_id`, `visibility` `tenant|groups`, `private` reserved and never written). A fact
  has no grants of its own: it is read through its document's (`document_id` →
  `visibleDocuments`). Deleting the last fact about a staging entity leaves the entity.
  **Registry** (kit-ai's `knowledge/facts/`): an `EntityTypeRegistration` (`types.ts`) is the
  declaration plus an optional `table` (none = the type lives only as staging entities),
  `idColumn` (default `id`), `labelColumn`, `aliasColumns` (`text` or `text[]`) — drizzle column
  OBJECTS of that table, never strings — and an optional `resolve(name, { db, access, limit })`
  returning `{ id, label, score }` candidates in the reader's tenant. Without one, a type with a
  table gets `defaultEntityResolver`: trigram `similarity()` of the mention against label and
  aliases, `tenant_id = access.tenantId`, at least `DEFAULT_RESOLVE_MIN_SCORE` (0.3). Every type
  belongs to a unit and is named `<unit id>.<name>`: an app registers its types on a domain
  (`knowledgeEntityTypes` in `defineDomain`, §20), a plugin on `ServerPlugin.knowledgeEntityTypes`
  (§16); there is no list of bare app types, and the kit core registers none.
  `knowledgeEntityTypes()` composes every unit's, throwing on a bare type, a type outside its own
  unit's `<id>.`, a duplicate, a ref naming an unregistered type, a non-snake_case key, an
  unrenderable facts object, or a column that is not its table's; the entity card route answers
  a bare `:type` with a 400. The reference plugin registers `example-feature.note`.
  **A type's rows follow its unit's door**: a reader reaches a registered type's table only while
  they may open the unit that registered it (`openEntityTypes(units, scope)`, over
  `AccessScope.domains`: the access mode, their grants and the kill switch). For a unit closed to
  them, `lookup_facts` and the `search_knowledge` facts block resolve none of its rows (a row's name
  answers as an unknown one), labels show the row's id, the entity card of a row is a 404, a
  staging entity of the type is not `promotable`, and the Promote picker and `/promote` answer 400
  `entity_type_not_promotable`. Facts themselves still follow their documents' visibility.
  **Extraction** (`packages/kit-ai/src/knowledge/facts/internal/extract.ts`, the `knowledge.extract` job): behind the core
  flag `knowledge-facts` (default OFF, per tenant) and only once a type is registered — both checked
  when `afterTextIndexed` enqueues it (only for a text that CHANGED: never the unchanged upsert or a
  dedupe) and again in the job. A document is read in heading-bounded sections rebuilt from its
  stored chunks (≤ 12,000 characters, one chunk never split); each section is ONE forced
  `submit_facts` call (`callStructuredTool`) carrying the types with each key's JSON schema and
  `.describe()`, the document's title and date, the known entities the section names (with their
  accepted facts) and the other known names. That material — and the facts a decision model is
  shown below — is built only from TENANT-VISIBLE documents, whatever the visibility of the one
  being read: everyone who may open the document may open those, so a value or a name from a
  group-restricted document never reaches the prompt and cannot be copied into a document with a
  wider audience (a group-restricted document's own earlier facts are not shown either; states
  are still decided against every fact the tenant holds, and readers mask what they cannot see).
  **Model**: `resolveChat` under prompt key
  `knowledge-extract`, so Settings → agent models can point it at a cheaper model — not TypeSafe's
  Jev (D37), whose typed questions answer one choice, score or yes/no, not a list of facts with
  quotes. **The model proposes, code decides**: a candidate survives only if its quote occurs
  verbatim (whitespace, quote marks and emphasis forgiven) in the section — stored as `chunk_id`,
  absolute `char_start`/`char_end` and the quote — its value parses against the key's schema
  (`values.ts`: "£1,140" → 1140, "yes" → true, a case-blind enum), and every date resolves in CODE
  against `documents.created_at` (`dates.ts`: ISO, UK numeric day-first, "next Monday", "the first
  of next month", "start of next quarter", "until 10 July"…); anything unreadable drops the fact,
  and so does a value, its wording or a date longer than 2,000 characters, before anything parses
  it.
  **Trust** (`source_kind`): `integration` for a plugin's `ingestDocument` (`documents.origin`),
  `agent` for an `agent:` source, else `upload`; the reviewer is the ingest's `reviewerUserId`
  (`documents.reviewer_user_id`), else the document's owner, else none. **Resolution**
  (`entities.ts`): the type's resolver (domain rows), then staging entities by trigram over name and
  aliases (`LINK_THRESHOLD` 0.6 links one clear candidate; 0.45–0.6, or a tie, is a possible match
  on a NEW staging entity with a reviewer), then — only when nothing linked — the name's embedding
  (cosine ≥ 0.9 adds a review candidate, never a link), else a new staging entity. Only a
  tenant-visible document in the core collection adds names to an entity (aliases of the one it
  links to, or of the one it creates): an entity is shared by every document naming it and its
  aliases are shown and searched wherever it is visible, so neither a group-restricted document
  nor one in a unit's collection (read only by who may open the unit) adds any. The thresholds
  come from the fixture: "Harbour View Dental" / "…Practice Ltd" 0.61, "Riverside Lodge" / "…Care
  Home" 0.62 must link; "Harbourside Dental Lab" / "Harbour View Dental" 0.48 and "Northgate Vets" /
  "…Veterinary Surgery" 0.43 must not. **State** (`state.ts`) against the answerable facts held
  for that entity and key: none → `accepted`, or `unconfirmed` below 0.7 confidence; the same value
  → `accepted`, and a held `unconfirmed` one is confirmed; a different value → both `conflicting`,
  linked both ways (`conflicts_with`); when both sides carry an explicit validity window and the
  windows do not overlap it is a change over time instead — the earlier is `superseded` by the
  later. **Preference is derived, never stored** (`isPreferredOver` / `preferredFact` in shared):
  an answer leads with the newer side when its source is at least as trusted, else the older.
  **A section never contradicts itself**: two values for one entity and key over the same
  validity in ONE section are a misreading (a table's two price columns put on one entity) and
  neither is written (`dropped.ambiguous`); different windows there are a change over time and both
  stay. A placeholder value (`<UNKNOWN>`, `N/A`, `TBD`) is no value.
  **Where text comparison would be guessing, a decision model is asked** (`judge.ts`, typed
  `choice` questions through `resolveDecisions` — TypeSafe's Jev when configured, else the chat
  model on its own prompt key `knowledge-decide`): *same entity?* — a mention that linked to
  nothing but sits near known entities of its type (trigram ≥ `NEARBY_SCORE` 0.3 or cosine ≥ 0.75)
  is shown beside them with the facts each side holds, and a confident pick links it, a confident
  `new` creates it without a review item; *same value?* — a new value that differs from a held one
  over an overlapping window is put with both passages: `same` ("per call-out" / "per visit")
  corroborates, `more_specific` ("Marcus" / "Marcus Bell") is `compatible` and neither confirms
  nor conflicts, `different` conflicts. Only an answer at `JUDGE_MIN_PROBABILITY` (0.8) acts;
  unsure, failed or no model at all keeps the literal rule, so a weak model can leave a false
  alarm but never hide a disagreement. Verdicts are stored once per entity, key and value pair
  (`knowledge_value_judgements`, migration `0030`; moved on a merge or promote) and read by every
  state decision — extraction, `recomputeKey`, and a person's decision carrying over a reworded
  re-read. Metered as `knowledge.extraction`. No string rules about names, units or languages:
  a closed set is a `z.enum` in the type (its `.describe()` says which wording means what), and a
  key that names another entity is declared in `refs` (`{ account_manager: 'person' }`): its value
  is resolved like any mention and stored as `value_ref` (`<kind>:<type>:<id>`), compared by the
  entity rather than the text, and returned as `valueEntity` on a fact and `names` on a fact hit.
  Nothing writes a domain column. Re-extracting a document first removes its facts and undoes the
  conflicts they caused — **except a person's decisions**: a fact somebody confirmed
  (`confirmed_at` set, by `confirm` or as the chosen side of a `prefer`) or rejected (only a review
  writes `rejected`) stays in the table while the document is read again, and a new reading of the
  same entity, key and value (the same validity preferred) takes its place IN that row — a fresh
  citation, confidence and validity, the same decision: rejected stays rejected, confirmed stays
  confirmed by the same person, a `prefer`'s loser stays rejected (a confirmed fact whose validity
  moved has its key decided again, `recomputeKey`). A kept fact the new text no longer states is
  deleted when the run ends, unless a section failed (an incomplete reading is no evidence), and
  because the decisions wait in the table rather than in memory a retried run still finds them.
  No decisions table, no migration. A run that wrote or removed facts nudges
  `entity.changed { entity: 'knowledge' }` tenant-wide and `knowledge-review-count` to the
  reviewers whose items it moved — the document's, and those of every fact in conflict with its
  old or new reading (`packages/kit-ai/src/knowledge/facts/internal/notify.ts`; the job sends both before it returns,
  `collectingRealtime`). **Cost**: every call is a `knowledge.extraction` row (name embeddings
  `knowledge.embeddings`); `knowledgeExtractionAllowed` is checked before each document, and at the
  cap the job re-enqueues itself for the next UTC day. On the kit fixture (`pnpm eval facts`,
  42 documents, Haiku 5.5, 2026-11-17) one document is one call, about 5,300 input and 700 output
  tokens — **$0.0009 per document** from the eval's `ai_usage` rows — with precision 0.93, recall
  0.71, 83 % of planted conflicts caught, 14 % of flags false alarms and every caught conflict
  preferring the planted winner (`docs/EVALS.md`; run to run the false-alarm share moves by about
  ten points). Sonnet 5.5: 0.98 / 0.80 / 83 % / 17 %, at about 19× the cost — a stronger model does
  not lower it. With the decision model, units as an enum and people as entities (2026-11-18,
  Haiku 5.5 extracting and judging, five runs against two of 0.37.0): 85 % of planted conflicts
  caught (was 83 %), 18 % of flags false alarms (was 25 % over the same two-run baseline), F1 0.84
  (was 0.81). The 10 % aimed for is still not met: most of what remains is the extraction model
  misreading a value (a visit day from a proposal, a wrong table column), which no comparison can
  undo.
  **Reading facts** (`facts-read.ts`, `facts-sql.ts`): a fact is read through its document —
  every query inner-joins `documents` and ANDs `visibleDocuments(scope)`, so a fact whose
  document you cannot open does not exist for you (404, never 403), and neither does a staging
  entity known only from such documents. A fact `conflicting` only with hidden facts reads, for
  that reader, as the state it would return to without them (`accepted` / `unconfirmed`), and its
  `conflicts_with` names only visible facts — a hidden document must not leak even "another source
  disagrees". A fact `superseded` only by a hidden fact reads the same way — its restored state,
  `superseded_by_id` null — and is answerable (`lookup_facts`), current (`GET /entities` counts)
  and reviewable for that reader; a `confirm` by them records the confirmation and leaves the
  stored supersession for the readers who can see it. `lookup_facts` and `search_knowledge` resolve
  names through the reader's view too, so an entity known only from hidden documents answers like
  a name nobody knows. Admin-level readers see everything. **Review API** (`/api/knowledge`, behind
  `requireFeature('knowledge-facts')` → 404 `feature_disabled` when off; CASL subject
  `KnowledgeFact`: member `read` + `update`, admin+ `manage`): `GET /review` (open facts and
  possible matches addressed to me — everyone's for `manage KnowledgeFact`, `?mine=true` narrows —
  newest first, paginated over both kinds with one UNION; `?kind=`, `?entityType=`, `?entityId=`);
  `GET /documents/:id/facts` (the facts read from one document, grouped by entity, every state;
  404 for a document the reader cannot see; `entityTypesRegistered` says whether extraction has
  anything to look for); `GET /entities` (the entities with CURRENT facts — accepted, unconfirmed,
  conflicting — the reader can see, with `facts` / `needsLook` counted over visible facts only in
  one GROUP BY, filters `type` / `sourceKind` / `needsLook` / `q` (staging names and aliases;
  a domain row's own label is not searched), facets over every visible current fact, paginated);
  `GET /mentioned?q=` (the facts about the entities a query names — `search_knowledge`'s facts
  block, for the Search page — read through the same visibility);
  `POST /facts/:id/review { action }` — `confirm` (→ `accepted`, `confirmed_by/at`, trust
  unchanged; 409 `fact_conflicting` on a conflict), `reject` (→ `rejected`, unlinked from every
  conflict; a side left disagreeing with nothing, or superseded by it, returns to `accepted` — when
  confirmed or confident — or `unconfirmed`), `prefer` (→ `accepted` and confirmed; every
  conflict the reviewer can see becomes `rejected`, not `superseded`: superseded means "true for an
  earlier window", which an `asOf` lookup answers with and re-extraction restores, while a person
  choosing between two values for the same time has said the other was never right; a conflict
  from a document hidden from the reviewer stays linked, so the fact stays `conflicting` for the
  admins who see both); 409 `fact_not_reviewable` on `rejected` / `superseded`. Only the item's
  reviewer or a manager acts (403). Because `prefer` settles the other sides too, a member may
  prefer only when every visible conflict is an item they review and no other person confirmed;
  otherwise it is a 403 `fact_conflict_needs_admin` with nothing written (the UI shows the
  message as an error), the conflict stays open for an admin, and the member can still `reject`
  their own side. `GET /entities/:type/:id` — the entity card (staging by uuid,
  or a domain row of a registered type: its label, the names of staging entities promoted to it as
  aliases), every visible fact in every state. `POST /entities/:id/merge { into }` (a staging
  target of the same type: names become its aliases, `merged_into` set, facts moved — to the row a
  promoted target became; a domain `into` is a promote), `/promote { id }` (a row of the entity's
  own registered type, found through its table's id column or its resolver in this tenant, 400
  `entity_target_not_found` / `entity_type_not_promotable`; records `promoted_type` /
  `promoted_id` and moves the facts onto the row — never a domain column), `/keep-separate`
  (closes the possible match). Merge and promote re-decide, with `decideFactState` oldest first,
  every key BOTH entities held answerable facts for (a confirmed fact counts as fully confident);
  keys only one side held keep their states; 409 `entity_settled` on a second settle. They are a
  person's actions over HTTP, so no approval gate — `Tool.requiresApproval` is what an AGENT tool
  doing the same would need, and none is exposed. Each action writes an `activity_events` row
  (`knowledge.fact.reviewed`, `knowledge.entity.merged|promoted|kept_separate`) and, after its
  transaction commits, nudges `entity.changed { entity: 'knowledge', id }` tenant-wide (an id,
  nothing else) and `entity.changed { entity: 'knowledge-review-count' }` to the reviewers of the
  facts and entities it moved only (`access.changed` also invalidates `['knowledge']` and
  `['knowledge-review-count']`, since a fact is read through its document). `GET
  /entities/:id/promote-candidates?q=` is the Promote picker: the type's rows matching `q` — the
  entity's own name when empty — by `similarity` or `word_similarity(q, label)` ≥ 0.3, so a
  part-typed name finds its row (`defaultRowSearch`; a type with a custom `resolve` and no
  `labelColumn` is searched by that resolver), at most 10, in the READER's scope (only a type of
  a unit they may open), behind the same gate as promoting. A fact review item names its entity (`entity { kind, type, id, name }`); the card
  says whether the entity can be promoted (`promotable`) and who settles it (`reviewerUserId`); a
  possible match is counted in `pagination.total` only when the reader can see a candidate.
  **UI** (React; everything behind `KNOWLEDGE_FACTS_GUARD` = the flag AND `read KnowledgeFact`,
  so a tenant without the flag neither sees nor fetches any of it): the **entity page**
  `/knowledge/entities/:type/:id` (`entityPath`) — facts grouped by key, current first (value,
  state, validity, the source document linked to the passage, the verbatim quote), superseded and
  rejected as the key's history, both sides of a conflict together; a possible match with Merge /
  Keep separate; Promote — a search over the type's rows, each with its own Link button — where
  `promotable`; a merged or promoted entity
  says where it went. **Inline doubt** on every open fact, there and in the review list: "Is this
  still right?" — Confirm and Not right, or Use this one and Not right on a conflicting fact —
  shown only to the item's reviewer or a manager (anyone else reads one sentence). The **review
  list** is a "To review" view of the Knowledge page (`/documents?view=review`), not a queue page:
  open items, filterable by kind, "Only mine" for a manager, each linking to its entity, a
  conflict shown once with every side (the API lists each side as an item). Beside it, a
  **Facts** view (`/documents?view=facts`) BROWSES every entity with facts — name, type, fact
  count, how many need a look, last seen; filters for type, "Needs a look" and source kind, a
  name box, paging; each row opens the entity page — and the **document viewer** has a Facts tab
  (`?tab=facts`): the document's facts by entity, each with its quote and "Show in document",
  which opens `?tab=document&offset=&end=` and marks exactly that span in the Plain view. The
  **badge** on the Knowledge nav item counts MY open items (`GET /review?mine=true&pageSize=1` →
  total) under its own query-key root, `['knowledge-review-count']`, fed by the nudge sent to
  reviewers and never polled — every member has the badge mounted, so under `['knowledge']` each
  settle would refetch it for all of them. In **chat**, a turn that used `lookup_facts` or the
  `search_knowledge` facts block shows a compact card per entity (name, type, the facts the tool
  returned with state badges, a link to its page): `CUSTOM kit.entity` while streaming, the same
  pure mapper (`entityCardsFromToolCalls`) over the persisted `toolCalls` afterwards. No success
  toasts anywhere: a settled item updates in place; a 409 is `alert-info` and a refetch.
  **Chat tools**,
  only for a tenant with the flag (`buildAgentTools` reads `AgentToolContext.features` — chat
  passes `auth.features` — else the tenant's): `lookup_facts { entity?, type?, key?, asOf? }`
  (entities by name: staging trigram, the better of `similarity` and `word_similarity` ≥ 0.5, a
  promoted one as its row, then each registered type's resolver) and a `facts` block on
  `search_knowledge` for the entities the query names (`word_similarity(name, query)` ≥ 0.7):
  staging entities, and each registered type's DOMAIN rows through its mention finder
  (`mentionFinderFor`: the registration's `mentions`, else the same test over its label and alias
  columns, over rows some non-rejected fact is about), so a row that never had a staging entity is
  found by being named; at most 3 entities, counted among those with a fact the reader can see.
  Both answer `factHitGroupSchema`s: facts grouped by entity, each with its state in the reader's
  view, `preferred` (`preferredFact` over the visible sides), the document title and quote, and
  validity; `rejected` never, `superseded` only when `asOf` falls in its window. The chat prompt
  and both tool descriptions require stating uncertainty and citing every side of a conflict,
  never picking one silently. On the fixture (`pnpm eval conflicts`, Haiku 5.5, 2026-11-17) 16–17
  of the 18 conflicted entity/key questions pass the rubric "every value with its source, and the
  disagreement said" (mean 0.89–0.94 over two runs); each failure was the judge refusing a real
  corpus document the rubric did not list, not a side left out.
- **Usage**: one `ai_usage` row per call, costed at write time from the one price table
  (`shared/ai/pricing`; an unknown model gets `null` and is counted as unpriced). While a cost cap
  applies to a run the deployment pays for (the platform key or the Workers AI binding), a chat call
  on an unpriced model is refused before it is made (run event `agent_budget_exceeded`), because its
  cost could never reach the cap. A tenant's own key is its own spend, so it is not refused.
  `ctx.decide`'s chat fallback (no TypeSafe key anywhere, prompt key `agent-decide`) is metered the
  same way, call by call: refused before the call on an unpriced model the deployment pays for —
  judged on who pays for the `agent-decide` model, not the agent's own — and ledgered as each call
  returns, so a decide whose answer fails validation twice still leaves both rows.
- **Tracing (D32, supersedes D16's Langfuse ingestion client)**: `packages/kit-core/src/observability/`. Every AI call
  site talks to the `Tracer` seam; the recorder batches ended spans and flushes (in `waitUntil`, or
  awaited at the end of a stream, step or job) to two sinks: our own **OTLP/HTTP exporter**
  (`otlp-fetch.ts` — JSON by default, hand-encoded protobuf for backends that take nothing else,
  e.g. Phoenix; no dependency, no Node API) and the **local `ai_spans` table**, written whether or
  not a backend is configured (the request path opens its own short-lived client per non-empty
  flush). Attribute names — OTel GenAI semconv, OpenInference, Langfuse aliases — live in ONE module,
  `genai-attributes.ts`. Handles nest, and the active span rides `AsyncLocalStorage`, so a tool
  span (recorded by the kit's single tool runner — every tool, kit or plugin, chat or run),
  retrieval and embeddings nest without signature changes. **Workflow continuity**: a run's trace
  id is its uuid's hex and its root span id is derived from it, so each `execute#N` (a separate
  invocation) is a child of a root the `finish` step records once the run has settled. Covered:
  chat turns, agent runs, tools, retrieval, embeddings, the `chat.compact` / `document.index` /
  `document.convert` jobs. `OBSERVABILITY_PRESET` (`langfuse|phoenix|generic`) fills endpoint and
  auth — existing `LANGFUSE_*` keys migrate with no new secret; content capture is off
  by default, and `OBSERVABILITY_CAPTURE_CONTENT=true` records prompts, completions and tool I/O in
  both sinks; `pruneAiSpans` on the nightly cron keeps
  `OBSERVABILITY_SPAN_RETENTION_DAYS` (14). Read back through `GET /api/traces[/:id]` (`read
  Trace`, admin+ — spans hold other people's prompts) and `rocketflare traces list|show`; the
  `rf-traces` skill teaches an agent to debug from the span tree. Switch recipes: `docs/DEPLOY.md`
  § Tracing.

  **The app's own telemetry** (`@rocketflare/kit-core/observability/telemetry`): an app that ships
  spans, logs and SQL to a vendor of its own adds it in `src/kit.ts`, never in a package. Its
  `Telemetry` rides the invocation's platform (`kit.platform` returns `{ ...platform, telemetry }`),
  so the request, a queue batch, a cron tick, an inbound message and every agent-run step carry it
  with no global: `spanSink(origin)` is asked once per tracer the kit makes and its sink joins the
  OTLP exporter and `ai_spans` (unchanged by it); `origin.kind` says which tracer (`request`, `job`,
  `agent-step` with `remoteParentSpanId` — the run's root, recorded in another invocation — or
  `agent-run`, the run's own `run started` and root spans), so the app, not the kit, decides what
  its vendor takes; `logTransmit` is pino's browser `transmit` on every entry point's root logger
  (on the Worker only; `requestLogger(kit.config, kit.platform)` reads it for requests). SQL is
  `openDatabase(…, { instrument })` in `kit.database`, or on Cloudflare
  `cloudflareDatabase(env, config, schema, { instrument })`, which passes it through with the
  Hyperdrive URL resolved: `DatabaseInstrumentation` hands each
  driver's own client (postgres.js, neon-http, the Neon pool) to the app's hook before drizzle
  wraps it, the one place app code meets a driver type, proven under both drivers by the
  `database:driver` suite. The app's own request span, cron/queue/email wrappers and Workflow
  subclass (`createAgentRunWorkflow(kit)`, `AgentRunParams` public) stay its scaffold. Absent,
  nothing extra is built. **Gaps**: a logger made deep in kit code from config alone (the knowledge
  tools' warnings) has no transmit; under Node (scripts, tests) pino ignores `transmit`.

  **A logged error is scrubbed.** The logger serialises `err` and `error` with `serializeError`
  (`packages/kit-core/src/observability/log-error.ts`), never pino's
  `stdSerializers.err`, which writes the whole message and every enumerable property: a failed
  drizzle query carries its `params` (people's data) on the object and in its message, and a
  Postgres cause quotes the row in `detail`. Only `type`, `message`, `code`, `status`, the stack
  frames under a scrubbed header and the cause (depth 3) are written; a query's params, email
  addresses, URL credentials and query strings and credential-shaped text (a 32+ character run
  mixing letters and digits, UUIDs aside) are removed, while UUIDs and plain ids stay; the message
  is capped at 500 characters. A lone Error (`logger.error(err)`, on the logger or a child) is logged
  as `{ err }` under its scrubbed message, so it takes the same path. An Error under any other
  top-level key is serialised the same way, and a query-shaped object (`query` or `params`) and a
  cause that is not an error are written as their type only (`scrubLogFields`). Log a value you need under its
  own field, never on the error; a field a caller writes itself (`{ reason: err.message }`) is
  written as given.

  **D32 decisions** (design grilling, 2026-09-25): our own OTLP exporter behind the existing seam —
  not Cloudflare's native tracing, not the Langfuse SDK · the backend is platform-wide only ·
  content capture was decided on by default but SHIPPED off (`OBSERVABILITY_CAPTURE_CONTENT`
  defaults to `false` in `config.ts`: prompts are other people's data, so capture is opt-in) ·
  agent context comes from the CLI
  reading our own Postgres, not a backend REST adapter.
- **Evals (D33)**: `apps/evals`, its own workspace package because vitest-evals needs vitest 4 and
  the kit's suites are on vitest 5. `pnpm eval [suite] [--model x] [--judge-model y] [--compare]`
  runs `suites/**/*.eval.ts` against the TEST database with real models (the platform
  `ANTHROPIC_API_KEY` from `.dev.vars`; no key → every suite skips and says why). **Targets are
  in-process and go through the product's own code**: the chat target drives the real
  `POST /api/chat/conversations/:id/messages` route (so `prepareChatTurn` decides prompt, history and
  tools, as in production); the agent target runs `enqueueRun` → `claimStep` → `executeRun` →
  `finishStep` inline. Each case gets a tenant of its own with its `context` documents ingested, so
  retrieval can only find what the case put there. A **corpus** (`datasets/**/<name>/docs/*.md`
  plus answer keys — `docs/EVALS.md` § Corpora) is ingested once, with a REAL embedder only, into
  a tenant its cases share; `knowledge · retrieval` grades the ranking (`Recall@k`, `MRR` in
  code), and the kit's own fixture, `datasets/kit-only/brightside/`, is kit-only. Everything a target does runs in
  `withEvalScope` (`observability/context.ts`), which marks its traces `rocketflare.eval=true`.
  **The harness input IS the `EvalCase`** (`shared/ai/evals.ts`: input, messages, context,
  expected `{ output, rubric, tools, toolsMatch, contains }`, tags, source), so judges read each
  case's own expectations; `describeCases` attaches to a case only the judges it declares something
  for, because vitest-evals averages a `null` score as 0. Deterministic judges (`Contains`,
  `Matches`, `Schema`, `Trajectory` with agentevals' strict/unordered/subset/superset, `Budget`)
  come first; LLM judges (`Rubric`, `Faithfulness` against what retrieval actually returned,
  `Reference` = vitest-evals' `FactualityJudge`; `ContextPrecision` for retrieval) run through ONE judge harness that calls the kit's
  resolver on the `evals-judge` prompt key — so `agent_models` can pin it, `--judge-model` overrides
  it, and every call is an `ai_usage` row under `evals.judge`. `--provider` / `--judge-provider
  fireworks|gemini` put the target or judge on a real encrypted tenant `ai_configs` row
  (Fireworks through the kit's own `fireworks` preset, Gemini as `openai_compatible`), so vendor
  comparisons also exercise the tenant-config tier. A run is a vitest JSON report in
  `.evals/runs/<ts>-<sha>.json` (git-ignored), stamped with the sha, models and prompt hashes;
  baselines are committed per suite (`baselines/<suite>.json`, `pnpm eval:baseline`) and
  `--compare` exits 1 on a per-case, per-judge drop past `--threshold` (0.1). `pnpm eval:view`
  prints the score diff between two runs, then serves the vitest-evals report UI (runs, cases,
  transcripts, judge rationales). The optional `evals.yml` workflow runs it on manual dispatch or a
  `run-evals` label, outside the gate. How-to: `docs/EVALS.md`; the `rf-evals` skill drives it.
- **Feedback and promotion (D33)**: thumbs on assistant messages and run output
  (`POST /api/feedback`, `create Feedback` for every member, on an answer they can READ — another
  member's thread is a 404, admins included). One row per `(tenant, target, user)` in
  `ai_feedback`; voting again replaces, the same thumb twice withdraws. Each vote is also a
  zero-length `feedback` span under the answer's trace root (`rocketflare.feedback.rating`), shown by
  `rocketflare traces show`. AG-UI capabilities now declare `feedback: true` for chat and runs.
  Admins (`read Feedback`) list the queue (`rocketflare feedback list --rating down`) and
  `GET /api/evals/export?messageId|runId` drafts an `EvalCase` — question, history, the passages
  retrieved, the tools called, the OBSERVED answer as `expected.output`, the feedback — which
  `rocketflare evals promote <id> --dataset <name>` appends to a dataset after warning that it is
  tenant data (it will not write without `--yes` or a confirmed prompt).

  **D33 decisions** (design grilling, 2026-09-25, issue #21): vitest-evals as the runner, in its
  own vitest-4 package rather than a workspace-wide vitest upgrade or a home-grown runner · targets
  in-process, through the real route and runtime · no in-app eval UI (JSON runs + the report UI) ·
  datasets are code; promotion from real traffic and thumbs · the judge goes through the resolver,
  with a `--judge-model` override · in core, not a plugin · the `rf-evals` skill is a first-class
  deliverable. The prompt key is `evals-judge` (keys are kebab-case); the ledger feature is
  `evals.judge`.
- **Rejected**: Cloudflare's Agents SDK. Per-instance SQLite sits outside RLS, the tenant FK cascade
  and cross-tenant indexes, and the inbox would need Postgres anyway. One `step.do` per model turn
  was also rejected: steps are unlimited in wall-clock time, and splitting would force every side
  effect outside a step to replay.

**Known gaps:** model traits are parsed from the id and hand-kept (`MODEL_TRAITS_CHECKED`), not read
from the Models API; no `effort` setting (thinking is on/off — on means the model's default); Haiku
5.5's > 100k-token price tier is not modelled (`pricing.ts` uses the ≤ 100k rate); OpenAI tools are
sent non-strict; an assistant message's `phase` is not replayed to the Responses API;
no document summary or thumbnail (the card is an excerpt; Workers cannot rasterise);
no images inside rendered Markdown (a model's or document's image is shown as a link,
`MarkdownImageLink`); `charOffset` does not map to PDF pages; no frontend tools in chat and no human approval in chat (a
tool with an approval gate is available to agent runs only), no `STATE_DELTA`; protobuf has no
stream cursor; a cancelled CHAT turn emits nothing rather than AG-UI 1.0's `RUN_FINISHED`
`cancelled` outcome (the client closed the socket — agent runs do emit it); no token-level streaming for runs (would need a per-run DO); char-based history budget
not derived from the model; sliding window defeats prompt caching on long threads;
with no chat provider, a model-using agent is refused at its first model call rather than before
`run()` starts, so what it does before that call (a `ctx.once`, a tool) has run — an agent declares
nothing that would let the kit refuse it earlier; a live replay (`agent:replay --live`) still
resolves chat up front, so it needs a provider even for a model-free agent;
a builder the stub context cannot call is judged for the trifecta only from its literal
`defineTool` facts; a source rule sees only the chat window's stored tool calls (a search that
fell out of the window, or another loop of the same run, is no source) and a guarded call in the
same turn as the search that returned its URL asks (or, in chat, is refused); a run settled
by a forced cancel announces no `kit.agent-run.settled` (a settle on read or by the sweeper
announces it, once, as the Workflow's `finish` does); a follow-up a HANDLER starts
(`startAgentRun`) carries no lineage, so the depth guard sees only triggers; a batch of runs
carries no subject (`--subject` is refused with `--batch`), and a subject's `type` is checked for
its form, not that the unit holds such a record; a guarded tool is
refused on MCP whatever the URL; there is no tenant domain allowlist for a source rule; a tool loop NOT handed `ctx.journal` is not
judged at all (no `maxAutonomy` refusal); an agent's own tools are invisible to the gate and the
inventory, whose agent tier is the tier of what it is OFFERED (`ctx.tools`), so an agent that
offers the model nothing still shows that tier and one that adds its own write tools shows less;
a public function's callers are the units whose source imports it (an import that is never called
still counts; a namespace import counts as calling every function); on chat and MCP only a
UNIT's limit applies (an agent's own limit has no agent to apply to there), and no limit reaches
a model-free agent or a loop not handed `ctx.journal`; the tier and trifecta a run was
admitted with are logged, not stored; and a gated builder whose tools are
not `defineTool({ … })` calls is seen only as far as the stub context gets it (none returned is
`egress-unverifiable`; some returned hides the rest); `enqueueRun`
does not pre-resolve the client; Workers AI forced tools on off-list models are best-effort;
lexical search is English-only (`SEARCH_TEXT_CONFIG` is one constant, not per tenant);
contextual prefixes: contexts are
not rewritten when the `knowledge-context` prompt or model changes (only new text gets new ones),
one model call per passage with no batching, and no query rewriting — chat's `search_knowledge`
query is already model-written;
reranking: the Workers AI `bge-reranker-base` default is not yet measured against the fixture —
neither recall nor latency at 20 candidates, nor whether its 512-token input limit truncates an
800-token chunk (`pnpm eval retrieval --rerank workers-ai` needs a Cloudflare API token) — and its
logits-vs-probabilities reading is a per-batch heuristic, every search with `[ai]` bound pays one
extra Workers AI call, the Fireworks reranker adds ~0.5 s per search at 20 candidates (~0.8 s at
50), `RERANK_MIN_SCORE`'s scale is per model so the kit ships it off, and the global-search plugin
still carries its own copy of the client until it switches to the core seam (the plugin API's
`searchKnowledge` now returns `rerankScore` and the `rerank` outcome) in its own repo;
knowledge metering: Workers AI embeddings and rerank tokens are character estimates, a rerank that
timed out is recorded as billed, platform-document ingest (tenant-less) is unmetered, and
platform documents are never extracted; knowledge facts: about one flag in five is a false
alarm on the fixture (18 % over five Haiku runs, 0–24 % run to run; 10 % was the aim), mostly
misread values; an entity's NAME is the first document's wording, so one created from a
group-restricted document or a unit's collection keeps that name once a tenant-visible core
document links to it, aliases stored by an earlier release stay on their entity (those it read
from a unit's collection included), and entity resolution (not the prompt) still
compares a mention with every staging entity of the tenant; the Promote picker and a domain
row's mention finder scan the type's table (no index serves `word_similarity`), the finder only
the rows some fact names; a type with a custom `resolve`, no `labelColumn` and no `mentions` is not
found by being named in a search (only through `lookup_facts`); a person's decision survives re-extraction when the new reading repeats the fact's
entity, key and value, or a value a decision model already judged the same — a pair never judged
(the re-read document is the only one stating it) or an entity resolved differently comes back as
a new open item; the badge nudge reaches the reviewers of the facts and entities a write touched
— a reviewer whose possible match only LISTS an entity that was merged away sees the count move on
their next page load; the default
resolver matches domain rows by trigram only (no embedding — a domain table carries none); two
extractions of one tenant running at once can each miss the other's facts (no per-tenant
serialisation), so a conflict between them goes unflagged until one is re-extracted; the
staging trigram lookup scans the tenant's entities of that type (the GIN index serves `%`, not
`similarity() >=`); the decision model is asked about an entity only when trigram or embedding
puts a known one nearby (`NEARBY_SCORE` 0.3, cosine 0.75), so two names sharing no words stay two
entities; the value judge is asked only about pairs whose validity overlaps and never about a key
that names an entity (`refs` compare by the entity resolved); with no model at all every
judgement is skipped and the literal rule stands; the model still reads proposed values from a
proposal now and then; a
year-less date more than 90 days before the document is read as next year; a validity window
stated on one side only is a conflict, not a change over time; page numbers: `toMarkdown` emits no page markers, so `chunks.page` is always null;
chunks written before 0.37.0 keep their old shape (no heading path or offsets) until re-indexed,
and an unchanged upsert never re-indexes them (re-embed rebuilds only another model's chunks); a
stale document is found by keyword only until its re-embed lands; two re-embed chains for the same
model (a double `POST /reembed`) both run, wasting embeddings calls but not duplicating chunks; a
document the provider keeps refusing transiently holds its tenant's re-embed until the message
dead-letters (`POST /reembed` restarts it); no UI for the health count or the re-embed; Retry
re-runs the same input, so a document that failed on content (too long, unconvertible) fails
again; the plain-ingest dedupe is a read, not a constraint, so two
concurrent identical ingests can both create a row; platform documents cannot be opened with `get_document` (a
search hit is all a model reads of one), are not re-embedded automatically when the platform
embedder changes (the next `ingestPlatformDocument` re-indexes; until then they are found
lexically), and have no admin view; HITL asks cannot be amended, have no
reminders, and parks are bounded by instance retention (3 days Free / 30 Paid); runs nobody opens
stay active-looking; no prompt versioning. Volume (D39): the active-run cap is counted, not locked,
so a burst can overshoot it; a budget is checked BEFORE a call, so a run overshoots by its last
call and, under `ctx.map`, by the calls in flight, and the agent and domain caps are counted the
same way; the chat caps are checked before a turn, so the turn that crosses one is answered, and
they cannot be overridden per tenant; per-domain claims cover agent runs only, not queue jobs by
`<id>.x` type; an override is read when a run starts, so a run already going keeps the caps it
started with; the daily cap is a UTC day and TypeSafe is unpriced, so decisions count
toward tokens alone; `map`
runs inside one step on one DB client (six in flight is the ceiling; a tool loop inside a scope
has no checkpoint and resumes only through its journal, re-reading every recorded turn); a budget error raised inside a tool
handler is reported to the model as a tool error rather than stopping the run; no batch UI, no
per-batch cancel, and a batch's runs are not grouped on the runs page. Policy (D39): when a handler
raises an interrupt under concurrent execution, in-flight sibling results are discarded and run again
on resume unless the loop has a journal, which keeps the siblings that settled; without a journal a
salvage that succeeds and then loses its step is paid for again; `maxDurationSeconds` does not count time
between the last checkpoint and a crash; a policy reaches a loop only when the agent passes it
(`runToolLoop` has no registry to read); `authorizeTool` is per loop, not a run- or tenant-wide
rule. Decisions (D37): no
zod-schema → questions compiler, the `llm_self_report` fallback is uncalibrated with no vote/logprob
mode, TypeSafe calls are unpriced (no published rates), no per-agent decisions provider
(`agent_models` is chat-only), and a `sift` over 100 items is the caller's to batch. Durable loop
(D44): only a loop given `journal` records anything (a hand-built `runToolLoop` without it behaves as
before); a `started` marker is written before the handler, so a side-effect call that died before
it sent anything still settles as an unknown outcome; an unrecorded read re-runs and may answer
differently, which re-asks every later turn; a recorded tool result is trusted by `toolCallId`
alone (provider ids are unique per response — an adapter that minted repeating ids would collide);
a key conflict is detected within one attempt, not between two attempts that reached different
code; a `ctx.once` without `inputs` is still the author's key; `callStructuredTool` and
`ctx.chat.client` calls outside a loop are not journaled (wrap them in `once`). The run-engine seam
covers the Workflow step only — storage is still a Worker binding, unlike Rocketpod's
`Platform` (jobs and realtime are platform members, §5). Operability (D44 phase 2): cancel is polled (up to 3 s late, one indexed
read per poll while an attempt runs), and a model call abandoned mid-flight may be billed by the
provider with no `ai_usage` row; the sweeper checks 100 runs an hour, so a backlog of lost
runs drains over several sweeps; Workflows' per-Workflow `concurrency.limit` (2026-11-10) is NOT
set — it caps instances across ALL tenants and does not count `waiting` ones, so it cannot back
the per-tenant active-run cap (counted, then inserted); it is a platform-wide cost/noisy-neighbour
knob, set in BOTH tomls on every deploy if you want one (`docs/DEPLOY.md`). Phase 3 (D44): versions
are detected, never prevented — Workflows still resumes a parked run on today's code, and
`onVersionChange` only decides what happens next; the recordings check sees only the runs you
commit (record from dev or seeded tenants — a recording holds the run's input and model turns), and
its turn drift is not checked (a system prompt naming the tenant drifts by design); `rerun` is a new
run, so a parent waiting on a child that reran sees the child `cancelled`; an `onTimeout: 'reject'`
deadline is applied by the hourly sweeper, so it lands up to about 70 minutes late, and at the
`AGENT_INTERRUPT_TIMEOUT` cap the Workflow's own wait ends first and cancels — keep `hitl.timeout`
shorter; reminders are one per ask; assignees are checked against tenant membership at notify and
answer time, not when the ask is raised; a child's budget share is fixed when it is spawned (two
children spawned together may each get the whole remainder — the parent's meter, which counts both,
is what stops the overspend, at the parent's next call); there is no fan-in primitive beyond
`Promise.all` of spawns, no depth limit beyond the budget, and a child never steers its parent; the
inspector is read-only and shows no transcript (the trace and replay do). Replay (D38): a tool loop replays strictly only inside the journal's
retention window — an older run's first turn is a `chat` miss, and `--live` is the fallback; steering
notes are all handed over at the first call; a run that predates a `once` key misses it; no route
or UI (a local script over a database URL), and `--live` holds one read-only transaction per run. The demo seed's
vectors are deterministic, so dense search over seeded docs is noise. Tracing: no per-tenant
backends (BYO keys via `sealSecret`), no native `tracing.enterSpan`, no metrics export, no
Langfuse/Phoenix MCP; inline ingest from `POST /api/ai/documents/ingest` is untraced (no active
span); the backend receives a run's root only at `finish` — before that it has the `run started`
span and each finished `execute#N`, never a long step's spans before the step ends; the GenAI names
are pinned to semconv `GENAI_SEMCONV_VERSION` (1.45.0, sent as `schemaUrl`) and the agent spans
are still Development upstream; `gen_ai.*_ref` points at the app's own `GET /api/traces/:id`, only
when content is captured (auth-gated, never a signed URL — and gone after the 14-day retention);
exported content is capped at 32 000 chars per value. Evals: no in-app eval UI or dataset editor;
the report UI has no side-by-side view (the diff is `eval:view`'s terminal table); no HTTP targets
against a deployed instance, no red-teaming, no push to Langfuse datasets; a run that parks on a
person scores as a miss (an eval cannot answer it); run faithfulness sees each passage's
600-character event preview; without `EMBEDDINGS_API_KEY` retrieval in evals leans on the lexical
half of hybrid search; `--provider` knows three vendors (anthropic, fireworks, gemini) and the
latter two are unpriced; a thumbs vote is a
zero-length span, not an OTLP span event, and is not traced when the answer's root was pruned.

## 10. Deployment

Two standalone tomls (D6) kept identical in everything code can see by `wrangler-parity.test.ts`.
Account-scoped names carry `-staging`. Neon uses one project with a branch and role per
environment; under `postgres` Hyperdrive points at the direct host, under `neon` the Worker's
`DATABASE_URL` secret holds the pooled one (D35). Tagging `X.Y.Z` (which must equal the root
version) deploys staging; publishing the Release deploys production. `ci.yml` is ONE gate job — the
secrets scan, then `pnpm gate` (§4) — which `deploy.yml` calls only when there is something to
deploy (`guard`) and the commit has no successful CI run yet — nor, for a version-only bump (the root
`package.json` `"version"` and nothing else, `release-check.mjs --version-only`), does its one parent:
a commit is gated once, and the kit's
own tags (nothing to deploy) finish in seconds with a summary saying why. The kit's renamed-copy
and default-plugins gates, its porting-note and plugin-API checks live in `kit.yml`, which is
`kitOnly` — a copy has no such file — and is a pull-request check, never a deploy precondition. `pnpm provision <phase>` / `/rf-provision` automates
accounts → resources → secrets → deploy over REST. Reference: `docs/DEPLOY.md`, `SETUP.md` Part 3.

**Config.** `[vars]` in both tomls, validated by one schema: each kit package's slice
(`packages/kit-*/src/config.ts`, every var documented beside its schema) and the units' vars,
composed with the app's own `appConfig` in `apps/web/src/config.ts` and read through
`loadConfig(env)`. A new kit var goes in the slice of the lowest package that reads it. Which var
goes in which toml, and the secrets: `docs/DEPLOY.md`, "Secrets model". `DATA_JURISDICTION`
(kit-core's slice) is the deployment's storage jurisdiction: `pnpm provision neon` writes it from
the database's region, and the R2 bindings, the KV namespace and the notifications hub follow it
(`docs/DEPLOY.md`, "Data residency").

**External deployer (opt-in).** A Cloudflare token that can deploy a Worker can bind any resource in
the account into it, so a CI job holding one can reach other apps' data. With the repository
variable `DEPLOYER_URL` set, `deploy.yml` holds no Cloudflare token and no database credential: it
proves who it is with a GitHub OIDC token and hands the dry-run build to a deployer that checks the
bindings, stores an undeployed version, issues short-lived migration credentials, then activates
(`packages/kit-tools/bin/deployer.mjs`; the v1 contract is `docs/DEPLOYER.md`). Unset, the default path is unchanged.

**Build once (deployer path).** Production used to rebuild the tag, so Live never ran the bytes
Staging validated. Now staging packs its build into `launch-bundle-<tag>.tgz` and attaches it to a
DRAFT GitHub Release (a draft fires no `release: published`, so nothing promotes early); publishing
the draft deploys exactly those bytes after `packages/kit-tools/bin/bundle.mjs` checks the digest, tag, commit and
tree against the checkout. The bundle is environment-neutral — every binding and var comes from
the toml the deployer receives — and GitHub Releases stay the external record. No asset → today's
build (`docs/DEPLOYER.md` → Build once).

Cloudflare evaluates the bundle's top level when it is uploaded and refuses a random value, a
timer or I/O there (error 10021); nothing local does, so `packages/kit-testkit/checks/config/global-scope.test.ts`
loads the Worker with them made to throw.

**Worker startup.** Each isolate compiles and runs what `worker.js` imports statically before
its first request; Cloudflare times that on upload and refuses a deploy over its limit (1 s of
CPU; error 10021). One upload's "Worker Startup Time" is one noisy sample: the same code reads
2–4× apart from one upload to the next, so the margin is read off the maximum, never one figure.

- *The budget, in the build.* `pnpm build` runs `packages/kit-tools/bin/check-worker-bundle.mjs`
  after the UI bundle check, on `dist/api` (the artefact that deploys) and the report
  `workerBuildReport()` writes beside it (`dist/worker-build.json`: each chunk's hash, its modules,
  the module graph, the budget). The startup graph is the chunks `worker.js` reaches by static
  imports and `export … from`, read from the files with oxc; a chunk only `import()` reaches is
  not in it. Its size is counted in **code bytes**: a module's rendered bytes less its string and
  template literals (a 2 MB HTML literal cost the kit about 3 ms; the same order of code costs
  8–16 ms per MB), per unit: the kit (its packages and the libraries they reach), the app (its
  domains, `packages/shared`, the rest of `apps/web/src`), and each plugin (`packages/plugin-<id>`,
  `src/plugins/<id>/`, and a library only that plugin reaches). A plugin `.rocketflare.json`
  records `appOwned: true` is the app's (`workerBuildReport()` carries the ids in the report as
  `appOwnedPlugins`), listed as `plugin <id>` among the app's units.
- *The rules.* A library on the never-at-startup list (`NEVER_AT_STARTUP`: `react-dom/server`,
  `pdf-lib`, `@xmldom/xmldom`, `xml-crypto`, `xpath`, `drizzle-cube/mcp-app-html`, plus the app's
  `neverAtStartup`) in the startup graph is named with the chain of static imports from the entry
  and the fix; it is printed under `banMode: 'report'` (the default while published plugins still
  load one there) and fails the build under `'fail'`. The code bytes are printed by owner with
  the largest units, as information: no byte figure is a limit. What Cloudflare limits is the
  whole Worker's startup, whoever owns the code, so that limit is watched directly, by the
  deploy's warning on "Worker Startup Time" and by `pnpm startup --cloud`. A missing report, or one whose chunk
  hashes are not the files on disk, fails: it never passes. The bare kit 1.1.0: 4.68 MB of code
  at startup (5.12 MB with literals), 4.47 MB of it the kit's and 0.17 MB the app's (3.08 MB since
  the kit loads its heavy libraries on first use, below); the check takes
  about 0.1 s, and counting literals adds about 0.25 s to the build.
- *Routes loaded on first use.* A mount's router may be a loader, `() => import('./api/routes').then(m
  => m.router)`, in `mounts`, `publicMounts` and `publicSites.router`: the bundler puts the routes
  in a chunk only `import()` reaches, so they and what only they import leave the startup graph.
  `mountRouter(app, prefix, router | loader)` (`@rocketflare/kit-core/http/lazy-router`) mounts
  either: a loader is loaded once per isolate on the first request under the prefix (concurrent
  first requests share one load; a failed load answers the kit's 500 and is tried again on the
  next request), after the mount's auth, unit and gate middleware, and dispatched in the same Hono
  context through a private app's match and a copy of Hono's `compose`, so params, errors, 404s,
  HEAD and SSE answer as under `app.route` (`packages/kit-core/tests/config/lazy-router.test.ts`
  compares the two). It uses Hono internals (the `HonoRequest` constructor, an own `req` on the
  context), so Hono is pinned exactly. A public mount's rate limit and body cap run before its
  loader; a public site loads its router on the first request the cache does not answer.
- *Behaviour loaded on first use.* A unit's handler may load its module on its first call:
  `lazyHandler(() => import('./jobs/sync'), 'handleSync')` (`@rocketflare/kit-sdk/units`, from
  kit-core's `units/lazy-handler`) is a function with the export's type and name that loads the
  module once per isolate (concurrent first calls share the load, a failed load or a module
  without that function is tried again on the next call) and passes `this`, the arguments, the
  result and the error through unchanged. It goes wherever a slot takes an async function: a
  `jobHandlers` value, an agent's `run`, an event or email handler's `handle`, a task's `run`,
  a hook, `onJobDropped`. What the kit reads without calling it stays eager and unchanged: the
  slot's keys (job types, agent keys), an agent's `meta` and `triggers`, an event handler's
  `event` and `name`, an email handler's `localPart`, a task's `name` and cron. A slot that is a
  function of its context (`tools(ctx)`, `agentTools`, `knowledgeSources`) may instead `await
  import()` in its body. No slot type changed. The example-feature plugin's ping job and
  `example-sales`'s tools are lazy (`tests/kit-only/lazy-behaviour-composition.test.ts` composes
  the app and finds neither module loaded until its first call). A lazy handler moves only what
  nothing else at startup imports: a service the unit's eager routes also reach stays.
- *What the kit loads on first use.* The kit keeps its request-specific libraries off startup: the
  Anthropic SDK loads on a client's first Anthropic call (kit-ai's `models/internal/client.ts`,
  memoised per isolate, a failed import retried); the MCP SDK and `server.ts` on the first `/mcp`
  call that passes the gate, Origin, method and caller checks (`mcp-router.ts`); the AG-UI encoder
  and `@ag-ui/proto` on a stream's first event (`chat/internal/agui.ts`: the `Content-Type` is set
  before that from `acceptsAguiProto`, the encoder's negotiation ported and held equal to it in
  `agui-contract.test.ts`); the agent run body on the Workflow's first `run()` (the class itself is
  exported at startup, as Cloudflare needs); the fact extractor with its first `knowledge.extract`
  job. The kit-only `tests/kit-only/worker-startup-kit.test.ts` builds the bare kit with the four
  libraries on the never-at-startup list under `banMode: 'fail'`. The bare kit after this: 3.08 MB
  of code at startup (4.70 MB before), the kit's share 2.87 MB.
- *`pnpm startup`* (build first) profiles `dist/api` locally with `wrangler check startup
  --args=--config=dist/api/wrangler.json` (plain `wrangler check startup` profiles wrangler's own
  bundle of `src/worker.ts`, not what deploys), five times by default: totals (active + idle:
  under the legacy registry compile time shows as idle) and the sampled active time by unit and
  library. A diagnosis: the local runner does not predict Cloudflare's figure, nor how the two
  registries compare. *`pnpm startup --cloud [-n 8] [--registry new|legacy]`* is what Cloudflare
  measures: `dist/api` uploaded N times to `<worker>-startup-probe` on the configured account
  (code and compatibility settings only: no routes, bindings, workers.dev, preview URLs or source
  maps), the median and the maximum printed, then the Worker deleted, on failure and Ctrl-C too.
  Wrangler's output is never echoed; an error is printed with ids, tokens, e-mails and URLs
  redacted. Neither is in the gate.
- *The deploy reads the figure.* `pnpm run deploy[:staging]` (so `pnpm provision`) and both
  `deploy.yml` jobs upload through `packages/kit-tools/bin/wrangler-deploy.mjs`: `wrangler deploy`
  with the same arguments, its output passed through as it comes and its exit code kept, then one
  line from `src/deploy/deploy-startup.mjs`. A successful upload's figure joins a history per
  Worker name in `apps/web/.wrangler/startup-history.json` (gitignored, never in `dist/`; a time
  and a figure per upload, the last 20); the line warns when the maximum of the last 5 is above
  half the limit, naming `pnpm startup --cloud` and the rule. In CI (`CI` set) nothing persists:
  the one figure is read, labelled one sample, and a warning is a `::warning` annotation. An
  upload refused for 10021 gets a note that a retry may pass but the margin is the problem. It
  never fails a deploy wrangler accepted and prints none of wrangler's text.
- *The module registry.* The legacy registry compiles every uploaded module at startup; the new
  one (`new_module_registry`, the default from `compatibility_date` 2026-11-17) compiles a module
  when it is first imported. Measured on Cloudflare with today's startup graph, the new one was
  slower (median 1.5–1.9×), so the tomls stay on a date that selects the legacy registry, with no
  flag pinned. `packages/kit-testkit/checks/config/module-registry.test.ts` fails when a toml's date is 2026-11-17 or
  later and sets neither flag: moving the date must not change the registry unseen. Move when
  `pnpm startup --cloud --registry new` reads no worse than `--registry legacy`.
- *Writing code that starts cheap* (nothing heavy at module scope, `import()` for a library one
  route uses, static data in assets, a light module split from a heavy one):
  `.claude/rules/kit/worker-startup.md`.

**Known gaps:** no release helper beyond `kit:release`; no per-PR previews; no CLI publishing;
provisioning HTTP calls have not been run end-to-end against live accounts; no automated
Workers-plan check. The kit ships no deployer, only the client and the contract; the job waits for
approval on a runner (fine for minutes, wasteful for hours — there is no re-dispatch). A deploy
dispatched while the pushed commit's CI run is still in progress gates again rather than waiting
for it. Build once covers only the deployer path, and only a promotion that PUBLISHES the staging
draft: a new release created for the tag instead has no bundle, so production rebuilds. Every
upload carries its `digest` and `source` (`bundle` | `build`), but comparing production's digest
with staging's is the deployer's job (it may refuse a `bundle` upload that differs), not the
kit's; a staging dispatch from a branch packs nothing. A failed attach is a warning on a green run, not a
red one (staging is live), and leaves that tag to build at promotion; unpromoted bundle drafts are
pruned to the newest `BUNDLE_KEEP_DRAFTS` (5) after each attach. Worker startup: the bans
report and do not fail by default (`banMode: 'report'`); nothing fails the build on code bytes,
so a Worker growing toward Cloudflare's limit is caught at deploy or by `pnpm startup --cloud`; a
lazy handler (`lazyHandler`) is opt-in per handler, so a plugin's engine stays in the startup
graph until it adopts one for each slot whose code is heavy, and an agent's `meta` (its schemas)
stays at startup with its keys; data an outer middleware
validated (`c.req.valid`) does not reach a router given as a loader (no kit middleware validates
before a mount); the deployer path (`deployer.mjs`) does not read the figure, its upload is the
deployer's; a deploy's history is per machine, and a CI run reads one sample;
the code-byte figure guards growth, it does not predict milliseconds (±5 ms of noise is about
0.5 MB of code, and the cost per byte varies about 2× between libraries); both database drivers
(`@neondatabase/serverless`, `postgres`: about 0.3 MB) are at startup whichever is configured,
because `openDatabase` is synchronous; the kit's zod schemas built at module scope are the largest
measured share of the bare kit's active startup time; the MCP authorisation server
(`authorization.ts`) and the sign-in libraries (`openid-client`, `jose`) load at startup.

## 11. CLI

A thin client over `/api/*` using a tenant API key. It parses with shared schemas and never keeps
a second copy of the contract (D26). `api.ts` is the only `fetch` site. Every request is built from a
route contract (`@rocketflare/shared/routes/<area>`: method, path, query, body, response, the errors
it promises) through `callRoute` (`routes.ts`), so no command writes a path (the kit repository
fails a path literal in the CLI; a copy does not check it), and a suite per area holds the app's
routes to the contracts (§21). Config lives in
`~/.rocketflare/config.json` (0600); `ROCKETFLARE_API_KEY`/`ROCKETFLARE_URL` override it for CI.
Those names are the app's: its entry (`cli.ts`) passes a `CliNames` literal (the command, the env
prefix, the config directory, the API-key prefix it redacts to) to every command's context
(`ctx.names`), and nothing below the entry names the app.
`--json` is available on every read. A response that embeds a closed set (an agent key, a flag)
is parsed with the app's contracts, which the entry hands every command on its context
(`ctx.contracts`), so a plugin's or a domain's agents and flags parse and an undeclared one is
refused (exit 1). `traces list|show` reads the local AI trace store (D32);
`feedback list` is the thumbs queue and `evals promote <id> --dataset <name>` appends a draft eval
case to `apps/evals/datasets/` (D33, both admin+). `agents list`, `agents inventory` (admin+, §9),
`agents run <key> --input x.json |
--batch x.jsonl` (chunks of 100, failed lines reported, exit 1) and `agents runs list [--batch id]`
start and follow runs (D39). `docs list|search|ingest|retry` reach the knowledge base and `facts
review` / `facts confirm|reject|prefer <factId>` the knowledge-facts review items (D43). Exit codes: 0 ok · 1 error · 2 not logged in ·
3 forbidden, kept through the root's `pnpm cli` (`pnpm --dir apps/cli exec`). A failure prints `error: <message> (<code>)` on stderr; under `--json` its error
envelope (`{ error, statusCode?, code?, details? }`, `statusCode` only when a server answered) also
goes to stdout (`reportError`).
No command prints a full key. Human output shows server text as inert text: `renderTable` cells,
free-text lines and the logger drop terminal control characters, and colour is applied after that
(a column's `style`); `--json` is unchanged. Plugins register top-level commands named after their id.
Detail: `.claude/rules/kit/cli.md`.

**Known gaps:** no device-code flow; one profile at a time; `logout` does not revoke the key; no
shell completion; not published; `docs ingest` takes a text file only (a PDF or Word file goes
through the web upload, which converts it) and always shares it tenant-wide; `facts review` lists
possible matches but they are settled in the web app (no merge or promote command).

## 12. Shared package

`packages/shared` is private and has no build step: `@rocketflare/shared/<module>` resolves to
`src/<module>.ts` (so a plugin entry is `…/plugins/<id>/index`). Contracts come first (D13): a new
API surface starts here. Allowed imports: `zod`, siblings, type-only `@casl/ability`, and
`@ag-ui/core` only in `ai/agui.ts` (`shared-imports.test.ts`). It never imports `apps/*`, and
neither `src/plugins/**` nor a domain's `src/<domain>/**` imports one of the five composers at
runtime (that would create a module cycle). Detail: `packages/shared/KIT.md`.

**How the closed sets are composed.** Agent keys, job variants, CASL subjects, feature keys and the
realtime invalidation roots are each the kit's own members plus every unit's. The kit's half is
generic code in `src/kit/` — the core payloads and variants, the core subjects and flags, and one
builder per set (`buildJobSchemas`, `buildAgentContracts`, `buildFeatures`, `buildRealtime`;
subjects are types only) — and it imports nothing app-owned. The app composes: `units.ts` lists
`CONTRACT_UNITS` (the example agents' unit, then every plugin and domain), and the five composers
(`jobs.ts`, `ai/agents.ts`, `features.ts`, `permissions.ts`, `realtime.ts`) call the builders with
it and export the same names they always did. Every closed type is computed from a builder's
return type (`JobSchemasFrom<U>`, `AgentKeyFrom<U>`, `FeatureNameFrom<U>`, `SubjectsFrom<U>`), so a
union and its schema cannot disagree. `units.ts` also registers the tuple once, by augmenting
`KitRegistry` in `kit/registry.ts`; generic code reads the same unions from there
(`JobEnvelope`, `AgentKey`… in `src/kit/`) and receives composed schemas as arguments, as the
queue consumer's `dispatchJobMessage` does. The registry's second key, `bindings`, is filled by the
web app (`apps/web/src/env.ts`, its `AppBindings`), so `RegisteredBindings` is the app's binding
type there and a record of unknowns in the package alone: kit code types `env` with it without the
shared package naming a platform type. Compiled alone (`tsconfig.kit.json`, part of the
package's `typecheck`) the unions are the kit's members only and agent keys are `never`, because
every agent the kit ships is an example the app owns; an app whose units declare no agent at all
(every example removed) gets `string` instead, so its code compiles, and `agentKeySchema` still
refuses every key; `tsconfig.kit-fixture.json` compiles the same
files against a one-unit fixture registry. `agentKeySchema` is therefore a refined `z.string()`,
not a `z.enum`: nothing derives JSON Schema from it. A contract that EMBEDS a composed schema is a
builder output too: `buildAgentContracts` returns the run row, the roster, the run requests, the
stats and the run timeline beside the key set, and `buildFeatureContracts` the flag contracts and
`evaluateFlag` / `evaluateFeatures` bound to the app's registry (the generic evaluator,
`evaluateFlagIn`, takes the registry as an argument). Each keeps validating the CLOSED set, so a
request naming an agent or flag the app lacks is refused where it always was; code that only
carries a key uses `agentKeyBaseSchema` / `featureNameBaseSchema`. So every file in
`packages/shared/src` outside the app side — the unit lists and units, the five composers, the two
barrels and `ai/agent-timeline.ts`, which only re-export what a composer built — could move into
`src/kit/` unchanged. Rules: `src/kit/` and every other non-app file never reach the unit lists, a
unit's contract never imports a unit-derived type (both in `shared-imports.test.ts`), and generic
code takes tables keyed by a registered union rather than switching over it.

**Route contracts** (`src/routes/<area>.ts`, `defineRoute`) bind existing schemas to a route: the
method, the path, what goes in, what comes back and the errors a caller branches on. A streamed
route (`answer: 'sse'`) also says how it ends: `stream.terminal` names the events that close it
(`RUN_FINISHED` / `RUN_ERROR` for both AG-UI streams), `onClose` what a close without one means
(`reconnect` from the `cursor` query field for a run's stream, `cancelled` for a chat turn), and
its `response` is the schema of one frame's event. A refusal (404, 503, a bad cursor) is JSON
before the first frame. The route conformance suites read both streams to their terminal event
with no model behind them (the chat turn from the scripted platform model, the run stream from a
settled run).

**Known gaps:** no own test suite; no OpenAPI; no contract versioning between web and CLI. The
composers are still where `apps/web`, `apps/cli` and the plugins import the contracts from, so
moving `src/kit/` into a package also re-points those imports.

## 13. The kit and the app

An app made from the kit holds two kinds of code. **Kit packages** are the kit's code: every app
starts with the same bytes, `pnpm kit:verify` lists the files an app edited, and an upgrade merges
the kit's changes into them. The **scaffold** is the app's: copied in once, then edited freely. This section says what each is, how an app changes
kit behaviour, what the gate runs, how an app takes a later release, and how an app is born.
Formats and commands in full: `packages/kit-tools/README.md`. The upgrade, step by step for an
agent: `/rf-upgrade`.

**The words** (used this way in every kit document):

| Word | Means |
| --- | --- |
| **kit package** | A `packages/kit-*` package: vendored as source, the release's bytes until the app edits a file, which `kit:verify` lists and `kit:upgrade` merges |
| **scaffold** | Every other file the kit ships into an app: routes, pages, the assembly files, the test harness, the tomls, the guidance. The app owns it from birth |
| **example** | Demo content an app deletes or replaces with `pnpm examples remove`: the example domains (`example-hr`, `example-sales`), the example agents and CLI commands, the reference plugin `example-feature` |
| **edited file** | A kit package file whose bytes are not the release's: the app's edit, made directly, no record needed |
| **base release** | The release the app is on, `.rocketflare.json` `kit.version`: the common ancestor of every three-way merge an upgrade makes. Nothing else records what the app was born with |
| **conflict** | A three-way merge that did not come out clean: written into the app's file with git's markers and resolved in the upgrade (`conflict`), or, where markers cannot go, the app's file kept and the kit's side beside the report (`conflict-kept`). Nothing records it after the upgrade |
| **suggestion** | A scaffold file the app changed whose merge with the kit's change conflicts: the app's file left as it is, the kit's diff offered in the report (`scaffold-suggestion`) |
| **gated step** | A porting-note step with an `applies:` condition the upgrader checks against the app: shown only where it applies (13.7) |
| **release manifest** | `packages/kit-tools/release.json`: every package file's hash as the release shipped it |
| **kit lists** | `packages/kit-tools/kit.json`: the kit's surfaces, kit-only and core globs and guidance owners, a package file. `.rocketflare.json` holds the app's own keys |
| **fixture app** | `packages/kit-testkit/kit-app/`: the kit's scaffold with no domain and no plugin, which every kit package's tests run over (13.6) |
| **the gate** | `pnpm gate`: verify → lint → typecheck → test → build |
| **public API** | The names a kit package exports and promises (§21, `docs/KIT-API.md`) |
| **surface** | A part listed in `kit.json` `surfaces` (an example, an optional feature) or `.rocketflare.json` `surfaces` (a plugin the app installed), with an anchor file whose presence says the app still has it |

### 13.1 Kit packages and the scaffold

- **Kit packages.** Twelve packages hold the kit's code: contracts, core, ai, agents, mcp,
  platform-cloudflare, ui, sdk, cli, and the three that build and test an app, tools, testkit and
  evals. Each `README.md` says what it holds, how to test it and where a new thing goes. An app,
  a domain or a plugin imports their public subpaths only (§21). Every app holds the release's
  bytes under the kit's names: the rename never touches a package, so `@rocketflare/kit-*`,
  `@rocketflare/shared` (every package depends on it), the RLS role `rocketflare_app` and the
  security sandbox's names are the same in every app.
- **Why packages.** Most kit change lands in code an app never edits (MCP, uploads,
  observability, the units machinery), and a package keeps the kit's names, so an upgrade replaces
  an untouched file and merges an edited one without the rename and format drift that made every
  0.x merge slow and error-prone.
- **The scaffold.** Every route and page, the files that assemble the app (`src/kit.ts`,
  `api/index.ts`, `worker.ts`, `ui/App.tsx`, `apps/cli/src/cli.ts`), the unit lists, the tomls,
  `package.json`, the test harness (no test of the kit's own scaffold, 13.6) and the guidance. Routes and pages are thin: the security checks
  sit in the packages (`.claude/rules/kit/api.md`). An app edits, rewrites or deletes scaffold
  without asking anyone; an upgrade replaces a scaffold file the app has not changed and merges
  the kit's change into one it has (13.7).
- **Plugins.** A plugin is a unit with two parts: an engine (tables, services, tools, jobs,
  components) and a scaffold (routes, pages, nav, tests), recorded by its manifest's `scaffold` and
  `entries` keys (§16). An installed plugin's engine is a package, `packages/plugin-<id>/`,
  held to its own release manifest (`packages/plugin-<id>/release.json`, keyed `plugin` where the
  kit's is keyed `kit`), and recorded by that manifest and its surface in `.rocketflare.json`.
  `kit:verify` and the guard treat it as they treat a kit package; `pnpm plugin upgrade` merges it
  the same way; a kit upgrade never writes it (13.7). A `packages/plugin-*` folder with neither a
  release manifest nor a surface recording it as installed from a release is the app's own
  plugin: not checked. So is one whose surface records it as the app's own (`appOwned`, or
  `source.repo` `.`): `plugin convert` writes the manifest so its author can publish it. The kit's own
  example plugin, `packages/plugin-example-feature/`, is held to the KIT's release manifest instead
  (it has no `release.json` of its own), so it is checked and upgraded as a kit package (§16).

### 13.2 `kit:verify`: what the app changed

`pnpm kit:verify` is the gate's first step. It reports which package files differ from the release
the app is on (`kit.version`); in an app it fails only on a conflict marker an upgrade left, or
when it cannot read the tree. It reads the **release manifest**, `packages/kit-tools/release.json`:
for each kit package, its name, version, resolved third-party versions (`dependencies` and
`devDependencies`), a digest, and the sha256 of every file git lists under `packages/kit-*/`
(tests, READMEs and `CLAUDE.md` included; the manifest leaves itself out). The kit commits it and
checks it fresh; an app receives it and never edits it, and in an app its `kit.version` must be
the one `.rocketflare.json` names. There is no lock: the release manifests and `.rocketflare.json`
are the record. A `.rocketflare.lock.json` an app on 1.0–1.5 kept is a note, deleted by its next
upgrade (13.7).

It reports:

1. each package file that is not the release's bytes: `edited`, `removed` or `added`;
2. a conflict marker block (`conflict-markers`, exit 1) in an edited package file or a file an
   upgrade's `.upgrade/<version>/state.json` `conflicted` names: the upgrade is not done;
3. dependency drift: `pnpm-lock.yaml` resolving a package's runtime dependencies to other versions
   than the release's (unless pnpm's own `overrides` pins the name), one line each, never a
   difference.

An edited file is the app's to keep: `pnpm kit:upgrade` merges the kit's later changes into it
(13.7), and the report names the edited packages, whose own tests `pnpm test --kit <folder>`
runs over the app (the gate does not; 13.6). It counts every file under a
package, git-ignored ones included (an ignored `x.js` beside `x.ts` would shadow it), less build
output and dependencies. Exit 0: clean, or differences reported. Exit 1 on a conflict marker, or under `--strict` when
anything differs. Exit 2 means it cannot verify: no manifest, a manifest of another release than
`kit.version`, a `release.json` or `.rocketflare.json` of a format newer than it reads, or line
endings git rewrote (`core.autocrlf`,
with the command that checks the files out again). It needs no git: without one it walks the folders. An installed plugin package is
checked against its own release manifest, whose version must be the package's; the
report names it `plugin-<id> (plugin <id> <version>)` and lists the app's own plugins as not
checked. `--json` prints the report (each difference with its `kind`). In the kit repository
the gate runs it `--strict`: there a difference means a stale manifest, so an edit under
`packages/kit-*` is followed by regenerating it.

### 13.3 Changing kit behaviour

Prefer, in this order:

- **The public API.** Most changes need nothing more: a domain's or a plugin's slots (§16, §20),
  `@rocketflare/kit-sdk`, the packages' public subpaths, config vars, the role matrix
  (`docs/ROLES.md`), the theme tokens.
- **The scaffold.** It is already the app's: change a route, a page or `kit.ts` directly, or add a
  file of the app's own beside it, wired in with one line.
- **The package file itself**, when neither carries the change. Editing a kit package is allowed
  and supported, though not preferred: edit it in place, with no record to write. Then run the
  package's own tests over the app, `pnpm test --kit <folder>`, and judge each failure: the change
  you meant (the kit's test pinned the old behaviour) or a bug in the edit. Pin the edit in the
  app's own tests (`apps/web/tests/`), which the gate runs; the package's tests it never does.
  `kit:upgrade` merges the edit (13.7). Tell the person what changed and why; a kit bug or a missing
  seam is worth an issue or a pull request to the kit.

### 13.4 An edited package file

An edit to a kit package file costs the app a merge at each upgrade, nothing more:

- the guard lets the first edit to the path in a session through with a note, never a refusal
  (13.5);
- `kit:verify` lists it as `edited` and exits 0 (13.2);
- the package's own tests stay out of the app's gate (13.6): `pnpm test --kit <folder>` runs them
  over this app, after the edit and after each upgrade that merges a release into it
  (`/rf-upgrade` does: 13.7). Each failure is judged, the intended change or a bug, never a gate
  failure; what the edit changed is pinned in the app's own tests, which the gate runs;
- `kit:upgrade` merges the release's change into it three ways; a conflict is resolved in that
  upgrade, as in a git merge, and nothing records it after (13.7).

`.rocketflare.json` carries `format: 1` (absent reads as 1); `kit:verify` and `kit:upgrade`
refuse a newer one, naming the later tools that wrote it, and the guard stays silent rather than
misread it. Keys an older release wrote and this one no longer reads (`ownership`, `overrides`,
`neverPort`, `manual`, `localEdits`) are ignored; `kit:upgrade` removes the first four.

### 13.5 The guard

`packages/kit-tools/bin/guard.mjs`, one Claude Code hook entry for `SessionStart`, `PreToolUse`,
`PostToolUse` and `Stop`. Its map (`packages/kit-tools/src/guard/internal/kit-guard-rules.mjs`)
has four tiers, checked in this order:

| Tier | Paths | What happens |
| --- | --- | --- |
| **generated** | worker types, `docs/plugin-api.md`, the unit doors, the migration journal, `pnpm-lock.yaml`, `release.json` (the kit's and each installed plugin's), the plugin barrels | refused every time, naming the command that regenerates it |
| **package** | every file under `packages/kit-*/` and `packages/plugin-*/`, their `README.md` and `CLAUDE.md` included | never refused: the first edit to a path in a session goes through with a note beside it (PreToolUse context): editing a package is allowed and supported, though not preferred; prefer the public API or the scaffold (the seam that usually fits); run `pnpm test --kit <folder>` and judge each failure; pin the edit in the app's own tests; `kit:upgrade` merges the edit. Silent for the app's own plugin |
| **open** | the examples, Home and its registries, the theme tokens and logo, `docs/design/`, the app's guidance, and every path no rule names | no friction |
| **steer** | scaffold the kit ships and an app often changes: the Worker entry, `api/index.ts`, the auth routes, the plugin seam files, the kit's route files, the kit's guidance | the first edit in a session is refused once with the seam that usually fits; made again, it goes through. No record: the file is the app's |

At `Stop`, package files changed in the working tree (by any tool, Bash included) are a notice,
said once: they are the app's edits, `kit:upgrade` merges them, and it names the command that runs
their packages' tests; it never holds the turn. The same hook runs the UI lint (`pnpm design:lint`, `.claude/rules/kit/ui.md`):
in the kit repository a ban in a file changed in the session holds the `Stop` once; in an app it is
a `⚠` warning at `Stop`, said once, and never holds it. Run as a command, a ban likewise fails only
in the kit repository; in an app it prints as a `⚠` warning and exits 0. The core half runs in an
app (`app != null`) or with `ROCKETFLARE_GUARD=1`; the UI lint wherever the guard is on.
`guard.enabled: false` in `.rocketflare.json`, or `ROCKETFLARE_GUARD=0`, turns both off.

### 13.6 The gate in an app

`pnpm gate` runs verify → lint → typecheck → test → build, the same command in the kit, in an app
and in CI. What it reads differs:

- **The app's own tests always run**: the examples' tests and the tests it writes, all under
  `apps/` (the conformance suites over the app as composed are kit checks, below). An app test
  asserts over what the app composes, never over the kit's list: `@rocketflare/kit-testkit`'s
  `fixtures/composition` gives `composes(unit)` and `composedUnits()`, and a conformance suite named
  for a unit (`conformance(…, { unit })`) runs only when the app composes it.
- **A package's own tests** (`packages/<id>/tests/<project>/`) run in the kit for every package,
  and never in an app's gate, an edited package's included: they prove the kit's code, and ran
  when the kit released it. They run over the test kit's **fixture app**
  (`packages/kit-testkit/kit-app/`, the kit's scaffold with no domain and no plugin, on the
  checkout's second test database `<test db>_kit`), never over the checkout's app, so they mean the
  same in every app and may pin the kit's defaults (kit-evals' run in the evals' unit project:
  they name no app module). `pnpm test --kit <folder>[,<folder>…]|all` (or
  `TEST_KIT_PACKAGES`, the same switch) runs them for one pass: after an app edits a package
  (`kit:verify` lists a file edited, added or removed; a Markdown file alone does not count),
  and after an upgrade merges a release into the edit (`/rf-upgrade` runs them, 13.7).
  A failure there is judged, not a gate failure: the change the edit meant (the kit's test pinned
  the old behaviour), or a bug in the edit or the merge. What the edit changed is pinned in the
  app's own tests, which the gate runs. The answer is
  `packages/kit-tools/src/gate/test-tiers.mjs`, which reads `kit:verify`'s report when the tests
  are collected; `pnpm test`, `pnpm gate` and `pnpm gate --list` print it in one line, naming each
  edited package with its `pnpm test --kit` command (`edited` in `--list --json`). In writing, an app's tsconfig includes name no package tests and Biome's skip list names
  every kit and installed plugin package (`node packages/kit-tools/bin/test-tiers.mjs --write`
  rewrites them from the repository and its packages). A package test reads nothing outside its
  package, the test kit and the fixture app: a claim about a checkout is a kit-only test.
- **The kit checks always run: the always tier.** Harm checks whose bodies are the kit's run in the
  kit and in every app from `packages/kit-testkit/checks/<kind>/`, with no file of the app's and
  whatever `--kit` asks for: `testTiers(root).always` lists the folders, the test kit's
  `testDirs` appends each to the web projects of its kind (`api`, `config`, `driver`), and the web tsconfig
  includes `../../packages/kit-testkit/checks/**/*` in the kit and in every app. The collection
  does not rest on the app's `vitest.config.ts`: `pnpm test` hands vitest the test kit's config
  (`setup/app-vitest.config.ts`), which loads the app's and puts every check its projects leave
  out into the project of its kind (`collectAlwaysTier`), with a `⚠ [kit-check] always-tier` line
  naming the include to take (a config edited before 1.6, its `driver` project naming only
  the app's own driver folder); a project a check needs that the config lacks fails the run. A check reads the
  app only through the test kit (`testApp()`, `composedUnits()`); what only the app can say goes in
  `apps/web/src/kit-checks.ts` (`export default defineKitChecks({ … })`, kit-contracts' `checks`),
  one key per check that reads an input, each entry with its reason, loaded by `tests/test-app.ts`
  (`checks`) and read through the test kit's `kitChecks()`. A key no check reads, or an entry
  without a reason, fails; an app whose `tests/test-app.ts` hands no loader reads none, with a
  warning. `pnpm test`, `pnpm gate` and `pnpm gate --list` print what the tier collects and the
  inputs it read (`kitChecks` in `--list --json`), and one `⚠` line per file of a check's code
  (`checks/`, the test kit's `src/conformance/`, kit-tools' `src/checks/`) `kit:verify` lists an
  edit to: the check's verdict is then the app's, which is never a failure in itself.
  - **The driver seam is harm only where the app runs two drivers.** The `driver` project runs the
    database suites (`checks/driver/`) under the suite driver. The drivers an app runs are each
    toml's `DATABASE_DRIVER` (missing = postgres) and its tests' (`GATE_SUITE_DRIVER`, else
    postgres): with two, a hole passes the tests and fails a deployment, so `pnpm test` runs the
    project again under the other driver and its failure fails the run (the kit: `neon` deployed,
    `postgres` tested). With one, that pass is skipped and a `⚠ [kit-check] driver-seam` line says
    why (`driverSeam` in `test-tiers.mjs`, `checkSeverity('kit-choice')`: the kit runs it anyway).
  - **The api checks** (`checks/api/`, the `api` projects) run over the app's database and routes:
    RLS coverage (`rls-coverage`), the roles suite over the app's matrix (`roles-conformance`), the
    route suites over its routes (`route-conformance`, in `api-fixtures`; inputs `routeWaivers`, a
    case the app changed on purpose by its key → why, and `routeFeatures`, an `environmentGated`
    flag of the app's own its deployment ships → why, shipped beside `mcp` so a kit route mounted
    behind it answers as deployed; one naming no such flag fails), every prefix the composed units own answering
    the JSON envelope (`api-prefixes`), the schema invariants (`schema-invariants`) and the agents'
    recorded runs (`agent-recordings`; input `agentRecordings`, the folders, default
    `tests/agent-recordings`). All fail, except two kit choices: a middleware registered twice on a
    mount (`middleware-once`), and on the app's OWN tables (not the kit packages' schema slices) a
    naive `timestamp` or a non-uuid `id` (`schema-invariants`), each a `⚠ [kit-check] <id>` line in
    an app. The sign-in uniques and the tenant cascade in `schema-invariants` fail everywhere.
  - **The platform suites are the kit's** (its Cloudflare platform and the in-memory fakes, run
    by the kit's own tests): no app choice fails them. An app whose `src/kit.ts`
    builds another platform (`<name>Platform(…)`, `platformOf`) collects `checks/platform/` too,
    which runs every suite over the implementations its `tests/test-app.ts` hands in (`platform`)
    and fails a suite it says nothing of (`null` says its platform has no such capability).
  - **The config checks are harm or opinion** (`checks/config/`; their scanners are kit-tools'
    `src/checks/`). Harm fails everywhere: the Worker's global scope, Node-only APIs in the Worker's
    source, the driver seam (where two drivers run), tenant queries off the unscoped allow-list, a
    NEW unguarded instance check, content in a job payload, tool egress and governance, binding and
    queue parity between the tomls, the test-kit alias, the shell's CSP, the dev server's files,
    the isolation contract, the unit boundaries of a plugin or kit code, the installed plugins'
    slots. Opinion, the kit's choice of how an app is built, fails in the kit and in an app is a
    `⚠ [kit-check] <id>` line (`checkSeverity('kit-choice')`, the test kit's `kitChoice`): an
    import between the app's own domains past `dependsOn` or `public.ts`, what `packages/shared`
    imports and reaches, the single copy of React and its chunks, the UI sources, the module
    registry's flags, the queue and Worker naming conventions, the roles table, a stale entry in a
    list the kit owns. The app's own exemptions are `kit-checks.ts` keys, each failure naming its
    key: `unscopedAllowlist` and `nodeApiExempt` (a file, relative to `apps/web`),
    `jobPayloadAllowlist` (`<type>.<field>`), `instanceCheckGates` (`'<file>: <action>
    <Subject>'`), `sharedImports` (a package), `wranglerParity` (a top-level key or `vars.<NAME>`),
    `unprovisionedEnvironments` (`production` or `staging`, an environment the app never
    provisions: its placeholder ids stay allowed under `REQUIRE_PROVISIONED=1`).
    An exemption no finding uses fails. A pin of the kit's own scaffold (its seed entry, its agent
    forms, its brand's config defaults, the `@KIT.md` line of its `CLAUDE.md` stubs) is kit-only.
- **The app's own plugin packages' tests always run** (`packages/plugin-<id>/tests/`, a plugin the
  app wrote or converted, 13.5): they are the app's code, like a domain's. The tiers list them as
  `own`, the web tsconfig includes them, and `pnpm test` prints them at the end of its line.
- **Biome** lints the scaffold and the app's own plugin packages: every kit and installed plugin
  package is skipped, edited or not, so the app's lint settings cannot fail the kit's code.
- **An app receives no tests of the kit's scaffold.** The kit's tests of its own pages, routes and
  assembly (its sign-in, settings and agent pages, its default nav and exact units, its shell's
  identity) run in the kit repository only: no app choice can fail them except changing the
  thing they pin, so in an app they would only pin the kit's choices. A fresh copy's `apps/*/tests/`
  holds the examples' tests (deleted with them) and the harness (`tests/test-app.ts`, the setups,
  `renderWithProviders`). An app that changes a page writes its own test for it, in its own
  `tests/` folder; the kit's test of that page in the release it came from is a starting point to
  copy (`/rf-how-do-i` finds it). An app upgraded from 1.5 or earlier loses each scaffold test it
  never edited; one it edited stays, and is the app's own test from then on.
- **The kit's look rules warn in an app** and fail only in the kit repository: chunk discipline
  (7; UI bundle ceilings only ever warn, in the kit repository too), contrast below a floor (the `contrast` kit check, `design:docs --contrast`),
  and a `pnpm design:lint` ban (`.claude/rules/kit/ui.md` "Visual quality"), each printed as a `⚠`
  line, and the guard's `Stop` says it without holding the turn (13.5). Only a real limit fails an
  app (a missing token, protobuf in a chunk, a stale build report). One switch decides which side a
  check is on: `checkSeverity` in `packages/kit-tools/src/repository/kit-repository.mjs` (harm and
  real limits fail everywhere; a kit choice fails only in the kit repository).

### 13.7 Upgrading within 1.x

`pnpm kit:upgrade [--to X.Y.Z] [--apply] [--no-fetch]`
(`packages/kit-tools/bin/upgrade.mjs`). Without `--apply` it plans: it writes only under
`.upgrade/` and says exactly what `--apply` would do. **Every merge is three ways from the base
release** (`kit.version`): a kit package file the app edited is merged with the release's
change, a conflict resolved in the upgrade as in a git merge; a scaffold file the app changed is
merged too, and where that conflicts left as it is with the kit's change offered as a suggestion.
Nothing is recorded between upgrades: the next one merges from the release this one lands on.

**Before anything, it refuses** (exit 1, nothing written to the app, the reason and the ways out
printed) only when it cannot act safely: `.rocketflare.json` is missing or of a newer format; the
app is below 1.0.0 (13.8); a retired lock is unreadable, or names a held file whose release cannot
be read; the tree is not a git checkout, or
not clean; `.upgrade/` is not git-ignored; `kit.repo` is not set or cannot be read; or the target is not a release or is older than
the app's. On the same release it prints `Already on …`. An edited kit package is not a refusal.
Every refusal, with its way out: `/rf-upgrade` step 2.

**Then it fetches and checks.** It fetches `kit.repo` into `.upgrade/kit.git`. `kit.repo` may be
a mirror of the kit (an internal git server) as long as it carries the release tags. A release tag
that `kit.repo` now names at another commit than the mirror holds is refused, naming both commits:
a release tag never moves. It writes the app's release and the target under
`.upgrade/<version>/tree/`, refuses any path that is not a plain file inside the repository (and a
submodule), and checks each tree against its own `release.json`, two paths that differ only by
case included. **The target's upgrader
decides:** the app's `kit:upgrade` hands the run to the target release's `bin/upgrade.mjs`, so a
fix to the upgrader reaches the upgrade that crosses it.
The hand-over line says so: from there the release's code runs on the machine, plan included.
Releases are not signed (signing is planned with the long-term-support versions): the checks prove
a release whole against its own manifest, not who published it, and the report names the commit.

**The plan refuses too** (in the report, each with a code), where it cannot write safely: a
release that renames a file by case only (git on macOS or Windows records no change); a write
through a symlink, onto a file where a folder must be, or into a folder that is read-only; and a
write to a path the app's `.gitignore` ignores, which git would neither show nor undo. Every path
is checked as the plan leaves the disk, its deletions done first. **Installed plugins**: the
upgrade never writes a plugin package or its record; it asks of each plugin whether it fits the target (`comparePluginWithKit`,
`packages/kit-tools/src/upgrade/plugin-compat.mjs`), and one that does not is an item in the
report (the members named, the ways to settle it); a target that ships a package in a plugin's
folder refuses (`plugin-clash`). It reads the target release's ledger by name and the plugin's
`"kit"` range (§16): a name the target removed, or a target outside the range, is the item. Where
it cannot compare (a release with no ledger, or a plugin with no `"kit"` range) the answer is
`cannot-compare`: a warning in the plan and before an apply, never a refusal.

**What happens to each kind of file:**

| Kind | On upgrade |
| --- | --- |
| Kit package file the app has not changed | replaced by the target's file (it hashes as the base release lists it) |
| Kit package file the app changed | merged three ways (`git merge-file`: the base release's file, the app's, the target's) and the clean result written. A clean merge of a code file is parsed (`oxc-parser`, from the app's `node_modules`), and one that holds a name more often than both sides do (a block, a config var, a member the app and the release each added, in different places) is a conflict, each name and its lines in its why: a top-level declaration or import, an export, a key of one object literal (a vars schema's `z.object({ … })`), a member of one interface, type literal or class; so is a merge that does not parse when each side does. Without the parser (or when a side does not parse), the top-level declarations and exports are counted by line, and the plan says so once and the report lists each such file and why (`packages.lineCountOnly`). A text conflict is written into the app's file with git's markers (`this app` / `release <target>`), an item of kind `conflict` named in `state.json` `conflicted`, which `kit:verify` fails on until it is resolved. One that cannot carry markers (a binary, a link or folder, a clean merge `mergeBreaks` objects to, including a TOML or JSON file that repeats a key) keeps the app's file, the kit's side under `.upgrade/<version>/conflicts/`, an item of kind `conflict-kept`: its change is not offered again (`packages/kit-tools/src/upgrade/package-merge.mjs`; `plugin upgrade` applies the same rule to a plugin package) |
| Scaffold file the app has not changed | replaced by the target's file in the app's names, when it is the base release's file rendered as the rename rendered it. A file that already is the target's, rendered, is current: no item, no diff |
| Scaffold file the app changed (one the rename wrote that the render does not reproduce included) | merged three ways, the base release rendered, the app's, the target rendered: a clean merge `mergeBreaks` passes is written (`scaffold.merged`); anything else leaves the app's file as it is, never with markers, and is a `scaffold-suggestion` item, the kit's diff under `.upgrade/<version>/suggestions/`. A `package.json` whose lines do not merge (scripts the app keeps sorted, or in its own order) is merged by key at every depth (`packages/kit-tools/src/upgrade/json-merge.mjs`): each key the kit changed and the app did not takes the release's value (added, replaced, removed), each the app changed alone is kept, the app's key order and layout kept and a new key put in sorted place or beside its neighbour; the merge is written (`scaffold.merged`, `byKey`), and a key both changed keeps the app's value and is a `scaffold-suggestion` for that key alone (`keys`, each key's two values in `<path>.conflict`) |
| Scaffold file the app deleted | stays deleted; the kit's diff is written |
| New file in the release | added, unless the app already has a file there, or it belongs to an example or feature the app removed, or to an example new in the release |
| File the release deleted | deleted if untouched; kept, with the diff, if the app changed it |
| Generated files | regenerated |
| Database | a migration file written by `drizzle-kit generate` when a table changed (never a database); SQL supplements run at the next `db:migrate` (§4) |
| `.rocketflare.json` | only `kit` and `history`; the app's keys are never taken from the release. Keys the kit moved to `packages/kit-tools/kit.json` and the retired keys (`ownership`, `overrides`, `neverPort`, `manual`) are removed with their `$` notes; a moved key the app had changed is a `kit-list-edited` item |
| `.rocketflare.lock.json` (an app on 1.0–1.5) | read once: each file it `held` is merged from the release its record names, so no change it missed is lost; then deleted, its records listed under "Retired records" |

The app's assembly (`src/kit.ts`), its prompt text (`src/app-prompts.ts`), the unit lists and the
app's guidance (`CLAUDE.md`, `.claude/rules/app/`, `docs/app/`) are never written, merged or not:
a kit change to one is a diff in the report, even while the app has not changed it. A release that first ships one
the app already has leaves the app's file and reports the release's as a diff, never a collision. **One
exception, a porting-note step that is one exact edit** in a file the upgrade never writes (a
wrangler toml, `src/kit.ts`): the upgrade makes it where the lines it anchors on are still the
kit's (`packages/kit-tools/src/upgrade/anchored-edits.mjs`: 1.3.0's `/__internal` patterns in both
tomls, 1.4.0's `createKitAiUnit(appPrompts)`), lists it under "Porting-note steps the upgrade
made" (JSON `scaffold.patched`, `anchoredEdits`) and the step as done, and drops a file whose whole
kit change it made from the diffs to carry over. Where the app's lines differ the step stays the
person's, with why (`left` on its `porting-note` item). A kit guidance file (`KIT.md`, `.claude/rules/kit/`, an `rf-*` skill, a kit document) is
scaffold like any other: replaced while the app has not changed it, merged or suggested otherwise.

**Gated steps.** A porting-note step may end `<!-- applies: <condition> -->` (`always`, `info`,
`edited <path>`, `exists <path>`, `grep <glob> <regex>`, `absent <glob> <regex>`;
`packages/kit-tools/src/upgrade/step-conditions.mjs`). `edited` reads only files the base
release shipped (the app's own files, and an example's the app removed, never count); `grep`
counts only matches the app wrote (in its own files, or added to the kit's), never untouched kit
scaffold; `absent` is true when no file under the glob matches. A false condition makes the step
`not-applicable`, one line in the report and never an item; `info` lists it under "New in this
release"; a step with no condition, or one the upgrader cannot read (with a warning), is an item
for every app. A step is done by the upgrade only where every file it names was written whole as
the kit's (replaced, added, taken by `take-kit`); a merged file still carries the app's edit, so
a step naming it, or gated `edited` on a file not written whole, stays an item, unless its done
test matches the tree the upgrade leaves: `; done: <glob> <regex>` after the condition, or an
`absent` condition's own glob and regex (the step adds what the app lacked). Then a clean merge
carried the change in, and the step is done (`by: 'present'`). Its `how` says what put the
change there, and the report words it: `merged` "in place after the merge"; `replaced`, `added`
or `edited` "done by the upgrade" (it wrote the release's file, or made the step's edit); `kept`
"already in the app's file" (a file the upgrade did not write). The report's `.rocketflare.json`
section names each surface the release changed (`manifestKeys.surfaces`: added, removed, or the
fields that moved, such as the vendored plugin's `source.version 1.8.0 → 1.9.0`).
`edited <path>; resolve: take-kit` writes the release's file in place of the
app's edit and saves the app's under `.upgrade/<version>/released-edits/`, listed under "Files
taken from the kit".

**`--apply`** checks the tree is still clean, writes every file (each beside itself, then renamed
into place), then runs, stopping at the first failure: `pnpm install`; the scaffold
files it replaced or added formatted by the release's Biome as the install left it (a merged file
is left as merged); the generators (`plugin-api-doc`, `unit-doors`, `pnpm types`); `drizzle-kit generate
--name kit-<version>`, with no terminal: a question it would ask is an item, and each statement of
the new migration that is not plainly additive is an item; and `test-tiers --write` (the plan
already wrote the tiers files in the form it writes, the app's own plugin packages and the
packages it holds read from the app, so it finds nothing to change; it names a file as rewritten
only when the file's text changes). While a
file it wrote holds conflict markers, the commands that parse the sources (`plugin-api-doc`,
`unit-doors`, `drizzle-kit generate`) are deferred, not failed: the rest run, a
`commands-deferred` item and the report name them to run once the markers are gone, and the exit
is 0 (1 is a refusal or a command that failed). It never commits and never runs the gate: its last line
says how many items are left, the conflicts to resolve first, and that the gate has not run.
"Done" (every item settled, no conflict marker left, `pnpm gate` green) is `/rf-upgrade`'s to
judge. `--no-gate` is accepted and
does nothing. `.upgrade/<version>/state.json` records how far it got.

**The report**, `.upgrade/<version>/report.md` for a person and `report.json` for an agent (its
shape is fixed: fields may be added, none renamed). `report.json` `items` is the contract with the
agent: what is left, each with a `kind`, its `files` and the diff or conflict to read; a moved
test's exemptions first (below), then package conflicts (`conflict`, `conflict-kept`), then
plugins, then the other package files kept, then each edited package's tests to run
(`package-tests`), then scaffold suggestions, then the rest (porting-note steps that apply,
dependencies). The Markdown opens with the release's own `/rf-upgrade` skill to read first, the
count and the conflicts, then one section per class, each naming its files. **Files that run
code** comes next (JSON `runsCode`), and the plan prints it too, before
`--apply` is asked for: every scaffold file the upgrade replaces, adds, merges, removes, or
leaves alone with a diff that runs without the app importing it, with what triggers it. A replaced hook or
workflow is ordinary scaffold, replaced like any file the app has not changed, and its content
then runs on its own (an agent hook at the next session, a workflow at the next push), so the
person reads it first. The set is one list of rules with a reason each
(`packages/kit-tools/src/upgrade/runs-code.mjs`): `.claude/settings.json` and the scripts under
`.claude/` a hook or skill runs, `.mcp.json`, the workflows and actions under `.github/`, git
hooks (`.husky/`, lefthook, pre-commit), a `package.json` whose `scripts` changed (each command,
old and new), `.npmrc` and `pnpm-workspace.yaml`, tool configs (`*.config.ts` and the like),
`scripts/` and `apps/*/scripts/`, shell scripts, Dockerfiles, compose files and
`.devcontainer/`, and a wrangler toml whose `[build]` changed. The section is absent when the list
is empty. Then: plugins, kit packages (merged, kept), scaffold replaced, added, removed, merged,
suggested, own since birth, deleted by the app, new files skipped, files taken from the kit,
`.rocketflare.json`, retired records, regenerated files, dependencies, database, export changes,
the porting notes' steps (those that do not apply counted, `info` ones under "New in this
release"), and the commands with their state. The diffs it names are under
`.upgrade/<version>/` (`diffs/`, `conflicts/`, `suggestions/`, `released-edits/`).

**Edited packages' tests.** For each kit package a release was merged into where the app had
edited it (a file merged, conflicted, kept against the release's removal, or the app's own file where
the release adds one), the report names `pnpm test --kit <folder>` (item `package-tests`), since
the gate never runs them (13.6). `/rf-upgrade` runs each after `--apply` and walks every failure
with the person as an item to judge: the edit's intended change (then pinned in the app's own
tests), or a bug in the edit or the merge.

**Moved tests** (onto 1.6). A test file the release took out of the app's scaffold (a harm check
now in the always tier, a test of the kit's own scaffold now kit-only, a package's own test) is a
file the release deleted: removed when untouched, kept when the app changed it. Either way the
report gives its why from `packages/kit-tools/src/upgrade/moved-tests.mjs`: where it went, and for
a kept copy what to do (its own cases to a test of the app's own, its exemptions to
`apps/web/src/kit-checks.ts`, then delete it). Where a kept copy declares an allow-list the kit
check now reads from `kit-checks.ts` (job payloads' `APP_ALLOWLIST`, the unscoped allow-list's
`APP_UNSCOPED_ALLOWLIST`, the instance checks' `GATES`, the route host's `waive`), the upgrade
writes the entries the app added (those the base release's file did not hold) into
`kit-checks.ts` under the check's key (`jobPayloadAllowlist`, `unscopedAllowlist`,
`instanceCheckGates`, `routeWaivers`), each group marked `// carried from <file>`, and lists the
move first (`kit-checks-moved`, JSON `kitChecks`): until the entries are there the kit check
fails. A list it cannot read as plain string entries (a spread, a computed value) is a
`kit-checks-by-hand` item, never guessed.

**Undo:** `git checkout -- . && git clean -fd`, then `pnpm install`. The tree was clean when it
began and nothing outside it but the ignored `.upgrade/` was written. Once the gate runs (after
the upgrade, by the agent), its tests migrate this checkout's test database to the release's
schema, which git does not undo (drop that database before the next run). `.upgrade/` is a cache:
deleting it is always safe.

### 13.8 Crossing from 0.x: the replant

An app on 0.x does not upgrade to 1.0.0. It replants: a new 1.0 app is made on a branch of the
old app's repository, in its own worktree, and the old app's own code, settings and migrations are
carried into it; each edit the app made to kit code is then re-made one item at a time, by the
seam that replaced it or as a direct edit to the package file (a 0.x copy's recorded patch file is
applied once and dropped). The replant's tools and its guide are in a checkout
of the kit at 1.0.0, never in an app. What an app sees of it:

- 0.52.3's `kit:upgrade` refuses any target from 1.0.0 on, whatever the flags, and with no `--to`
  offers the newest 0.x release. An older 0.x upgrader hands its run to the target release's
  `scripts/upgrade.mjs`, which in 1.x releases is a refuser: it prints the replant guide (the
  clone, the install and the first command, with the app's paths and its kit repository filled
  in; below 0.51.0, first the newest 0.x release), exits 1 and writes nothing. The kit keeps that
  file for this purpose; an app made from 1.0 does not have it.
- The SessionStart update check tells a 0.x app that 1.0 is a replant, not an upgrade, and offers
  only the newest 0.x release. 0.x apps are served by the `0.52` maintenance line (cut from tag
  0.52.4), which takes security fixes only until every copy is replanted.
- The replant's database step ships in 1.0.0's kit-tools: `.rocketflare.json` `replanted`
  (`{ from, at, legacyRole }`, written once by the replant, kept by `kit:upgrade`) makes the role
  phase rename the app's 0.x role to `rocketflare_app` when the old role alone exists, and refuse
  when that is unsafe (`docs/RLS.md` "After a replant"). The carried migrations name the new role:
  a 0.x folder naming the old one cannot build a fresh database where only `rocketflare_app`
  exists.
- 1.0.0 is the release a replant lands on. Its porting note says `replant: true` and opens with
  that notice; it is the one release exempt from the rule that a breaking change ships an app step
  (13.10).

### 13.9 How an app is born

`packages/kit-tools/bin/rename.mjs` turns a clone of the kit into an app (`/rf-adapt` drives it).

- **`.rocketflare.json`** holds what a person writes or reads: its `format` (1), the kit it came
  from (`{ name, repo, version, commit }`; `repo` may be a mirror that carries the kit's release
  tags), the app's names (`app`; null means "this is the kit", asked only through
  `readManifest()`), `history`, `guard`, `defaultPlugins`, `secrets`
  (the Worker secrets the app and its domains read, by name: `docs/DEPLOY.md`),
  `allowedSecretNames` (well-known credential names a declared secret may use), the plugins it
  installed (`surfaces`), `replanted` and `kitOnlyScripts`. `kit:upgrade` updates only `kit` and
  `history`. The kit's own lists (its example and feature surfaces, `retiredSurfaces`, `kitOnly`,
  `core`, `guidance`) are `packages/kit-tools/kit.json`, a package file; `readManifest()` folds
  both into one view.
- **No lock is written** (13.2). The rename skips every kit package, so the app's first
  `kit:verify` is clean.
- **Kit-only files** (`kitOnly`) are true of the kit repository and of nothing made from it: its
  own tests (projects `kit-only` and `kit-only-ui`), its workflows, its maintainer scripts, its
  contributor documents and the pending porting notes. The rename deletes them, with every `package.json` script and `.claude/settings.json` hook
  that names one, and records the removed scripts as `kitOnlyScripts` (which `/rf-agent-docs`
  reads); the kit proves on a renamed copy that none is left. The tooling an app runs is kit-tools', tested in
  `packages/kit-tools/tests/`.
- **Guidance has one owner per file** (`guidance` in `kit.json`). The kit's: the root and
  every per-directory `KIT.md`, `.claude/rules/kit/`, the `rf-*` skills, and the kit's documents
  (`SETUP.md`, `docs/CONCEPTS.md`, `docs/DEPLOY.md`, `docs/RLS.md`, `docs/ROLES.md` and the rest
  of the list). The app's: every `CLAUDE.md`, which opens with `@KIT.md` so Claude Code loads the
  kit's text first (an import counts against the 40,000-character cap as a file of its own),
  `.claude/rules/app/`, its own skills, and `docs/app/`. A plugin's guidance is the plugin's.
  **An app extends a kit skill** in `docs/app/skills/<skill>.md` (`docs/app/skills/rf-provision.md`:
  "production only, never staging"): every `rf-*` skill opens by telling the agent to read that
  file, if it exists, before it starts. The app's file adds steps and may narrow the skill, but
  never relaxes the skill's non-negotiables, which the line names per skill (`/rf-provision` is
  user-invoked only and never prints a secret; `/rf-security` agrees mode and budget first;
  `/rf-plugin` and `/rf-upgrade` show the plan before `--apply`); there the skill wins. The kit's skill
  stays the kit's bytes, so the upgrade keeps replacing it; `/rf-agent-docs`'s check fails such a
  file that names no skill and warns on one its skill does not read.
  `.claude/settings.json` stays the app's: each kit hook entry calls a kit-tools bin. In a fresh
  app every `CLAUDE.md` is a stub: the import and an ownership comment (the root adds `## This
  app`, which `/rf-adapt` fills). The 0.x line moved an app's text out of kit guidance files
  (`packages/kit-tools/src/upgrade/guidance-split.mjs`); the 1.x upgrader does not.
- **Runtime names: the app's, and the kit's.** Kit code names no app. The app's names arrive as
  config or from its own files: `APP_SLUG` (`src/brand.ts` `slug`) gives the jobs queue
  `<slug>-jobs` and the API-key prefix; `APP_NAME` and `EMAIL_FROM` default from `BRAND.name`; the
  CLI's command, env prefix and config directory are the `NAMES` literal in `apps/cli/src/cli.ts`.
  The kit's own names are the same in every app (`KIT.fixed`, `KIT.fixedPatterns`): `KIT_NAME`,
  the `rocketflare.<x>` span attributes and Symbols, the signed-state label, the eval targets, the
  tooling switches, the kit's two default theme names (an app's own list renames them in
  `ui/themes.ts`, §7). The kit-only `runtime-names-guard.test.ts` fails on any
  other mention of the kit in package source.
- **An app's version is its own.** The rename restarts the root `package.json` version at `0.1.0`
  and empties `CHANGELOG.md`. Which kit it came from lives in `.rocketflare.json` `kit.version`
  alone. An app releases by bumping its root version and tagging.
- **No test judges the checkout it runs in.** App tests travel into every app, renamed and
  provisioned with real ids, so the toml patcher's tests run on a snapshot of the shipped tomls;
  the kit's own files are judged by `kit.yml` and the kit-only tests.

### 13.10 Releases and porting notes (the kit repository)

- One porting note per release, `docs/upgrades/X.Y.Z.md` (front matter and four headings,
  `docs/upgrades/README.md`). A pending change is a fragment, `docs/upgrades/unreleased/<slug>.md`,
  one per change so parallel work never conflicts. `kit.yml` fails a change to `apps/**` or
  `packages/**` without one; the tag gate refuses a release without its note or with a fragment
  left over. `pnpm kit:release` folds the fragments into the note, stamps the version, writes the
  release manifest and deletes the fragments.
- A release is refused while a file under `packages/kit-*` is untracked (the manifest would list
  it and the tag would not hold it) or one was renamed by case only since the previous release,
  and its tree is checked with `--verify-release` before the tag, as every app's upgrade checks
  what it fetches.
- A breaking change reaches an app as its porting note's steps, which the upgrade report shows the
  person; there is no registered app-side step.
- `kit:upgrade` reads the notes from the release tree, not from the app's `docs/upgrades/`, and
  puts each note's "How to apply" in the report. An app writes no porting note.
- **Released history is never rewritten**: every app pins a kit commit, and a force-push to a
  released tag orphans every app made from it.

### 13.11 Around the app's life

- **Starting with a design.** `/rf-start` is the one entry point the website names: it runs
  `packages/kit-tools/bin/detach.sh` (records the kit commit, replaces the history; refuses a copy
  already detached), then `/rf-setup`, `/rf-design` and `/rf-adapt`. `/rf-design` asks the shape
  questions that are expensive later (first: which domains, §20), records the options weighed in
  `docs/design/*.md` and `design.json`, runs an independent reviewer, and renders the pages with
  `pnpm design:docs`. `/rf-adapt` reads the names, `docs/design/brand.css` and the licence from
  it; the kit's MIT notice moves to `LICENSES/kit-MIT.txt`.
- **Hearing about releases.** A `SessionStart` hook (`packages/kit-tools/bin/update-check.mjs`)
  compares `kit.version` with the newest tag at `kit.repo` (`git ls-remote`, cached a day in the
  git-ignored `.claude/kit-update-check.json`) and gives Claude one message to relay once, with
  the CHANGELOG summaries and a pointer to `/rf-upgrade`. Apps only, a fresh `startup` only, never
  in CI, silent on any failure; `ROCKETFLARE_UPDATE_CHECK=0` silences it.
- **The kit reminds its maintainers** (kit repository only): two `PreToolUse` hooks on `git
  commit`, `changelog-nudge.mjs` (source changed with no fragment) and `release-site-nudge.mjs`
  (the root version changed: update the website after tagging).
- **The security audit travels** (§18): `/rf-security`, its runner and the sandbox reach every
  app; the rename moves its runs root to `~/.<slug>/security-runs`. `docs/THREAT-MODEL.md` is the
  app's own.

**Known gaps.**

- **The replant** (13.8) has run on real apps, since upgraded through 1.6.1, but not yet on one
  whose published plugins it carries as packages. A 0.x app's packages hold its own names; it also holds data under its own spelling of the RLS role, the test-database stamp and
  the demo seed's salt, which its replant carries.
- **The upgrader** merges line by line: an app edit next to a kit change (adjacent lines)
  conflicts, safe but noisy (in a package file it is resolved in the upgrade; in scaffold it is a
  suggestion). A `conflict-kept` change and a scaffold suggestion are not offered again: the next
  upgrade merges from the release this one landed on. It follows no rename of a file across releases (the old path is removed, the new
  one added; a changed file the release renames keeps the app's copy beside the new one); does not
  run `pnpm db:generate --check` or `pnpm db:migrate` (the report says to); and does not report registry keys a release
  adds or removes. Dependencies are ranges, not a pnpm catalog, so `pnpm install` may resolve
  versions the release was not tested with; `kit:verify` then names each as drift. Plan and `--apply` are separate runs that each derive everything again; what holds them
  to one release is the mirror refusing a moved tag. An `--apply` whose gate ran leaves this
  checkout's test database migrated, which git does not undo.
- **What a release proves.** Releases are not signed (signing is planned with the long-term-support
  versions): an upgrade proves a release whole against its own `release.json` and names its commit,
  not who published it, and the hand-over runs that release's code. A file's executable bit is not
  in `release.json` (a later `modes` key can add it: readers keep keys they do not know).
- **What runs on its own.** A hook, a workflow or a script the app has not changed is replaced like
  any scaffold file, and runs on its own trigger; the report lists them first ("Files that run
  code"), but the list is by rule: a file that runs code some other way is not on it.
- **Exercised on fixtures only**, not on a real app: a jump across two releases, a release that
  removes a package, a scaffold file renamed by a release, a scaffold merge across two upgrades,
  retiring a lock that held files. Not tried at all: Windows paths (a CRLF checkout is refused by `kit:verify` rather than
  handled), two upgrades at once on one checkout, a network failure part way through a fetch.
- **Merging** is text only: a binary package file the app changed is `conflict-kept` whenever the
  release changes it too. An editor backup inside a package (`x.ts~`) is reported as an added file.
- **Package tests see the fixture app, not the app.** They prove an edited package over the kit's
  scaffold: an edit that breaks only the app's own composition shows in the app's own tests and
  the kit checks, never in `pnpm test --kit`. A plugin package's tests still run in the app's
  projects, under the kit's default role matrix (`setup/kit-roles.ts`).
- **The always tier holds the driver, config and api checks** (and the platform check where an
  app swaps its platform). An app upgraded with an edited copy of a moved test keeps it beside the
  kit check, frozen. A swapped platform's check has run on no real app.
- **The guard** is Claude Code only: an editor, a terminal or another agent never sees it, and
  `kit:verify` in the gate is what lists their package edits. An edit made through Bash is seen only
  at `Stop`, through `git status`. The steer pause costs one refused tool call per path per
  session, and an agent that retries without reading the reason passes it. `Stop` reads the whole
  working tree, so in a checkout shared by two sessions one can be held for the other's change.
  The UI lint is text heuristics.
- **The update check** gives summaries only for a GitHub-hosted kit.
- **Kit or app** is one switch (`isKitRepository` in
  `packages/kit-tools/src/repository/kit-repository.mjs`: `.rocketflare.json` `app` null). A fresh
  clone of the kit before its rename answers "the kit", so a kit choice fails there rather than
  warns until the rename writes `app`.

## 14. Definition of done for the kit

Kit repository only — the bar the kit itself is held to before a release. A fresh agent can clone and run `bash packages/kit-tools/bin/bootstrap.sh` with zero credentials and land signed in
on a populated demo workspace. From there it must be able to:

- rename the copy (`/rf-adapt`)
- log in by magic link and through the CLI
- invite a member, switch tenants, approve an access request, including under `single` mode
- see live refresh from a second browser and queued email
- upload an avatar
- stream a chat with persisted usage
- run, watch live, cancel and HITL-answer agents across a dev restart, with the approved document
  indexed exactly once
- ingest, upload a PDF and search it
- restrict content by group and watch it disappear and reappear live
- add the analytics plugin (`/rf-plugin add analytics`) and remove it cleanly with `plugin remove`
- port a later kit release skipping deleted examples
- toggle the `example-feature` plugin's flag
- provision and deploy to staging

The full gate stays green at every step. `SETUP.md` is the walkthrough.

## 15. Feature flags

**A feature flag is configuration, not a permission (D30).** Every gate reads the `features`
**array** (`hasFeature`, `requireFeature`, `{ feature }` nav guards), never CASL. A global admin's
`manage all` would satisfy `access Feature:x` and expose unreleased surfaces.

- **Two layers**: `FEATURES_ENABLED` in `[vars]`, joined by what each unit's own config switches
  on (`deploymentFeatures(cfg, units)` over the request's unit list), is the fail-closed release
  gate, consulted only for `environmentGated` flags. Then the admin rollout: tenant override → the
  role cohort → `on`/`off` → `rollout` percentage → registry default.
- **A role cohort runs ahead of rollout.** A role the app names in `aheadOfRollout` (the third
  argument of `buildKitContracts`, `RoleContractOptions`; none in the kit, `support` refused) sees
  a flag the deployment ships while it is `off`, at any percentage and at an `off` default. The
  environment gate and an organisation's override still decide: the cohort runs ahead of the
  rollout, never of a switch. The three member paths read it from the role contracts (the cookie
  session, `tenantAuthContext` for an API key or MCP token, `memberAbility` off request); an
  organisation-wide read (a job, an event) does not.
- **Keys are code** (`FEATURES` + metadata). No migration is needed to add one; orphaned rows are
  inert. Core ships three: `knowledge-facts` and `knowledge-context` (§9, rollout flags, off by
  default) and `mcp` (§19, environment-gated, on wherever the deployment ships it); `example-feature`'s belongs to its
  plugin.
- **`featureBucket` is a wire format**: FNV-1a over `"<key>:<unit>"` mod 100, with golden vectors
  in `features.test.ts`. It is monotonic (the percentage is never hashed) and independent across
  flags.
- Resolved inside the session query, with no extra round trip. Gate every door: API mounts (404
  `feature_disabled`, not 403), plugin registries, **hooks that create rows**, nav/routes, and an
  agent (`meta.feature`: unlisted in `GET /api/agents`, every start 404 `feature_disabled`, a
  person's on the session's features, a job's, an event's or a child's on the organisation's, §9).
- Admin UI at `/admin/feature-flags`; a tenant override nudges that tenant.
- **Not the kill switch.** A flag is the platform's (a global admin's rollout); turning a unit
  (domain or plugin) off for one organisation is that organisation's admin's, in Settings →
  Domains (`domain_settings.enabled`, §1). Both read as arrays at the same doors — `features` and
  `domains` — and a unit's mount answers 404 under either.
  `GET /api/features` / `rocketflare features list` show effective state.
- **Rejected**: Cloudflare Flagship. It has no notion of your tenants, whole-object `PUT` loses
  updates, it has no local store, and the browser SDK needs a token. It fits the kit's own
  cross-deployment rollouts, not per-tenant entitlements.

**Known gaps:** gated code still ships in the bundle (the server is the protection); no per-user
forcing or scheduling; platform flips reach open tabs only on their next session fetch; no cache on
the Bearer path; flags cannot gate pre-tenant surfaces.

## 16. Plugins

**A plugin is a reusable capability that works across domains and across apps; this app's own
concepts and logic are a domain (§20).** Both are units, read by every registry through one list.

**A plugin is a git repository COPIED into an app as a workspace package, never from a registry
(D31)**: `packages/plugin-<id>/` (`plugin.json` beside `package.json`), byte for byte, plus its
scaffold laid into the app in the app's names (below, "Plugin packages"). Only first-party plugins
for now: installing one is as trusting as merging a PR. A plugin ships **no migration and no toml
edit**. A plugin copied as files, the shape before 1.0 (`rocketflare-plugin.json`, its code under
the app's trees), is refused by `add`, `upgrade` and `check`, each naming `pnpm plugin convert`.
Working guide: `apps/web/src/plugins/KIT.md`, `/rf-plugin` (its reference opens with "What you
want to do", the name to import for each job), `docs/plugin-api.md`.

- **Outbound**: the package's `exports` (`./server`, `./ui`, `./contracts`, `./schema`,
  `./public`), wired by the barrel lines and the scaffold. Nothing reaches past them, in either
  direction between core and plugins. A package may also export a subpath of its own that only
  its own files import (`./engine`: what the scaffold's server assembly loads at startup, where
  `./server` would bring every service its admin routes call): the kit wires nothing for it, it
  resolves through `exports` like the others, `plugin check` allows it while a file of the plugin
  (its package or its scaffold) imports it and warns otherwise, and it is no entry another unit
  may import.
- **Inbound**: a plugin imports the kit only through **declared entries**, kit packages all:
  `@rocketflare/kit-sdk/*`, `@rocketflare/kit-contracts/plugins/api`, the CLI's
  `@rocketflare/kit-cli/plugins/{api,types}` and `@testkit/{integration,unit}`. Everything else is
  **injected context** (`RequestCtx`, `JobCtx`, `CronCtx`, `ToolCtx`, `AgentCtx`, `WorkflowCtx`,
  `HookCtx`, `SeedCtx`, `DetachedCtx` — thin adapters over kit internals). Table files reach the
  kit's tables and helpers through `@rocketflare/kit-sdk/schema-symbols`; pages the split UI kit
  (`ui-wiring` for the eager entry, `ui-kit` for lazy pages, `ui-runs` for a page that shows an
  agent run live). The test kit's builders refuse a
  database handle not created by `setupTestDatabase`, and it imports nothing of the app's: the
  app's `tests/test-app.ts`, first in every test project's setup, hands it its units, schema, Hono
  app and barrels (`provideTestApp`), so a plugin's tests drive whatever app installed it.
  `runCron` runs a cron tick through the real dispatcher, narrowed by a scope (`{ unit, tasks,
  tenants }`) to one unit's tasks and the test's own organisations (every other organisation is
  treated as off); `makeAgentToolContext` builds what `tools(ctx)` is handed, with fakes and
  `overrides`. `packages/kit-testkit/src/fixtures/plugins.ts` enforces all of this, and every
  diagnostic names the replacement import.
- **Every context carries the app's units, contracts and platform** (`PluginContext.units`,
  `.contracts`, `.platform`: the ones its entry point holds — the request's `unitsOf(c)`, the
  job's, the run's). `ctx.emit`, `memberCan`, `features` and the identity methods read the units,
  never a registry; `ctx.enqueue`, `ctx.nudge`, `ctx.storage()`, `ctx.startAgentRun` and the
  knowledge, identity and chat helpers reach the runtime through the platform (the neutral
  `Platform` of `packages/kit-core/src/platform/types.ts`), never through `env`; `ctx.env` stays
  for a plugin's own bindings. kit-sdk imports nothing from `packages/kit-platform-cloudflare/src/`
  (`packages/kit-sdk/tests/config/plugin-context-platform.test.ts`). Every kit-sdk form takes what
  it needs from the context and refuses one a plugin assembled by hand without them; `agentCtx`
  judges such a loop over `ctx.units` as the runtime judges a run's. A Workflow class is built
  outside any context, so a plugin package exports a class factory the worker barrel calls with
  `kit`, and builds its context with `workflowCtxOn`. `durableObject` is structural
  (`DurableObjectNamespaceLike`), and an upload target's `confirm` gets `storage` beside the
  deprecated raw `bucket`.
- **Six barrels**, one line per plugin each, written by `pnpm plugin add|remove`: shared, server,
  schema, ui, worker-exports (DO/Workflow classes reach `worker.ts`), cli. Each exports an `as const`
  tuple plus a widened list, so an empty kit still typechecks. **Opening a closed set** always
  follows one pattern: `X = [...CORE_X, ...plugins]`. `ServerPlugin<S>` checks handlers, agents and
  prompts exhaustively against the plugin's own keys.
- **A plugin copied as files becomes a package with `pnpm plugin convert <id>`** (plan first,
  `--apply` on a clean tree): the engine to `packages/plugin-<id>/src/`, the scaffold kept at its
  app paths, every import rewritten to a kit package or the package's own subpaths, its manifest
  without the tree keys, and the shared, schema and worker barrel lines naming the package. What it
  cannot rewrite (an engine importing its routes, a member the app wrote, a scaffold file reaching
  a private engine module) is listed by file, line and kind for the author. The manifest's `dev`
  paths follow their files into the package (one naming the scaffold is listed), and a library the
  manifest declares that no file imports (a peer of one it does) stays the package's and the app's.
  The tree's Node scripts (`scripts/`: an eval, a seed) go to the package's own `scripts/`, outside
  `src/`, which the Worker-code checks read; an import a script's move cannot re-point is a
  `script` item.
- **A plugin never edits a kit file; its dev wiring is the `dev` block.** What a plugin needs from
  the dev server and the build is declared in `plugin.json` and read at start-up from every
  installed plugin's manifest by one reader, `packages/kit-tools/src/plugins/plugin-dev.mjs` (`node:fs` and
  `node:path` only), which `vite.config.ts`, `packages/kit-tools/bin/dev-server.mjs`
  and `packages/kit-tools/bin/plugin-builds.mjs` all use. Paths are relative to the plugin's directory
  (a package's is `packages/plugin-<id>/`, so its files are under `src/`):
  ```json
  "dev": {
    "aliases": { "@nivo/heatmap": "ui/lib/nivo-heatmap.tsx" },
    "processes": [{ "name": "site", "color": "magenta",
      "dev": ["vite", "build", "--watch", "-c", "<pluginDir>/vite.site.config.ts"],
      "build": ["vite", "build", "-c", "<pluginDir>/vite.site.config.ts"] }]
  }
  ```
  `aliases` are resolve aliases onto a file inside the plugin. `processes` are `[bin, ...args]` run
  from `apps/web` (`<pluginDir>` is the plugin's directory relative to `apps/web`, tree or package;
  `bin` from `node_modules/.bin`; the names `web`, `api` and `ui` are reserved): `dev` beside the
  one dev server under `pnpm dev` and `pnpm dev:tunnel`, `build` at the end of `pnpm build` — so
  the gate's build step and `pnpm run deploy` run it too, and a failure fails the build. In
  development, what a `dev` process writes under `apps/web/dist/ui/<dir>/` (any directory but
  `assets`) is served by Vite (`servePluginBuilds`, `packages/kit-tools/src/setup/dev-worker.mjs`).
  A plugin's browser-fetched host files (`hostFiles` into `apps/web/public/<id>/`) are served at
  `/<id>/…` in dev and copied into `dist/ui` by the build (`serveHostPublic`, same file), so the
  asset router serves them in production; dotfiles, dot-segments, symbolic links and what
  `server.fs.deny` names are refused, and the build fails on a path `apps/web/src/ui/public/`
  holds too.
  There is nothing to proxy: the Worker runs inside Vite, a plugin's routes are its `apiPrefixes`
  (the tomls' `run_worker_first`), and Vite answers a `*.localhost` site host itself. `proxy` and
  `siteHosts`, from before 1.0, are retired: a manifest that still has them is read without them,
  `plugin check` and the add/upgrade plans warn (never fail), and `plugin export` and `convert`
  drop them. Troubleshooting rows a plugin adds to `/rf-preflight` go in its own
  `src/plugins/<id>/preflight.md` (rows of the skill's table), which the skill reads.
  `plugin check` validates the block, and refuses a non-empty `coreEdits` (anchored lines the
  host used to write into core files, through 0.49) by name — `plugin add` and `upgrade` refuse it
  before writing. **A change that only adds to the kit's declared plugin API ships as an ordinary
  kit release. Plugins never carry core changes; dev wiring a plugin needs goes through the `dev`
  block.** Crons go in `plugin.json` `crons`, written into both tomls by `pnpm provision
  cloudflare <env>` (the plan's toml declarations).
- **Namespacing**: the id is `^[a-z][a-z0-9-]*$` (never a reserved barrel or host directory name —
  `api` included — nor `core`, `kit` or `app`, nor the id of one of the app's domains, §20) and
  namespaces jobs (`<id>.x`), query keys
  (`<id>:`), `/api/<id>`, CLI commands and CUSTOM events. Never `kit.`. Table prefixes are a human
  convention; **a plugin table another plugin, a domain or the kit also defines is a `plugin check`
  failure**, and so is a plugin table inside an app domain's namespace (§20).
- **Record**: a `kind: 'plugin'` surface (`source: {repo, subdir, version, commit}`) in
  `.rocketflare.json` and the package's own `release.json`. In the kit or with `--local` the surface goes in
  the git-ignored `.rocketflare.local.json`. A kit upgrade never writes a plugin's files: they are
  not in the kit's release, and the plugin has its own. A vendored plugin (`example-feature`)
  upgrades with the kit: its package is held to the kit's release manifest (§13.7), and `plugin
  upgrade` refuses it and points there.
- **Compatibility is a range, checked by name**: a plugin declares a top-level `"kit"` semver
  range in its `plugin.json` (`">=1.0.0 <2"`), and
  `pnpm plugin export` derives its `uses` from its imports (parsed with `oxc-parser`,
  `packages/kit-tools/src/repository/module-exports.mjs`). `plugin add`, `upgrade`, `check` and
  `list` read both against the HOST's kit version (`hostKitVersion` in
  `packages/kit-tools/src/repository/internal/manifest.mjs`: `.rocketflare.json` `kit.version` in a
  copy, the root `package.json` version in the kit itself) and its ledger
  (`packages/kit-tools/ledger/<package>.json`, read by name through
  `packages/kit-tools/src/plugins/internal/kit-names.mjs`): a kit outside the range warns, a name
  the kit lacks warns at `add`/`upgrade` (naming its replacement import when it moved) and fails
  `check`, a deprecated name warns. **Nothing refuses an install**: the plugin package's own
  typecheck is the proof that it builds against this kit (`plugin check` runs it, and so does the
  gate's `pnpm -r typecheck`). `kit:upgrade` asks the same of each installed plugin
  against its target (`packages/kit-tools/src/upgrade/plugin-compat.mjs`). A manifest still
  carrying `minKit`, `hashes`, `requires.kit` or `requires.pluginApi` is refused by name; `pnpm
  plugin export` turns a `minKit` floor into a range and drops the hashes. The kit also emits its
  plugin API as `docs/plugin-surface.json` (every declared entry's exported names and kinds, the
  expanded context members, the moved-symbol map), generated by `node
  packages/kit-tools/bin/plugin-api-doc.mjs` and diff-checked by `kit.yml`, with
  `docs/plugin-api.md` its human-readable page. CI proves both ends: `kit.yml` runs the gate with
  `defaultPlugins` plus `.github/ci-plugins.json` installed (in the kit's own repository only),
  and plugin repos call `plugin-ci.yml`, which installs a plugin's `requires.plugins` from the
  same checkout first and proves the set against the kit releases its ranges admit.
- **`uses` is re-derived at every check.** `pnpm plugin check` does not trust the recorded
  `uses`: it re-derives it from the plugin's source (`usesOf`), reading every module specifier its
  files name (a `typeof import('…')` included). An import outside the declared entries warns
  (`<id>:api-outside`), and the same rule, `pluginImportFindings` over `isDeclaredForPlugins`
  (`packages/kit-tools/src/plugins/internal/surface.mjs`), is the host's
  `packages/kit-testkit/checks/config/plugins.test.ts`. A recorded `uses` the source no longer matches warns: re-export.
  `pnpm plugin export` writes `uses` as Biome-formatted bytes, so re-exporting an untouched plugin
  rewrites nothing.
- **Who acts reaches every context.** `ctx.actor` (`Actor`, from `@rocketflare/kit-sdk/types`) is
  required on every context: the request's person, a cron task's, an email's or an event
  delivery's unit, a job's stamp, a run's actor, the public on a public mount, and on a tool's
  `ToolCtx` the chatting person, the MCP client's person or the run's actor. A plugin passes it to
  what records (`recordActivityAs`).
- **The plugin matrix** (`.github/workflows/plugin-matrix.yml`, logic in kit-only
  `scripts/plugin-matrix.mjs`): the LATEST release of every published plugin (each plugin's
  newest release tag of either form, below) against ONE kit ref — one `matrix <id>` job per plugin, its
  `requires.plugins` installed first, plus a `full-house` job with every plugin installed together.
  It runs on every kit tag (against that tag), on `workflow_dispatch` (`kit_ref`, `plugins`,
  `full_house`, `plugins_ref`, `force_fail` — a rehearsal that fails one job on purpose —
  `request_id`) and as a reusable workflow (plus `plugins_repo`, `tools_ref`; output `results`).
  It reports through the run alone: a red plugin fails the run, and the summary is one row per
  plugin — pass/fail, the failing step (the gate's own failing step and test names under it), the
  `pnpm plugin check --json` warning count (`n/a` on a kit without it; the readiness signal a
  warning-first contract such as `egress` waits on) and the kit sha. It never opens, edits or closes
  an issue, by decision. `pnpm kit:release` dispatches it against `origin/main` before it writes
  anything, waits up to 10 minutes at the end (`--matrix-wait`, `--no-matrix`) and prints `✔` or
  `⚠ <plugin> fails on main: <step>, <run>`; it warns, never blocks, and says so without `gh`. It
  replaced `notify-plugins.yml`, whose dispatch token was never set, and its weekly backstop: a
  tag run that reports itself needs neither.
- **Cross-plugin tests assert only their own contributions**: "the providers include mine", never
  "are exactly these", or a second plugin in the host fails the first one's test (the full house
  shows it). `@testkit/unit` has `ownContributions(id, items, keyOf?)` and
  `expectOwnContributions(id, items, expectedKeys, keyOf?)` — exact over the plugin's own
  namespaced keys (`<id>`, `<id>:`, `<id>.`, `<id>/`), blind to everyone else's.
- **Release tags, two forms** (#181): a plugin's own release is tagged `<id>-vX.Y.Z`
  (`analytics-v3.15.0` — `-v`, not `@`, because `add <repo>@<ref>` splits on its last `@`); a
  lockstep release, every plugin in the repository at one version, is a bare `X.Y.Z` (how the
  first-party repositories released through 3.14.0, and how a one-plugin repository still may).
  A plugin's newest release is the higher version of its own newest tag and the newest lockstep
  tag that holds it, its own on a tie; another plugin's tag never counts. `add` and `upgrade` with
  no ref, `list --available`, the matrix and `kit:release`'s CI-plugin check all resolve it that
  way (`releaseCandidates` in `packages/kit-tools/src/repository/git-lib.mjs`; the self-contained matrix script repeats
  it), and a typed bare `X.Y.Z` (`add analytics@3.15.0`, `upgrade analytics --to 3.15.0`, a
  `ref` in `.github/ci-plugins.json` or `defaultPlugins`) means `<id>-vX.Y.Z` when that tag exists,
  else the lockstep tag. The id is the plugin's directory name (else its manifest's `id` on the
  default branch). A copy whose kit predates this resolver reads lockstep tags only, so it keeps
  seeing the last one (3.14.0) until `kit:upgrade` brings the resolver.
- **Discovery**: `pnpm plugin list --available [--json]` is the catalogue — every
  `rocketflare-plugin.json` in `rocketflare-dev/rocketflare-plugins`, each at its newest release, one
  line each (id, version, installed here or not, description: the manifest's `description`, else
  its README's lede, else its `label`), read through the same mirror `add` uses with the fetch made
  mandatory. Nothing is copied into the kit, so it cannot go stale; unreachable is one line and
  exit 3, never a cached list. `rocketflare-dev/rocketflare-commercial-plugins` follows under its own
  `Commercial plugins` heading with a `licence:` pointer, only when the person's git credentials can
  read it, and is otherwise not mentioned. The heading names the tag when every plugin is at one
  (`at 3.14.0`), else `each at its newest release`; `--json` gives each plugin's `tag`. `/rf-plugin add` with no id shows it, and
  `/rf-how-do-i` asks "does a plugin already do this?" first: the order is an existing plugin, else
  a domain of this app (§20), and a new plugin only for a reusable capability that works across
  domains and across apps.
  https://rocketflare.dev/plugins is the browsing page. `pnpm plugin add <id>[@X.Y.Z]` resolves a
  bare id through the same catalogue — the first-party repository, else the commercial one, at
  its newest release tag (or the one typed), with `--subdir` where the catalogue found it — and
  prints what it resolved to; an id in neither is exit 1, the open repository unreachable exit 3.
- **Lifecycle** (`packages/kit-tools/bin/plugin.mjs`): `add` (plan, then `--apply`), `upgrade`, `remove`
  (`--archive`), `list` (`--available`), `check`, `export`. Every plan step is **declarative, agent (with its
  assertion) or human** — a printed instruction is not a mechanism. The host generates the
  migration (`db:generate --name plugin-<id>-<version>`). `pnpm provision cloudflare <env>` writes
  a plugin's bindings (`kv|queue|r2|workflow|durable_object|images`), crons, prefixes and vars into BOTH
  tomls. DO migration tags `plugin-<id>-vN` are append-only. What `add`, `upgrade` and `remove`
  write is "Plugin packages", below. A mirror fetches the remote's branches onto its own heads
  (`+refs/heads/*:refs/heads/*`, set on every fetch), so `--to <branch>` reads the branch where it
  is now, and a ref naming both a tag and a branch at different commits is refused (pass
  `refs/tags/<x>` or `refs/heads/<x>`).
- **`plugin check` is the audit**: the manifest (present, parsing, format 1, the fields this kit
  reads, `minKit` / `hashes` / `requires.kit` / `requires.pluginApi` refused by name, a valid
  `"kit"` range), the package as `kit:verify` sees it (id, name, version, `private`, its exports),
  the barrel lines, `requires`, the plugin's imports by name against the ledger (a name the kit
  lacks fails; a deprecated one, an import outside the kit's plugin entries, a recorded `uses`
  that differs and a kit outside the range warn), the package's own `typecheck` script
  (`<id>:typecheck`; `--no-typecheck` skips it), role names, tool names (MCP-safe, unique across
  core and every plugin), each tool's `egress` and the trifecta, a multipart route's body cap,
  table names (no other plugin, domain or the kit defining one), routes (a mount under `/api/<id>`,
  `/api/hooks/<id>` or the plugin's own `apiPrefixes`, clear of the kit's prefixes and every other
  plugin's; a declared outside mount is exempt from the namespace, never from a collision, and is
  listed as a warning — "Outside mounts", below) and event names. Each finding names file, line and exact edit. It runs
  where a finding can still be acted on: at the end of `plugin add|upgrade --apply` (exit 8 when
  the tree it wrote fails), in the plugin's own CI (`plugin-ci.yml`) and in `kit.yml` — not in an
  app's `pnpm gate`, whose `pnpm -r typecheck` covers the plugin package as well.
- **The shape before the split** (`packages/kit-tools/src/plugins/plugin-shape.mjs`): `plugin check` also WARNS,
  under `<id>:shape:<rule>:<file>`, about what a plugin must change before plugins become
  packages with a copied scaffold. The rules are:
  - `fat-route`: the thin-route rule of `.claude/rules/kit/api.md` as code (`routeReasons` in
    `packages/kit-tools/src/plugins/thin-rules.mjs`). A route that queries, guards, or decides by role itself, keeps
    helpers, or runs long. A handler is found whatever its path is written as (a string, a
    template literal, a constant, `on(method, path, …)`), and the warning counts the fat handlers
    of all of them;
  - `fat-page`: the thin-pages rule (`pageReasons`, the same code the kit's own pages are held to);
  - `platform`: a KIT binding read off env, a `cloudflare:*` import, or the cache API;
  - `role-name`: `owner` / `admin` / `member` / `support` where the code around them is about a
    role — the other side of a comparison, another argument of the call, the receiver of
    `.includes` or the name they are bound to mentions `role` (`m.role === 'admin'`,
    `eq(t.role, 'owner')`, `roles: [...]`, an SQL template naming a role column). The same words as
    the plugin's own values (an audience label, a stored measure name) are not counted. A use the
    rule still misreads is declared once in the manifest, `"shapeExceptions": [{ "rule":
    "role-name", "file": "<path>", "reason": "<one line>" }]`: `plugin check` then shows the reason
    as a note, and warns on an entry that excuses nothing (`exception-unused`);
  - `actorless`: a call with an `…As` form, when no ledger reports it deprecated;
  - `deprecated-member`: the toast options (`showSuccessToast` / `successMessage` only as options
    of the kit's `api` client: the options argument of `api.get` / `post` / `put` / `patch` /
    `delete` / `upload`, an object constant passed there, or an object typed
    `ApiRequestOptions`; a field of the plugin's own with the same name is not counted).

  Test files are never judged, and the exit code is unchanged. The `pnpm plugin check --json`
  warning count the plugin matrix reports includes these, so read the `shape:` keys apart.
- **The engine / scaffold sort** (`packages/kit-tools/src/plugins/plugin-sort.mjs`): two optional manifest keys say
  which files become the plugin's package (the ENGINE) and which are copied into the app
  as an app domain (the SCAFFOLD) when plugins move into packages. `scaffold { files, tests,
  assembly { server, ui, cli }, mounts { server, ui }, hashes }` and `entries { server, ui,
  contracts, cli }`. Every file under `paths` is engine unless `scaffold.files` / `scaffold.tests`
  matches it or it is an assembly file. **Composition runs from the scaffold** (the current shape):
  the assembly files import the engine's units and attach the scaffold's routes and pages —
  `server.ts` with `withRoutes(engine, { mounts, publicMounts, extensions })`
  (`@rocketflare/kit-sdk/assembly`), `ui.ts` with `withPages(engineUi, { routes, nav, settingsTabs,
  homeLinks, homeCards, header })` (`@rocketflare/kit-sdk/ui-wiring`) — each returning the same
  `ServerPlugin` / `UiPlugin`, and the barrel lines import them (`barrelTarget`). Their types hold
  every authed mount to `/api/<id>` or below and every public one to `/api/hooks/<id>`, and refuse
  an empty assembly; the same is checked when the unit is read, with a prefix or page the engine
  and the scaffold both claim. A path another party fixes below `/api` (a vendor's webhook URL) is
  an `outsideMounts` entry instead, an exact path with a reason ("Outside mounts", below), which
  `withRoutes` joins after the engine's own. A router whose paths an outside specification fixes (a protocol)
  stays in the engine's own `mounts`. With an assembly the engine imports NO scaffold file: the
  boundary check fails one that does (`engine-imports-scaffold`, `units.mjs`, run by `plugin check`
  and `packages/kit-testkit/checks/config/units.test.ts`), the assembly being the one file allowed to import both halves.
  The shape before it, `mounts`, named the two files the engine's `ServerPlugin` / `UiPlugin`
  indexes imported the scaffold through; such a plugin (every published plugin at its current
  major) loads as before, with one `no-assembly` warning naming the assembly files to create.
  `entries` are what the scaffold imports the engine through; each is one file or a list of
  files, so a heavy engine half (a charting library with CSS and module-init) gets a door of its
  own and a light page never loads it. No hash of a scaffold file is recorded: a manifest still
  carrying `scaffold.hashes` gets the `manifest-key` warning. A wrongly TYPED key fails like any
  field; the rest warns under `<id>:shape:<kind>:<file>`: `unsorted` (once per plugin declaring
  neither key), `manifest-key`, `scaffold-outside-paths`, `scaffold-unmatched`, `mount`,
  `assembly`, `no-assembly`, `engine-imports-scaffold` (the older shape; with an assembly it fails,
  above), `scaffold-imports-engine` (the assembly excepted), `test-sort` (a scaffold test imports a
  scaffold file or REQUESTS one of its scaffold routes — hands the path to a call that is not an
  assertion, a test title or a string method, literally, through a constant, a template or
  `new URL`; an engine test does neither; a UI test is sorted by what it imports alone, since its
  network is a stub. A TEST-SUPPORT file — under the tests tree, defining no test — is not a test:
  it takes the class of the tests that import it, directly or through other support files (engine
  if any engine test does, scaffold if only scaffold tests do; by its glob when none does), is
  never flagged for requesting nothing, is held to the entries rule when scaffold, and may not
  import the scaffold when engine; an engine test that depends on a support file under
  `scaffold.tests` is warned, since that file moves with the scaffold. A route is scaffold when the file its router is declared in is: read from the
  `mounts` / `publicMounts` tuples, longest prefix first, so a query surface the engine's index
  mounts itself under an `apiPrefixes` entry is an engine route. A tuple's prefix may be a
  constant: the file's own `const`, or one imported from another plugin file up to two imports
  away, a template or `+` of such constants included. `/api/<id>`, `/api/hooks/<id>` and any
  `apiPrefixes` entry no tuple mounts are scaffold) and `entry`. `add`, `upgrade` and `remove` read
  `paths` for what to copy and `scaffold.assembly` for the barrel lines, and an older kit
  ignores both keys (0.52.0's `add` and `check` were run against a manifest carrying
  them). In a plugin copied as files, the engine server half is `index.ts` and its UI half `ui/engine.ts` (not
  `ui/index.ts`, so that `./ui` names the assembly while the two share a folder). `example-feature`
  is the sorted and assembled reference, now a plugin package (below): `api/**`, `ui/pages/**`, its
  CLI tree, `tests/{api,ui}/routes/**` and its assembly (`server.ts`, `ui.ts`) are scaffold; its
  routes are thin, each calling one `…As(ctx, …)` service in the package's `src/services/notes.ts`
  that takes the request context whole and guards itself, reached through `./public` and
  `./ui/public`.
- **A plugin context built over its own unit list** (`units: []`, a test's hand-built context)
  that starts an agent run throws `AgentDirectoryMissingError`: the run starter finds agents in
  the app's units. Build such a context with the `@testkit/unit` builders, which pass the app's.
- **Tools**: `tools(ctx)` (renamed from `agentTools`, which is still read when `tools` is absent
  and draws a `pnpm plugin check` warning) may be async and may return `[]`. That is how a tool reaches
  only the tenants that turned it on: the plugin reads its own settings row for `ctx.scope.tenantId`,
  or its flag through `ToolCtx.features()` (`example-feature` does — a dark feature then costs no
  prompt tokens). A builder that throws is logged and skipped. `buildAgentTools` is therefore async.
  Each tool picks where it is offered with `surfaces` (`'chat' | 'agents' | 'mcp'`, absent = all)
  and shapes how an MCP client sees it with `mcp: { title?, annotations?, outputSchema?, scope? }`
  (§9 "Chat": the defaults come from `sideEffects`). A terminal tool or one with an approval gate is
  never offered on `mcp`. **Names**: one list goes to chat, agents and every MCP client, so a name is
  1–64 of `A–Z a–z 0–9 _ -` (`MCP_TOOL_NAME_PATTERN` — MCP allows `.`, the chat models do not) and
  unique across core and every plugin. The builder (`admittedPluginTools`) leaves out, and logs, a
  plugin tool that breaks either rule — the core name or the first plugin keeps it — and
  `pnpm plugin check` fails the same names statically (best effort: a name it cannot resolve from a
  literal or a `const` is left to the runtime). It also WARNS on "Rocketflare" in a tool's `title` or
  `description`, which a client shows under the deployment's own name.
- **MCP**: a plugin's tool reaches MCP clients through `tools` and nothing else — no mount, no auth,
  no token check of its own. `/mcp` resolves the person, their organisation, groups and CASL from
  the connection, lists the tool under the organisation's exposure mode (§19), and calls it with the
  same `ToolCtx` chat would (`requesterUrls: []`). `example-feature`'s `list_example_notes` carries
  the reference `mcp` block. **A plugin proves its tool scopes over MCP** with `callMcpTool(db, tool,
  { as, tenant, args?, scopes?, exposure? })` from `@testkit/integration`: it turns MCP on, writes a
  real connection, lists and calls over the real `/mcp`, and answers `{ listed, listing, isError,
  text, json, structured }` — call it as a member of another organisation, or outside a group, and
  assert the rows are absent (`connectMcp` / `enableMcp` / `mcpClient` for a case that breaks the
  connection afterwards).
  `ToolCtx.can(action, subject)` is the requester's CASL grant, read at build time from their
  current membership (false for a run with no requester): gate a tool that writes on your own
  subject's `manage`, not on `scope.bypass`, which is row visibility and true for `support` too.
  `ToolCtx.requester` is who is calling — `{ userId, role, isAdmin, groups }`, the groups with
  each one's TYPE name — or `null` for a run nobody started (or whose requester was since blocked
  or removed; such a run keeps going as its unit on their behalf, and its tool list opens no
  governed unit, as its knowledge reads open none). The caller already resolved it (chat and MCP from the request's auth context, an
  agent run from its requester at execute time, with the same two reads as `can` and `scope`), so
  it costs no query; it is for SCOPING, such as a semantic layer's security context, while a gate
  stays on `can`. `ToolCtx.features()` answers the caller's own resolved flags when it has them
  (chat, MCP) and reads the tenant's once otherwise.
  `ToolCtx.requesterUrls` is the frozen set of http(s) URLs the person wrote themselves
  (`packages/kit-ai/src/tool-loop/internal/requester-urls.ts`): in chat, their own turns in the conversation; in an
  agent run, the input when a person submitted it through `POST /api/agents/runs` or `/runs/batch`
  (`agent_runs.input_from_requester`), recomputed on every attempt. A run a plugin or an event
  started carries none; a `streamChat` turn's source rule counts that turn's message. A tool that
  fetches the web does not check the set itself: it declares a source rule (`egressGuard: {
  urlInput: 'url', urlFrom: ['user', '<search tool>'] }`, §9 "The trifecta") and the kit judges
  every call, so text from a page, a document, an email or the model cannot point it somewhere
  the person never asked for.
- **A streamed chat turn (`streamChat`)**: `streamChat(c, { promptKey, feature, message, history?,
  system?, variables?, tools?, maxTurns?, signal?, threadId?, onFinish? })` from `@rocketflare/kit-sdk/chat` is
  a plugin route's whole answer — the kit's resolve seam, streaming tool loop, AG-UI encoder (SSE or
  protobuf), GenAI trace and `recordUsage`, with none of chat's conversation rows. `promptKey` must
  be one the plugin registered in `ServerPlugin.prompts` (`promptOwner`), and that plugin's id is
  the namespace: `feature` is `<id>`, `<id>:…` or `<id>.…`, and `emit(name, value)` — on the tool
  context and in `onFinish(result, { emit })` — sends a CUSTOM event only when it is `<id>.…`
  (never `kit.`); any other name ends the run with `RUN_ERROR` `invalid_custom_event`. Tools are
  the plugin's own, built inside the stream on its database client; gated tools are withheld, the
  organisation's limit on the unit refuses its write and egress tools (`autonomy_limited`), and a
  set holding the trifecta refuses its unanswered egress tools (`trifecta_refused`), as in chat.
  Budgets are chat's: `AGENT_MAX_OUTPUT_TOKENS`, `maxTurns` clamped to `CHAT_MAX_TOOL_TURNS`,
  history trimmed to `CHAT_HISTORY_MAX_CHARS` (`kit.notice history_truncated`), not counted against
  `AGENT_TENANT_DAILY_COST_USD` nor the kit chat's caps: the row is the unit's (`ai_usage.domain`),
  and the unit's daily cap, when one is set, is a 429 `ai_budget_exceeded` (scope `domain`) before
  the stream. No provider is the JSON 503 before any frame. A plugin test drives
  it with `scriptPlatformChat` from `@testkit/integration` (§9).
- **Credentials**: a plugin stores a tenant's key with `sealSecret` / `openSecret` from
  `@rocketflare/kit-sdk/secrets`. That is the kit's AES-GCM under `OAUTH_ENCRYPTION_KEY`, with a 503 when the key
  is unset. Store the sealed value in a `*_enc` column and answer `hasCredential`.
- **Reserved paths**: `/mcp`, `/oauth` and the OAuth `.well-known` documents belong to core's MCP
  server (§19). A plugin claiming one as a mount, an `apiPrefixes` entry or a public mount stops
  the app at load (`assertNoReservedPluginPaths`), naming the plugin, and `pnpm plugin check` fails
  it first (an `apiPrefixes` entry in the manifest, a `['/mcp', …]` mount tuple in the source) — a
  plugin's MCP tools need no route of their own, only `tools`. The opt-in analytics plugin's own
  `/mcp` (drizzle-cube, API-key auth) is refused by this; its plugins release moves its cube tools
  onto `tools` and drops the mount and its vite `/mcp` proxy edit.
- **Public mounts (D34)**: `publicMounts` are routes a third party calls with no session — an
  admin-consent callback, a webhook. Only under `/api/hooks/<id>` (so no toml edit and one
  enumerable prefix per plugin), mounted before the authed table with no `authMiddleware` and no
  gate; `packages/kit-testkit/checks/config/plugins.test.ts` refuses one anywhere else and any authed mount there. The
  handler gets `publicCtx(c)` — no tenant, no auth fields, `enqueue`, `features(tenantId)` — and
  proves the caller before naming a tenant. `signState` / `verifyState` are the proof for a
  round-trip the plugin started: HMAC-SHA256 under a key HKDF-derived from
  `OAUTH_ENCRYPTION_KEY`, a `purpose` that is part of the signed body, an absolute expiry
  (default 10 min), `null` for every failure. Signed, not encrypted. The host guards every
  public mount before its router runs (`packages/kit-core/src/http/middleware/public-mounts.ts`): a per-IP KV sliding
  window in a bucket named after the prefix — default 120 / 60 s, `rateLimit: false` to opt out
  (a webhook sender with fixed IPs that batches), a no-op without `RATE_LIMIT_KV` like every kit
  limit — and the body cap, chosen at middleware step 5 before any parsing: 1 MB unless the
  mount declares `bodyLimitBytes` (≤ the app's host ceiling, `PUBLIC_BODY_MAX_BYTES`: 10 MiB unless
  the app's `src/config.ts` or the var raises it; the config test refuses more and the host clamps
  to it), which then replaces
  it beneath that prefix for every content type, so a ~200 KB SAML form POST or a SCIM bulk body
  is neither refused nor unbounded. Both are the optional third tuple element,
  `[prefix, router, { rateLimit?, bodyLimitBytes? }]`; a path is throttled by the longest public
  prefix it falls under only. The router may be a loader, loaded once both guards let a request
  through (§10, "Worker startup").
- **Outside mounts**: a unit — a plugin or an app domain — may mount routes at an exact path
  below `/api` outside its own `/api/<id>` and `/api/hooks/<id>` when another party fixes the
  path: a third-party webhook whose URL the vendor's console holds (`POST /api/<vendor>/webhook`),
  a path an older client still calls. A **public** one may also sit inside the unit's own
  `/api/<id>`: a link a vendor already holds (a signed media URL issued before the unit had
  `/api/hooks/<id>`). It is mounted before the authed table, so the prefix's auth never runs for
  that path and below it; its handler proves the caller (the link's signature), and its reason
  says why the path cannot move. Never `/api/<id>` itself, which would make the whole unit
  public: refused when the app is built. Declared, never by accident: `outsideMounts: [{ path,
  router, access: 'public' | 'authed', reason }]` on the `ServerPlugin`, the `withRoutes`
  assembly or `defineDomain` (types `UnitOutsideMount` / `PublicOutsideMount` /
  `AuthedOutsideMount`, `@rocketflare/kit-sdk/plugin-types`). The host puts each in the table
  it already has (`packages/kit-core/src/http/outside-mounts.ts`), so it is protected as a mount
  inside the prefix is: a **public** one joins the public mounts — before the authed table, no
  session, the same per-IP rate limit and body cap (`rateLimit`, `bodyLimitBytes` on the entry),
  stamped with its unit so `publicCtx(c).requireOn` reads that unit's kill switch, and its handler
  proves the caller as a public mount's does (the provider's HMAC); an **authed** one joins the
  units' authed mounts — `authMiddleware`, the unit's stamp and door (who may open it, its kill
  switch), then its optional `gate` (`requireFeature(...)`). `createApp` refuses, naming the unit
  and the path (`assertOutsideMounts`): a path that is not exact and safe (segments of letters,
  digits, `-`, `_`, `.`, `~`; no wildcard, parameter, `.` segment or trailing `/`), no reason, an
  **authed** path inside the unit's own prefix (that is a mount) or any path under `/api/hooks`
  (those have their slots), and any
  overlap — on it, below it or above it, ignoring case — with a kit route below `/api` (read from
  the routes the app registers when built over the kit's units alone, never a hand-kept list), its
  own unit's deeper mounts, another unit's `/api/<id>` or declared mounts, or another outside path. They stay visible:
  `pnpm plugin check` and `packages/kit-testkit/checks/config/units.test.ts` list each as a `warn`
  (`<unit>:unit-outside-mount:<file>:<line>`) naming the unit, the path, its access and the
  reason, and never fail on one; `packages/kit-testkit/checks/config/plugins.test.ts` keeps refusing a public mount
  outside `/api/hooks/<id>` that is not declared so. Being under `/api`, it needs no
  `apiPrefixes` entry and no toml edit.
- **Mounts loaded on first use**: in `mounts`, `publicMounts` and `publicSites.router` a router
  may be given as a loader, `() => import('./api/routes').then(m => m.router)`: the routes and what
  only they import cost nothing at Worker startup, and answer as an eager mount does (§10, "Worker
  startup"). The example-feature plugin's authed mount is one. `plugin check` follows a loader to
  the file it imports, so the route is sorted by its router's file as before. A loader moves only
  what nothing else at startup imports: a service the engine's jobs, agents or tools also reach
  stays in the startup graph.
- **Behaviour loaded on first use**: a slot's handler (`jobHandlers`, an agent's `run`, an event
  or email handler's `handle`, a task's `run`, a hook) may be `lazyHandler(() =>
  import('./jobs/sync'), 'handleSync')` (`@rocketflare/kit-sdk/units`), and a builder slot
  (`tools`, `agentTools`, `knowledgeSources`) may `await import()` in its body: the handler's
  module loads on its first call, and the keys and metadata the kit reads stay eager (§10,
  "Worker startup"). The example-feature plugin's ping job is one.
- **A unit route's own limit**: `rateLimit({ name, limit, window, key? })`
  (`@rocketflare/kit-sdk/http`) is middleware for one route of a
  plugin or a domain, authed or public. `window` is in seconds. The bucket is
  `rl:unit:<unitId>:<name>:<key>`, the unit being the one whose mount answers (core when none), so
  it never shares a count with a kit limit (`rl:<name>:<ip>`) or another unit's. The key defaults
  to the person (`user:<id>`), else the client IP (`ip:<ip>`, as the kit's own limits key); a
  route's `key(c)` replaces it (over 200 bytes, counted by its SHA-256). A `name` with `:`, or a
  `limit`/`window` that is not a positive integer, throws where it is written. Over the limit: 429
  `rate_limited`, the kit's envelope, with `Retry-After`. Same limiter and same caveats as the kit's (approximate, a no-op without
  `RATE_LIMIT_KV`).
- **Public sites**: `ServerPlugin.publicSites` serves whole hosts from a plugin's router, for
  anonymous readers. `hosts(config)` lists the hosts it answers (lowercase, no port); `null` means
  the plugin's config is bad and it is **dormant**, so every host other than `APP_URL`'s and
  loopback gets a plain, uncached 503. `packages/kit-core/src/http/middleware/public-sites.ts` runs after
  `databaseMiddleware` and before every mount, and reads the host from the request URL (no
  forwarded header is trusted). On a matching host the plugin's router answers everything, so
  `/api/*`, `/auth/*` and `/ws` are never reached there. GET and HEAD are allowed, plus POST on a
  path declared in `forms`; anything else is 405. The order is cache lookup, router, cache put; a `router` given as a loader is loaded on the first miss (§10, "Worker startup"). Page
  requests are never rate limited (a form POST is). The cache key is `<host>/<deployment>/<generation>/<path>`, without the query string:
  the deployment is `DEPLOYMENT_ID` (set uniquely by the deploy scripts and CI with `--var`,
  else `RELEASE_VERSION`; under `pnpm dev`, one id per boot), so new rendering code is never hidden behind a page an older
  deploy stored. `cache` is optional, and its `generation` must not touch Postgres, so a hit costs
  no query; it returns null to skip caching a request. `generationMaxAgeSeconds` (default 0, a
  number or a function of the config) lets one isolate reuse the last generation for that long and
  then serve it once more while a fresh read runs in `waitUntil` (up to 30× the age; older is
  awaited): the generation read leaves the hot path, and a publish shows within about that window. A cacheable request reaches the router without `Cookie` or `Authorization`, so a cached site is anonymous. Only a 200 with no `Set-Cookie`, and with no `Vary` beyond `Accept-Encoding` and the `cache.variantHeaders` of a request that has a variant, is stored, and HEAD is
  served from the GET entry. A form POST bypasses the cache and has its own body limit (default
  64 KiB, at most the app's `PUBLIC_BODY_MAX_BYTES`) and rate-limit bucket. Two plugins claiming one
  host, or a claim on `APP_URL`'s host, fail the gate (`publicSiteIssues`); at runtime the claim is
  ignored and logged. A site host always gets the strict public CSP from
  `packages/kit-core/src/http/middleware/security-headers.ts`, on hits and misses alike: no script, frame, connection or
  form target unless `csp(host, config, pathname)` declares one (`pathname` lets one path carry less
  than the rest of the host; a `connectSrc` or `formAction` path such as `/submit` is pinned to the
  request's origin, so one route opens rather than the host), `style-src <request origin>/site-assets/`
  (the same source joins `script-src` once a site declares any script, so a page cannot load the
  admin bundle from `/assets/*`; `publicSiteIssues` refuses a declared script source reaching that
  path, including `'self'`, and at runtime it is dropped) and
  `frame-ancestors 'none'`. Inline script stays banned: a declared source containing
  `'unsafe-inline'`, `'unsafe-eval'`, `*`, `data:` or `;` fails `publicSiteIssues` and is dropped at
  runtime.
- **The `publicSites` manifest field**: `"publicSites": { "hostsVar": "SITES_HOSTS" }` in
  `plugin.json` names a var holding a comma-separated list of `host` or `host=anything`.
  Its presence is what makes `pnpm provision` write `run_worker_first = ["/*", "!/assets/*",
  "!/site-assets/*"]`, `not_found_handling = "none"` and one route per declared host beside the
  app's, in both tomls. A missing file under either asset prefix is a plain 404; the SPA catch-all
  serves `index.html` for a navigation only. Without such a plugin both stay as
  they were. `plugin add` writes both values and keeps the previous lines in marked
  comments. When `plugin remove`, or an `upgrade` whose release drops `publicSites`, puts those lines
  back without API prefixes provisioned since, it marks the list `# rocketflare:reprovision` and prints
  a re-provision step; `plugin check` fails while a marked list lacks a plugin's prefixes, and
  `provision cloudflare` clears the mark. The `images` binding type is declared in the toml and has no resource to create.
- **`appOwned` paths** (`"appOwned": ["apps/web/src/plugins/<id>/app"]`, inside `paths`): the developer's. `plugin upgrade` never touches them, and `plugin remove` lists a file changed or added since the pinned commit and needs `--force-app-owned` to delete it.
- **Routes (`UiPlugin.routes`)**: `{ path, load | Component, guard?, tier? }[]`. Its code is one
  of two (`SlotCode`): `load: () => import('./ui/pages/X')` (the default to write), which `App.tsx`
  renders as a `lazyPage` (`routePageOf`, one page per loader), so the page loads alongside the
  session on a deep link and on its nav link's hover and renders without suspending once in; or
  `Component: lazy(() => import(...))`, which loads when it renders. Either keeps the page out of
  the main bundle (`uiEntryIssues`).
- **`workspace` route tier**: a `UiPlugin` route with `tier: 'workspace'` renders inside `Layout`,
  in the shell's route table, for a page that needs the whole space under the app header (an
  editor canvas). It requires sign-in and a tenant, and its `guard` is honoured, as on `shell`. On a
  workspace route from `lg` up the sidebar collapses to its icon rail whatever the reader saved,
  the saved preference is untouched and returns on leaving, and the collapse toggle is hidden;
  below `lg` the drawer is unchanged. `<main>` has no padding and the page fills the viewport under
  the 56 px header (`h-full` in a plugin page), scrolling only its own panes. The other tiers are
  `shell` (the default), `noTenant` and `public`.
- **Header items (`UiPlugin.header`)**: `{ id, load | Component, guard?, order?, placement? }[]` adds
  controls to the top bar — `placement: 'center'` (a search box, in `Layout`'s `headerCenter`) or
  `'end'` (the default, ahead of the kit's status, bell and user menu). `App.tsx` renders them with
  `PluginHeaderSlot` for every shell and workspace page, ordered by `order`, then plugin id, then
  item id; each behind its guard (the same `useNavGuard` semantics as nav and routes) and its own
  error boundary, so a slow or throwing item renders nothing and the shell stands. Its code is
  one of two (`SlotCode`): `load: () => import(...)` (`SlotLoader`), which the slot starts on its
  first render and renders once the module is in, without suspending, or `Component:
  lazy(() => import(...))` like a page, inside its own `Suspense`. The host reserves no width and
  collapses nothing on a narrow screen: an item is a compact control and opens anything large as
  its own lazy chunk. `headerItemIssues` (`plugins.test.ts`) refuses a duplicate id or an unknown
  placement.
- **Home cards (`UiPlugin.homeCards`)**: `{ id, load | Component, guard?, order? }[]` — Home's "what needs
  doing" section, under the composer and above the work areas (approvals waiting, an inbox to
  triage). `PluginHomeCards`
  merges them across plugins, orders by `order`, then plugin id, then card id, and puts each behind
  its guard and its own error boundary, like a header item. A card is `load: () => import(...)`
  (the default to write) or `Component: lazy(() => import(...))`, one of the two. The section
  starts every visible `load` card's module at once, as soon as it knows the cards and their
  guards, and renders a card whose module is still on its way as nothing, without suspending, so a
  slow card never holds a fast one or its data requests behind React's Suspense reveal throttle
  (about 300 ms); a module already in renders on the first pass, and one that fails to load is
  that card's error, logged, as a rejected `lazy()` is. A `Component` card keeps its own
  `Suspense`, and with it the throttle: on a first visit its code loads only after Home renders,
  and one card still suspended holds the others' commit (#461). A card with nothing
  to ask renders `null`; the section brings no chrome, and with no card passing its guard it is
  absent. The kit's own data hooks do not suspend (no `useSuspenseQuery`), so a card's reads
  start when it renders. A plugin's `homeLinks` render as a
  "Shortcuts" panel in Home's side column; the core quick links are no longer on Home (the nav
  carries them) but stay data in `pages/home-links.ts` as destinations, so the plugin UI kit never
  imports the Home page (`plugin-ui-kit-graph.test.ts`).
- **Chat cards (`UiPlugin.chatCards`)**: `{ '<id>.<name>': lazy(() => import(...)) }`, the
  component for each card the unit's tools make (`Tool.cards`, §11 chat), handed `ChatCardProps`
  (`name`, `value`: unparsed, the card narrows it with the unit's own schema; and where it sits,
  `ChatCardContext`: `conversationId`, and `current`, true only on the latest turn, so a card that
  acts renders read-only once the person has written again). Looked up only in the
  registry of the unit the name starts with, so one unit cannot render under another's name;
  `createKitUi` stops the app at start on a registered name outside `<id>.` or in `kit.`.
- **Page sections (`UiPlugin.sections`)**: `{ id, slot, Component, guard?, order? }[]` — a section
  one unit puts in a named slot of a page, its own or another unit's (a field copy's sales summary
  on an HR record). The host page writes `<UnitSections slot="<its id>.<name>" recordType
  recordId />` (`@rocketflare/kit-sdk/ui-kit`) where sections go and never learns who fills it; each section
  gets `UnitSectionProps` (the slot and the record's type and id, never the record) and renders
  behind its guard (ANDed with its unit's domain), its own `Suspense` and its own error boundary,
  ordered like Home cards. An empty slot renders nothing, so a host page with no contributor is
  unchanged. `Component` is `lazy(() => import(...))`, so the main bundle carries only the
  declaration. Known gap: a section (and a chat card) has no `load` form yet, unlike a Home card
  or header item, so it suspends, and one slow section's chunk holds the slot's others behind
  React's reveal throttle. The boundary check (`units.mjs` `sectionFindings`) reads `slot` and the host's
  `<UnitSections slot>` as literals: a unit renders only its own slots; it fills its own or one of
  a unit in its `dependsOn` (the section reads the host's record through the host's `public.ts`
  or routes, the same edge an import needs); a plugin never fills a domain's slot; another plugin's
  is a warning; whatever it cannot read as a literal (a const or spread `sections`, an aliased
  `UnitSections`) fails. `createKitUi` holds the same edge at run time: it stops the app at start
  on a malformed slot, a duplicate id, a domain's section on a slot of a unit its
  `defineDomainUi({ dependsOn })` does not list (a subset of its server `dependsOn`), and a
  plugin's on a domain's slot.
- **Nav seams (data, on `UiPlugin` and `defineDomainUi`, and in the app's own `ui/nav.ts`)**:
  the shapes are kit-ui's `navigation/nav-config.ts`, how to configure them
  `.claude/rules/kit/nav.md`. A unit's group lands before a labelled core group (`before`,
  "Organisation" by default) or right after a kit item (`after: 'home'`: between Home and Chat,
  the top group having no label to name; an item the app's nav lacks falls back to `before`).
  A group may carry a `section` heading (moved to the next unlabelled
  survivor when its group is filtered away), an `action` (a link, or a window `CustomEvent`; it
  closes the mobile drawer first; drawn first in its group as a row like its items, never a
  filled button, so it never outweighs the page's own primary action) and `rows` from data (one
  item per record, before the static items: a short list a person returns to, pinned or recent
  records, never a whole table; rows carry no heading, so a list that needs one is a group of its
  own whose `label` names it). An item may carry children: **nested** ones open in place under it (a chevron with
  `aria-expanded`; open while the page is among them, else as the reader left it this session,
  in `sessionStorage`); a **drill** item's, or a drilling rows source's (`rows.drill`, a template
  whose `:id` each row fills), swap the whole panel for their level, under a back control and a
  title. The location decides the level (kit-ui's `navigation/nav-tree.ts`: the active-item rule run over every
  level, so a reload or a deep link lands drilled); the back control peeks one level up without
  navigating until the location next changes; focus moves to it only when a click drills in. In
  the mobile drawer a drill, a back press or a toggle keeps the drawer open and a leaf closes it,
  as Escape does at any level; reopening shows the location's level. The icon rail shows a back
  icon over the level's items, and a nested parent as one icon. Every group is a `role="group"`
  labelled by its label. **Badges from units**: `navBadges: { '<id>:<name>': source }` declares
  a count the kit fetches once its guard passes and an item in the nav (children and templates
  included) names its key (`count` reads the body, default `pagination.total`; an answer without
  one is reported on the console, once per key; zero shows nothing). Neither badges nor rows
  poll: the unit's `entity.changed` nudge invalidates the root. `createKitUi` refuses
  (`NavSourceError`) a badge key or a query-key root, children and templates included, outside the
  unit's id (the kit's `agent-run` included: key a count of the unit's runs on a run `subject`
  type of its own, which the kit nudges at each state change), a duplicate key and the kit's own
  two keys, and ANDs the unit's domain into every guard in its nav. Known gaps: one badge summing
  several queries (a parent never sums its children's), a unit word beside the count, footer
  cards, a unit adding children to another unit's or the app's item, a drilled row titled from a
  record outside the rows fetched (it shows the source's `more.label`), `:id` spanning more than
  one path segment, and moving the user menu into the side nav are not seams (the app owns
  `ui/nav.ts` and its layout).
- **User-menu links (`UiPlugin.userMenu`, `defineDomainUi`, `createKitUi({ userMenu })`)**:
  `{ to, label, icon, guard? }[]`, inside an organisation, after Profile and Notifications and
  before Settings and Admin; the app's links first, then each unit's, each behind its guard (a
  unit's also behind its domain gate). The kit's own links cannot be hidden through it.
- **Notification links (`UiPlugin.notificationLinks`, `defineDomainUi`)**: `{ '<id>.<type>':
  data => path | null }`, where a notification of the unit's OWN type goes when clicked, in the
  bell and on `/notifications` (`useNotificationLink`, kit-ui `navigation/notificationLink.ts`).
  The units' map is read first, then the kit's switch (`agent_run_awaiting_input`). A key outside
  `<id>.` stops the app at `createKitUi` (`NavSourceError`), so a unit cannot relink the kit's
  types or another unit's; an answer that is not a same-origin path (`isSameOriginPath`: `/…`, never
  `//…`, a URL, or a control character or backslash anywhere, which a browser strips or folds into
  `//host`) reads as no link. Known gap: the link is not gated by the unit's domain (the page it opens is).
- **Settling a unit's own notifications (`@rocketflare/kit-sdk/events`)**: beside `notify` /
  `notifyMany`, `markNotificationsReadByData(db, tenantId, type, key, values, realtime?)` marks
  read every unread one of `type` whose `data[key]` is among `values` (an approval answered, so
  the bell stops counting it) and nudges each reader's bell, and
  `rewordNotificationsByData(db, tenantId, type, key, values, { body, data })` rewrites the unread
  ones' words (half answered: what is left). Both are tenant-scoped and answer the count; only
  kit-core writes the `notifications` rows.
- **A unit's own auth flow cookie (`@rocketflare/kit-sdk/http`)**: `cookieJar(c)`,
  `setFlowCookie(jar, name, value)`, `readFlowCookie(jar, name)` and `clearFlowCookie(jar, name)`
  hold an OAuth connect's state, PKCE verifier and return path in the 10-minute HttpOnly,
  SameSite=Lax cookie the kit's own sign-in uses. The name must be `__Host-<unit id>_…` (the
  unit whose mount answered, a public or outside mount included): the helpers throw on another
  unit's prefix, a bare name and the kit's `__Host-session` and `__Host-oauth_state`, and the jar
  itself (`UnitCookieJar`) reads, writes and clears only the unit's own names, so a unit never
  reads the session cookie's value. A core route (no unit stamped) gets no jar. kit-core's own
  `cookieJar` and helpers, which the kit's sign-in uses, are unscoped. On a local http app the jar
  writes the cookie under the port's dev name, without `Secure`.
- **Framing a response (`ctx.embeddable(contentType)`)**: a plugin route that has proved its body
  is an `EMBEDDABLE_MIME_TYPES` type (PDF) or an `EMBEDDABLE_IMAGE_MIME_TYPES` raster image (PNG,
  JPEG, GIF, WebP — never SVG; an attachment preview) — from its own row, never the request — lets a
  same-origin page frame that one response, the opt-in `/api/files/:id` uses (§6, PDFs only). Any other type
  is refused (`false`) and `DENY` stands. Call it before any 304 early return.
- **Upload targets (`ServerPlugin.uploadTargets`)**: `PluginUploadTarget` entries from
  `@rocketflare/kit-sdk/uploads`. Each one has:
  - an `id` of `<plugin id>.<name>`;
  - `maxBytes`, at most 5 GiB (one PUT);
  - optional `contentTypes` (others 415) and a zod `fields` schema (without one, any field is a 400);
  - a required `permission: { action, subject }`, which the host checks before anything else (403),
    as the core targets check `create File` / `create Document`. Before that, the request becomes
    the unit's, as its own mount would make it: stamped with the unit (so `ctx.unitRole` is the
    person's role in it and `ctx.startAgentRun` holds to its `dependsOn`) and behind its door (404
    `domain_unavailable`, at `prepare` and again at `confirm`);
  - optional `prepare(ctx, { uploadId, filename, contentType, size, fields })`, which makes any
    further check and may return `{ key?, contentType?, state? }`;
  - `confirm(ctx, { uploadId, key, filename, contentType, size, state, bucket, read() })` →
    `{ status?, body }`;
  - optional `bucket: { binding, name(env) }`, which defaults to `FILES` and `FILES_BUCKET_NAME`;
  - optional `owner` (`PluginFileOwner { canRead(db, scope, fileId), deleteRefusal }`), for files
    that belong to a record of the unit's own: `confirm` records each `files` row with the
    target's id as its `scope` (`recordStoredFile`), and `/api/files/:id` asks the owner, as it
    asks kit-ai's `documents` target (§6): 404 on GET and DELETE to a reader `canRead` refuses, the
    owner's 409 on DELETE to one it admits. The unit's own route deletes the record and its file.

  The default key is `tenants/<t>/<plugin id>/<uploadId>-<name>`. A key of the plugin's own must
  sit under `tenants/<t>/<plugin id>/` and contain the `uploadId`, in plain path segments; any
  other is refused (500 `upload_key_invalid`, nothing recorded), because a failed confirm, the
  expiry and the prune delete the recorded key. No URL is handed out for a key that already holds
  an object (409 `upload_key_exists`). The client is `api.upload(target, file, { fields })` (UI) or `upload(...)` (CLI);
  the plugin never sees the bytes in a request.
- **A multipart route keeps the 1 MB cap**: the host's body limit runs before the route's own
  `bodyLimit`, so a file above 1 MB is a 413 `payload_too_large` the route never sees. A file is
  an upload target, never a request body (`uploadPaths`, `uploadLimits` and the multipart clients
  `api.postForm` and the CLI's `postForm` left in 1.0). `pnpm plugin check` warns when a plugin's
  server source reads `parseBody()` or `formData()` and the plugin declares no `uploadTargets` or
  public-mount `bodyLimitBytes` (a warning, because a small text-only form is fine at 1 MB).
- **Destinations (`useNavigationEntries()`)**, from `@rocketflare/kit-sdk/ui-kit`: every place the reader may
  open as one flat list of `{ id, label, to, group, icon?, keywords?, source }` — the side nav as
  `SideNav` composes it (`composeNav` over the app's nav, `ui/nav.ts`, and every unit's `nav`;
  nested children and drill panels included, a drill panel's pages grouped under its label), the
  `/settings?tab=` tabs (the core list in `pages/settings/tabs.ts`, which `SettingsLayout` renders,
  plus every plugin's `settingsTabs({ can })` — each tab may carry a `guard` (`PluginSettingsTab`,
  the same `NavGuard` as a nav item, so `{ feature }` hides it where the organisation lacks the
  flag), all behind the page's `admin`; the page draws them as a grouped left nav,
  `URLSectionNav`, each tab under its `group`: the core ones under Workspace, AI and Connections,
  a unit's under the group it names, or Integrations for a plugin and App for a domain), and the
  Home quick
  links (plugins' `homeLinks`, then the core ones). Each is filtered by `useNavGuard`, the first
  entry for a path wins, and `source` is `kit` or the contributing plugin's id. It is what a
  command palette searches; `navigationEntries(plugins, checks)` is the pure half.
- **UI registries (`UiPlugin.extensions`)**: the browser twin of `ServerPlugin.extensions` — plain
  data under a key the OWNING plugin names (`global-search.commands`), read with the hooks `useUiExtensions(key)`
  (and `useUiExtensionSources(key)` for the error message) from `@rocketflare/kit-sdk/ui-kit`
  and narrowed by that owner's schema. It ships in the main bundle with the UI entry, so data only.
- **`listAgents(ctx)`** from `@rocketflare/kit-sdk/ai`: every registered agent (the kit's and each plugin's) as
  `{ key, title, description }` — the catalogue `GET /api/agents` serves, for a plugin that lists
  or searches agents. Loaded at call time, off the API's load path; the caller applies the guard
  (`read AgentRun`).
- **`resolveOwnerTenant(db, config, ownerSlug?)`** from `@rocketflare/kit-sdk/identity` finds the tenant that owns a
  public surface: `getSingleTenant` under `single`, by slug under `multi`. It returns null for a
  missing slug under `multi`, an unknown slug, and any tenant whose `status` is not `active`. This
  and the plugin's config parser are the only places a plugin should branch on `TENANCY_MODE`.
  **Known gap:** under `multi` it matches a slug, and a slug can be renamed or reused, so a tenant
  that renames or is deleted frees a public host for whoever registers that slug next. Bind by id
  before tenants can own public sites themselves.
- **Identity (the identity seam)**: a public handler that has proved a person signs them in with
  `identityFor(c, id).signIn(...)` — the kit links, admits, applies an `idp` membership and mints
  the session (§2) and the plugin returns the redirect it answers; it never touches
  `user_sessions`, cookies or `tenant_users`. **Linking by email is opt-in — decided:** a sign-in
  (or `upsertUser`) whose email belongs to an account with no link from this plugin is refused
  (`account_exists`) unless it passes `linkByEmail: true`, which a plugin sets only when it has
  proved its IdP owns the email's domain (a DNS-verified domain on the connection) — a per-tenant
  IdP can assert any address, so linking by email alone would let one customer's IdP sign in as
  anyone. **A subject with no link also needs it to CREATE an account**, with the same
  `account_exists` either way: otherwise the IdP could reserve an address before its owner arrives
  and keep a working link to the account they sign in to. A `BOOTSTRAP_ADMIN_EMAILS` address is
  never created or linked through the seam (admission's `proof: 'plugin'` never earns the platform
  role either); the operator signs in with a kit method. A suspended tenant is refused on every
  tenant-taking method: 403 `tenant_suspended`, and `signIn` naming it answers `no_access`. `provisionFor(ctx, id)` is the cookie-free half, from
  any `PluginContext` (SCIM, a directory sync): `findUser`, `upsertUser` (creates with a link and
  no session; a block stays; an unverified email never links to an existing account),
  `setMembership` / `removeMembership` (`source = 'idp'` only, so read-only in the app — 409
  `idp_managed` — and never an owner, support or manual row), `deprovision` and `listMembers`.
  Any unit may call it under its own id, an app domain included (a roster the domain administers
  itself): what it writes is read-only on Settings → People, whose "Managed" badge and 409 say
  "managed outside this app", naming no identity provider.
  **`removeMembership` is the membership only** (the IdP stopped granting the tenant: its sessions
  are UNPINNED and fall back to another membership); **`deprovision` is a leaver** (SCIM
  `active: false`): the same removal plus DELETING the sessions pinned to that tenant, answering
  `{ removed, sessionsEnded, retained }` — `retained` is a manual/owner/support row it left, with
  its sessions — and `blocked`. **Decided: never global in multi mode** — no `blocked_at`, no
  other tenant's sessions or memberships, because a tenant's IdP speaks for that tenant only; the
  person's API keys in that tenant stop authenticating because `validateApiKey` joins the
  creator's membership there (401). **Decided: in single mode `deprovision` BLOCKS** — the one
  tenant is the deployment, so the multi-mode reason (the person's other tenants) does not exist,
  and without a block a magic link, Google, another plugin's sign-in, dev login's `onNoTenant` or
  the session left with no pinned tenant would let the leaver straight back in. It sets
  `users.blocked_at` with `blocked_source = 'plugin:<id>'` and deletes EVERY session (keys answer
  403 `blocked`), answering `blocked: true` — only for a person the IdP speaks for (it just
  removed their `idp` row, or they carry this plugin's link), never with a `retained` row, and
  never a global or bootstrap admin (logged: no IdP locks the operator out). The block has a
  source so reactivation cannot undo an operator: the SAME plugin's `setMembership` (SCIM
  `active: true`, a role again) lifts a `plugin:<id>` block and nothing else; the admin console's
  Block writes `manual` (and takes over an IdP block), Unblock clears either, NULL means manual;
  `upsertUser` and `signIn` never lift one. A tombstone `onNoTenant` checks was rejected: it would
  close one door of six, where `blocked_at` is already checked by every sign-in, the session
  middleware and API keys. In single mode every tenant-taking method also accepts only THE tenant
  (`getSingleTenant`), `packages/kit-core/tests/api/tenancy-single-identity.test.ts` proves the mode end to end.
  The driver kit check's `identity.test.ts` runs sign-in, provisioning and the single-mode block under both
  drivers. Every tenant-taking method 404s a missing tenant; the CALLER must have proved its right
  to that tenant, the `PublicCtx` contract. `loginMethods(cfg)` contributes login-page buttons whose `startPath`
  must sit under `/api/hooks/<id>/`, and whose `errors` copy is keyed `<id>.<name>` —
  `plugins.test.ts` fails a stray one, and `GET /auth/methods` drops it with a log. `example-feature`'s dev-only `/api/hooks/example-feature/sso/*` is the
  worked example.
- **SSO required (`ssoPolicy`)**: `(db, email, { config }) => Promise<{ required: true; methodId;
  label?; connectionId? } | null>` — "my connection claims this email's domain; send them to my login method
  `methodId`". The host asks every plugin once per sign-in attempt and enforces the answer on all
  of its own methods and on every OTHER plugin's `signIn` (§2); `evaluateSsoPolicy` is pure over
  the plugin list and `plugins.test.ts` drives it with fixtures (claim, other plugin, throw,
  malformed answer, undeclared method, break-glass). Keep it to one indexed lookup on the domain,
  answer `null` for a domain no connection claims, and let a real failure throw (the host fails
  closed). The host does not verify the domain, end existing sessions or check `provisionFor`.
  `example-feature/services/sso-policy.ts` claims `@sso-required.example.test`, development only.
- **Inbound email**: `emailHandlers` route Cloudflare Email Routing mail ("Send to a Worker") to
  a plugin by the recipient's LOCAL PART — `receipts` takes `receipts@…` and `receipts+tag@…`, `*`
  is the catch-all — through the Worker's `email` export (`emailHandler(kit)`,
  `packages/kit-platform-cloudflare/src/email.ts`, over `dispatchEmail` in `packages/kit-core/src/email/internal/inbound.ts`, which reads only the
  neutral `InboundEmail`; a plugin's handler still receives Cloudflare's `ForwardableEmailMessage`
  itself, `reply` included). The host validates config, opens one DB client (closed after the
  handler's `waitUntil` work), `setReject`s an address nobody claims and rethrows a handler's
  failure (a temporary failure the sender retries, never a bounce). The handler gets `emailCtx` —
  `CronCtx`'s shape, no tenant: an address is not an organisation — and owns MIME parsing, sender
  checks, tenant resolution and storage; it should store, write a row and enqueue. Routing an
  address to the Worker is a per-zone dashboard step. `plugins.test.ts` refuses two plugins
  claiming one local part.
- **A callback completing a signed flow**: `verifyState` proves who minted the state and when, not
  that they still may. `memberCan(ctx, { tenantId, userId }, action, subject)` from `@rocketflare/kit-sdk/public`
  re-reads the membership, role, account block and tenant status now; a public callback calls it
  right after `verifyState`, with the action and subject the start route guarded.
- **Background feature checks (D34)**: `JobCtx`, `CronCtx`, `PublicCtx` and `EmailCtx` carry
  `storage()` (R2 under `tenants/<id>/<plugin id>/…`, purged with the tenant) and `features(tenantId)` — the same resolution as `auth.features`, with no user, so a cron that fans
  out across tenants can skip the ones whose flag is off. `AgentCtx` and `ToolCtx` carry the same
  `storage()` (one `filesStorage(store)` behind every context's: the request's or event's
  `platform.storage`, else `storageOf(ctx)` over the context's bindings), keyed under the run's
  tenant.
- **Starting agent runs from the background**: the same four contexts carry
  `startAgentRun({ agentKey, tenantId, input, idempotencyKey?, concurrencyKey?, triggeredBy?, subject? })`
  → `{ runId, status, deduplicated }` — `POST /api/agents/runs` without a request, through the
  same `enqueueRun` (validation, exclusive slot, active-run cap, daily budget, the Workflow start;
  each refusal a throw, so a job retries). A job passes an `idempotencyKey` naming the WORK
  (`receipt:<documentId>`), so a redelivery answers the first run instead of starting a second
  (§9). `triggeredBy` is the requester whose access the run's tools read; omitted, a system run.
  It is part of `feature-agents` and reaches the runtime by a function-scope import (the agent
  registry reads the plugin barrel). `@testkit/unit`'s `makeJobCtx` / `makeCronCtx` /
  `makeEmailCtx` record every call in `startedRuns` and take a `startAgentRun` replacement.
- **Starting agent runs from a unit's route**: `RequestCtx.startAgentRun({ agentKey, input,
  idempotencyKey?, concurrencyKey?, subject? })` → `{ runId, status, deduplicated }` starts a run
  AS the signed-in person: the tenant and the requester are the request's, and it calls the kit
  route's own `startRun` (kit-agents `runs/run-actions`), so `create AgentRun` and the matrix's
  cell for the agent (403), the agent's unit open to the person (404 `domain_unavailable`), input
  validation (400), the cap and the budgets (429), the engine (503) and the exclusive slot (409
  when another member holds it) are the route's. On top, the unit answering (its stamped
  `unitId`) may start only its own agents, the core ones and those of a unit in its `dependsOn`
  (403 `agent_outside_unit`); a core route, with no unit stamped, starts nothing (the same 403):
  its `door: 'unit'` would otherwise pass a `startedBy: 'unit'` agent. The input is the unit's code's, not the person's typing, so the run
  is stored with `input_from_requester = false` and its URLs grant the tools nothing. A
  `concurrencyKey` narrows the slot to one active run per key, as for every `enqueueRun` caller:
  an exclusive agent becomes exclusive per key (no key, its one slot for the organisation), a
  non-exclusive one gains a slot per key. `POST /api/agents/runs` takes the same optional
  `concurrencyKey` (≤ 300 characters). An `idempotencyKey` is the
  person's (the user id is folded into the derived run id): another member's same key is another
  run, and learns nothing of this one.
  `makeRequestCtx` starts a real run as its person and records it in `startedRuns`.
- **Answering and cancelling a unit's own runs**: `RequestCtx.answerAgentRun(runId, { interruptId,
  status, payload? })` and `RequestCtx.cancelAgentRun(runId)` act on a run of the answering unit's
  OWN agents (`agent_runs.domain` is its `unitId`), as the signed-in person, where **the unit's
  route guard is the permission**: a queue that lets anyone with `update Invoices` answer an
  invoice agent's question or set its run aside calls `ctx.guard('update', 'Invoices')` and then
  the door. The kit's run visibility, the agent's `approvers` and an ask's assignees are not
  asked, so a member who did not start the run may act on it; that is the point. What stays:
  another unit's run (a `dependsOn` edge included), another organisation's run and no run are
  the same 404; a core route is 403 `agent_outside_unit`; the answer keeps the kit route's
  validation (400), one-answer-wins (409 `interrupt_not_pending`), resume and activity row, and
  the cancel `cancelRunAs`'s transitions and activity row (kit-internal: kit-agents
  `runs/internal/unit-door.ts`, which only kit-sdk and the test kit call). The run's own page and inbox are unchanged: the person still sees there only
  the runs the matrix shows them. An agent's `approvers` stays `'requester' | 'admin'`, not a
  subject: a subject there would have to widen who SEES the run, the inbox and the notifications
  as well, where a unit's door widens only the action its own route guards.
  `makeRequestCtx({ unitId })` carries the same door.
- **Settling a stale run from a unit's route**: `settleAgentRun(ctx, runId)`
  (`@rocketflare/kit-sdk/agent-runs`, over `RequestCtx.settleAgentRun`) settles one run against the
  run engine now rather than at the hourly sweep, as the kit's own run read does (`settleOnRead`):
  a `queued`/`running` run whose instance ended is settled (`failed` with the engine's message, …),
  an `awaiting_input` run whose every ask expired is expired, and a run the engine still holds is
  untouched; it answers the status after. Another organisation's run and none are the same 404; an
  agent of a unit the answering unit neither is nor `dependsOn` is 403 `agent_outside_unit`, and so
  is any call from a core route (no unit stamped), before the run is read. No
  permission of the person's is asked: the unit decides by the record it reads. One engine call per
  active run, so a unit calls it for a run it has reason to think dead (active past its own
  deadline), not on every read. `makeRequestCtx` takes a `settleAgentRun` option; without it the
  call throws, and `request(...)` proves the real door.
- **Plugin events (D42)**: "something happened in a plugin" as a declared, durable, tenant-scoped
  fact — the way an inbound email is something that happened outside. **Declare** in the shared
  entry, `events: { '<id>.<thing>.<happened>': zodSchema }` (never `kit.`; listed in `plugin.json`
  `"events"`; `plugins.test.ts` and `plugin check` refuse a mis-prefixed, colliding or undeclared
  name), so `EventName` / `EventPayload<E>` are derived types. **Emit** with `ctx.emit(name,
  { payload, idempotencyKey? })` on `RequestCtx`, `AgentCtx` and `EventCtx` (tenant-bound), or
  `{ tenantId, payload, … }` on `JobCtx`, `CronCtx`, `PublicCtx` and `EmailCtx`: it validates the
  payload (400), writes one `plugin_events` row (deduplicated per `(tenant, name, key)`; an emit
  that recorded but never queued is re-queued by the same key), then queues ONE `event.deliver`
  job per subscriber carrying ids only — it never runs a handler. The payload is kept
  `EVENTS_RETENTION_DAYS` (7, the nightly `pruneEvents` task), purged with the tenant, re-read and
  re-validated under the tenant predicate on delivery, and never logged. **Subscribe** with
  `ServerPlugin.eventHandlers: [{ event, name, handle(event, ctx) }]` (adapt with `eventCtx(ctx)`:
  tenant-bound `emit`, `enqueue`, `nudge`, `features()`, `storage()`, `startAgentRun`,
  `startBoundAgent`); a copy's own code subscribes the same way, from a domain's `eventHandlers`
  (§20). The subscribers are read from the units the caller holds (`kit.units`): every unit's
  `eventHandlers` in unit order, then the agents' triggers, which the kit's agents unit derives.
  A throw retries that subscriber alone (the jobs backoff); a 4xx `ApiError` is logged and acked.
  **Agent triggers**: `AgentDefinition.triggers: [eventTrigger(event, { where?, input })]` starts
  a run per matching event through `enqueueRun` (input schema, exclusive slot, active-run cap,
  daily budget), idempotent per (event, agent) via the run key `event:<eventId>`; the run records
  `trigger_event` / `trigger_event_id`, the runs page and run page show the event, and the
  `agent_run.requested` activity row says `via: 'event'`. **Bindable agents** (a no-code "On
  submit, start" picker): an agent opts in with `bindable: [eventBinding(event, { input })]`;
  `GET /api/agents/bindable?event=` (any member) and `listBindableAgents(event)` list them;
  `EventCtx.startBoundAgent(key)` starts one for the DELIVERED event and re-checks the opt-in on
  the server — an unknown key, a plain agent, a merely triggered one and a `startedBy: 'unit'`
  one are all 403 `agent_not_bindable`, so a forged or stale key starts nothing. `@testkit/integration`'s
  `deliverEvents(env, db)` runs the queued deliveries through the real consumer. **The kit's
  own events** (`kit.…`, today `kit.agent-run.settled`, §9) are subscribed to the same way and
  never emitted by a unit: `Emit` takes a plugin's names only, and `emitEvent` refuses a `kit.`
  name; `plugin_events.source` is `kit:agents`. Worked example:
  `example-feature` (`POST /notes` emits `example-feature.note.created`, `events/note-created.ts`
  audits it, `agents/note-stats.ts` is triggered unless the title starts "draft", and bindable).
- **Knowledge ingest (D34)**: `ingestDocument` / `ingestDocumentFile` / `deleteIngestedDocument`
  over the kit's ingest paths (§9). With an `externalId`, the same `(tenant, source, externalId)`
  UPDATES the row — text, owner, visibility, grants, chunks, the stored original — so a sync can
  replay safely. Group ids are checked against the tenant first. A plugin's document is
  `origin: 'integration'` — the weakest trust for the facts read from it (D43) — and an optional
  `reviewerUserId` (the person who connected the source) reviews those facts. This file belongs to the
  `feature-knowledge` surface; a plugin that ingests requires it.
- **Platform knowledge**: `ingestPlatformDocument(ctx, { source, externalId, title, text })` /
  `prunePlatformDocuments(ctx, { source, keepExternalIds })` write the tenant-less corpus (§9).
  They take ONLY `JobCtx | CronCtx`, which now carry `kind: 'job' | 'cron'`, so the structurally
  identical `EmailCtx` and `PublicCtx` are a type error, and they check at run time too. The
  `source` must be `<installed plugin id>:<kind>` (never `kit:`). Ingest embeds synchronously with
  the platform embedder, throws `PlatformEmbeddingsError` (503) with nothing written when there is
  none, and returns `unchanged` for the same title and text. `searchKnowledge(ctx, { query, limit,
  sources?, filters?, platformSources?, signal? })` → `{ hits, semantic }` works from any context with a
  `scope` and falls back to keyword search. `ServerPlugin.knowledgeSources?(scope)` adds platform
  sources to the kit's `search_knowledge` tool (unioned; an unnamespaced source is dropped, a throw
  skipped). `fuseByRank` / `anyTermTsquery` / `candidatePoolSize` are exported for a plugin's own
  corpus. **Never put tenant data in a platform document**: every organisation can read it.
- **Knowledge entity types** (D43, §9): `ServerPlugin.knowledgeEntityTypes` is a list of
  `EntityTypeRegistration`s (`@rocketflare/kit-sdk/knowledge`) whose rows extraction may attach facts to — a FIELD
  on the plugin contract, not a barrel, so the seam is still six barrel lines. Each `type` is
  `<plugin id>.<name>` (a domain's the same, under its id; a bare name is refused); `table` is
  optional and, when given, one of the plugin's own tables with `labelColumn` for the kit's
  trigram resolver (`defaultEntityResolver`, exported so a plugin's own `resolve` can wrap it) or
  a `resolve` that filters by `scope.access.tenantId`.
  `knowledgeEntityTypes()` composes every plugin's and domain's and throws on a bad one; the
  config test runs it over the installed set. A fact is never written into a plugin's column.
- **Skills**: a plugin ships agent skills at `skills/<dir>/` in its own tree and declares them in
  `"skills"`; `add` copies each to `.claude/skills/<dir>/` (the one place outside its roots a
  plugin may write) and records it on the surface, `upgrade` REPLACES it (never patches — an agent's
  instructions are the plugin's outright), `remove` deletes it. `<dir>` is `<id>` or `<id>-*` and
  its SKILL.md `name:` equals it, so a plugin skill can never shadow a kit `rf-*` one; an existing
  directory is a refusal. `plugin check` fails a declared skill that is missing, misnamed or
  undescribed, and a directory in the plugin's namespace it does not declare. `.claude/` in a
  plugin repository stays that repository's own tooling. `example-feature` ships one.
- **Claude Code hooks** (`claudeHooks`): `{ "<Event>": [{ command, matcher?, timeout? }] }`, merged
  by `add` into the host's `.claude/settings.json` (created if absent) as one matcher group per hook
  at the end of its event; `upgrade` replaces them and `remove` takes out exactly them, so a round
  trip is byte-identical (and deletes a file `add` created). The command may only be
  `node "$CLAUDE_PROJECT_DIR/.claude/skills/<dir>/<script>"` plus plain flags, over a script one of
  its declared skills ships: a hook runs in the developer's coding agent, so it can run nothing the
  plugin does not ship and `remove` does not delete. That skill directory is also what identifies
  the plugin's entries (the longer id wins on a shared prefix). `plugin check` fails a declared hook
  missing from the file, an undeclared one in the plugin's namespace and a missing script.
  **Known gap:** `.claude/settings.json` is scaffold: a kit release changing the kit's own hooks
  replaces it while the app has not changed it, and merges the kit's change into one it has; where
  the two collide, the kit's change is a suggestion the app carries over by hand.
- **Host files** (`hostFiles`): `[{ path, from }]`, a file or directory the plugin SEEDS for the
  developer under `docs/<id>/`, `apps/web/public/<id>/` or `apps/web/src/host/<id>/` (nowhere
  else). `add` copies only what is absent; `upgrade` never touches one, and seeds only an entry the
  release adds; `remove` leaves them and lists them. The surface records them in `hostFiles`,
  outside `paths`, so the kit's file classification knows whose they are and `remove` deletes none.
  A plugin imports its own `apps/web/src/host/<id>/` as `@/host/<id>/…` (the existing `@/*` alias),
  and only its own id's (`packages/kit-testkit/src/fixtures/plugins.ts`). **Known gap:** `plugin export` does not write
  host files back to `from` — they are the app's content, not the plugin's.
  A plugin PACKAGE carries both the same way: `from` is a path in the package (a `seed/` folder,
  never `src/`, `scaffold/`, `skills/` or a manifest), seeds are rendered as its scaffold is, and
  hooks run a script its declared skill ships. Only its scaffold imports `@/host/<id>/…` (a package
  file never imports `@/`): the assembly hands the engine what it needs from there. `plugin
  convert` leaves a `host-seed` item for each entry: the host holds only the seeded copies, so the
  author copies the seeds in from the plugin's repository.
- **Hooks** (`onTenantCreated`, `onTenantDeleted`, `onTenantStatusChanged`, `seed`, `seedDemo`) run
  post-commit, are idempotent, and are try/caught. `onTenantCreated`'s `features` are the new
  organisation's own (the deployment's flags resolved for it), on every path that creates one:
  sign-up, "create organisation", an admin's approval and IdP-managed tenancy; its last argument,
  `{ units }`, and the seed hooks' `ctx.units` are the app's units, so a hook that seeds from a
  registry other units fill reads it with `extensions(ctx, key)`. `seed` runs on EVERY `pnpm seed` (demo or not)
  for reference data a plugin needs to be usable, `seedDemo` only with `--demo`; each runs across
  the units in dependency order (`seedOrder`: a unit after the installed units its
  `requires.plugins` or `dependsOn` names, so it can link to their rows; barrel order otherwise); both get
  `ctx.setFeature(key, enabled?, tenantId?)`, a per-organisation override (unknown key throws), and
  `pnpm seed --feature <key>[=on|off][@<slug>]` writes the same row afterwards
  (`packages/kit-tools/src/seed/seed-features.ts`). DO state is purgeable only through instance
  names **derived** from the tenant id. `onTenantStatusChanged(db, tenantId, status, env)` runs
  after a global admin suspends (`'suspended'`) or reactivates (`'active'`) a tenant, from
  `setTenantSuspended` (`runTenantStatusChangedHooks`, after the kit's own suspension work), each
  failure logged as a warning and swallowed: it is how a plugin that caches or publishes a tenant's content outside the auth
  middleware's reach (a public page, an edge cache) stops serving it. Its fifth argument, `after`
  (`AfterCommitContext`: `{ platform, config, logger }`), lets it queue work the change should
  cause (an email to the admins). `afterMembershipEnded(db, endings, after)` is the same kind:
  after the transaction that ended memberships or set a block has committed (a member's removal or
  leaving, an admin's block, a provider's block, a provider's sync that removes memberships; never
  a `support` row ending), called ONCE per act with every ending it made (a sync may end several),
  each unit in its own try/catch, a failure logged as a warning, never undoing the act. Both hooks'
  `after.platform` is re-stamped for the hook's unit (`afterCommitFor`, `units/unit-hooks.ts`), so
  a job one queues into an organisation the acting person is not in carries the unit's system
  actor and is not refused `enqueuer_lost_access`. Two hooks are part of their
  operation, not best-effort, and run with no try/catch: `onMembershipEnded(tx, event)` inside the
  transaction that removed a membership or set a block (a throw rolls it back; `tenantId` is absent
  for a block, `actorUserId` for a provider's sync; a global admin's `support` row ending is
  `member_removed` too), for a per-person grant that must end with it;
  and `onTenantSuspended(db, tenantId, ctx)` after the status write (a throw fails the suspension).
  One hook is asked BEFORE its operation: `onTenantDeleting(db, tenant, env)`, awaited by both
  delete routes before the cascade (`runTenantDeletingHooks`, from `deleteTenant`), unit by unit
  in list order, with the tenant's rows intact — to export or archive the unit's records, or clean
  up what the cascade will not reach and `onTenantDeleted` could no longer find (rows keyed by
  something other than the tenant id). Returning `{ refuse: reason }` (`TenantDeletionRefusal`)
  refuses the delete on purpose (409 `tenant_deletion_refused`); a throw or a hook slower than
  `TENANT_DELETING_HOOK_TIMEOUT_MS` (10 s) blocks it (409 `tenant_deletion_hook_failed`) unless a
  global admin forces it, which skips the failed units only. The run stops at the first unit that
  objects, so a later unit may still stop a delete an earlier one prepared for: the hook is
  idempotent, and anything that cannot be taken back (telling an outside system the organisation
  is gone) belongs in `onTenantDeleted` (§1, "A unit is asked before the delete").
- **Traps measured, now rules**: registries a plugin composes into are FUNCTIONS, not consts
  (module-evaluation order); a value a plugin needs moves to a leaf module; browser-read registries
  are separate files from composing ones; plugins declare `relations()` for their own tables only
  (drizzle type intersection); annotate `const ctx: RequestCtx` so `never` narrows.
- **`example-feature`** is the vendored reference that exercises every slot. It exists to be
  deleted.

**D31 decisions** (cited by number in code comments):

| # | Choice |
|---|---|
| 1 | First-party only; the install plan waits for a human |
| 2 | The kit is bare; `defaultPlugins` + a bootstrap step install an app's own set on its fresh clones (empty in the kit: analytics is opt-in) |
| 3 | `example-feature` is the reference plugin |
| 4 | A plugin is recorded as a `kind: 'plugin'` surface; `readManifest()` is the one kit-vs-app predicate |
| 5 | Compatibility is proved in CI from both ends (`kit.yml` with `defaultPlugins` + `ci-plugins.json` installed; `plugin-ci.yml`; `kit:release` refusal); the plugin matrix proves every plugin's latest release on each kit tag, reporting through the run alone |
| 5b | *(reversed)* a `PLUGIN_API` integer beside `requires.kit` |
| 5c | Compatibility is observed: derived `uses` against the ledger by name, plus a `"kit"` range; neither refuses |
| 6 | Cubes/fact tables/dashboards are plugin-owned registries via `extensions`, narrowed by the owner |
| 7 | Analytics extracted with no compatibility path (tables become `analytics_*`) |
| 8 | Pages are `lazy()`, proved by a source-level test |
| 9 | Four published entries; deep imports fail in either direction |
| 10 | Phase A shipped as four PRs, one release |
| 11 | Uninstall drops tables by default, `--archive` on request |
| 12 | Provisioning writes plugin bindings into both tomls (`kv`/`queue`/`r2` created; `workflow`/`durable_object`/`images` declared) |
| 13 | Every manifest has a required `repo` |
| 14 | The inbound surface is injected context (the `*Ctx` family), not imported symbols |
| 15 | What cannot be injected is a declared entry (kit-sdk's `schema-symbols`, the split UI kit, `@testkit/*`) |
| 16 | A printed instruction is not a mechanism — hence the worker-exports barrel |
| 17 | DO migration tags are append-only and host-owned |
| 18 | Out-of-Postgres tenant state is purged via `onTenantDeleted` over derived DO names |
| 19 | Test builders refuse a fake database |
| 20 | Every plan step is declarative, agent or human (`kind` in `--json`) |
| 21 | `plugin check` is an exhaustive, untiered oracle that reads comment-free code |
| 22 | Table prefixes are convention; collisions are the check |
| 23 | A plugin ships agent skills: `skills/<dir>/` → `.claude/skills/<dir>/`, namespaced by id, replaced on upgrade |
| 24 | Inbound email is a slot keyed by local part; the host dispatches and rejects, the plugin parses, authenticates and stores |
| 25 | A background context starts an agent run through the route's own `enqueueRun`; idempotency is a derived run id, not a new column |
| 26 | Plugin identity is `identityFor(c, id)` / `provisionFor(ctx, id)`, links under `plugin:<id>`, memberships through the core `idp` primitives; login buttons are declared, never rendered by the plugin |

**D42 decisions** (plugin events and agent triggers):

| # | Choice |
|---|---|
| 1 | Events are declared in the shared entry (zod), namespaced `<id>.`, never `kit.`; the registry is server-side, derived from the shared barrel |
| 2 | Emit records then queues; one delivery job per subscriber, ids only; the payload lives in `plugin_events` for `EVENTS_RETENTION_DAYS` |
| 3 | Emit on a tenant-bound context takes no `tenantId`; only the background contexts name it |
| 4 | A trigger and a binding start through `enqueueRun` with the key `event:<eventId>` — at most one run per (event, agent) |
| 5 | `triggeredBy` stays a person; the event is its own two columns on `agent_runs` |
| 6 | A bound start is a method on the DELIVERED event's context, so neither the event nor its tenant can be forged, and the opt-in is re-checked there |
| 7 | A subscriber's 4xx refusal is acked; anything else retries that subscriber only |

**Plugin events known gaps (D42):** an app's code outside a domain can neither DECLARE nor subscribe to
events — make that code a domain (§20), whose
`SharedDomain` declares `events` exactly as a plugin's shared entry does (the registry reads
`sharedUnits`, plugins and domains alike; `example-hr` declares `example-hr.leave.approved`);
emit is not transactional with the caller's write (emit after the row is stored, with a key naming
it); a binding has no `where`; there is no event log UI and no replay of a pruned event;
subscribers run in queue order, with no ordering guarantee between events.

**Plugin packages.** A release whose plugin folder holds `plugin.json` beside `package.json` is a
package plugin, handled by
`packages/kit-tools/src/plugins/package/plugin-package.mjs` through the same `pnpm plugin` commands.
`add` fetches the folder into the mirror (`.upgrade/plugins/`), checks it against its own
`release.json` (every file hashes; nothing extra but `docs/upgrades/`; no path that escapes, is a
case twin, a symlink, ignored or holds a control character), holds what the release names to the
plugin's own places (its scaffold only under `apps/web/src/plugins/<id>/`,
`apps/web/tests/plugins/<id>/` and `apps/cli/src/plugins/<id>/`; its package name
`@<scope>/plugin-<id>`, equal to its `release.json`'s and no name the workspace or the app's
dependencies already have; its `scaffold.assembly` files plain paths it ships there; `plugin.json`
format 1 and no control character in any string), reads what its code imports as well as what
its `uses` declares against this kit's ledger and its `"kit"` range (warnings, never a
refusal), and plans every write before the first: the
package byte for byte at `packages/plugin-<id>/`, its `scaffold/` translated and formatted into the
app (a path the app holds with other bytes refuses, exit 7), one barrel line per subpath it exports
or file `scaffold.assembly` names (`@rocketflare/plugin-<id>/server`, `…/contracts`, `…/schema`,
`…/worker`, `…/cli`; `…/build`, Node-only build tooling a scaffold config file imports, gets no
barrel line), `"@rocketflare/plugin-<id>": "workspace:*"` in each consumer's
`package.json` (with each library its `plugin.json` `dependencies` names for its scaffold, which
compiles in the app and resolves from the app's packages: added where the app lacks it or holds a
range outside the declared one; `remove` leaves them), and the surface (`anchor` the package's `plugin.json`, `package` its package name). `--apply` writes them deletes-first and records last, so a run killed between two is
undone by `git checkout -- . && git clean -fd`. The plan says a release is its author's code (its
package runs in the Worker, its scaffold tests and its `package.json` install scripts on this
machine: pnpm runs a workspace package's `postinstall`), shows each script, and lists the
third-party dependencies it brings (fetched at the install; `release.json` does not cover them).
Then `pnpm install`, the test tiers, the toml
declarations, the generated docs and `plugin check`. `upgrade` merges the package per file as
`kit:upgrade` merges a kit package (an untouched file replaced, an edited one merged three ways, a
conflict written with its markers or kept), and merges the scaffold as `kit:upgrade` does, from
the installed release's `scaffold/` rendered into the app's names (a conflict keeps the app's file
and leaves a suggestion under `.upgrade/plugins/<id>/<release>/suggestions/`). `remove` deletes the
package and the scaffold files still as the installed release renders them (and lists any
git-ignored file deleted with the folder), unwires, drops the surface, leaves tables and toml blocks; a file the
app changed or added in the plugin's folders needs
`--force-app-owned` (a plugin folder with no surface fails the app's checks). An app's own package (`pnpm plugin add packages/plugin-<id>`)
has nothing to fetch or verify (`source.repo` `.`); `remove` deletes it only with `--force-app-owned`.
A plugin package that extends another (a `connectors` provider such as `m365`) imports it by
package name, through one of its exports (`@rocketflare/plugin-connectors/server`), never its old
tree path; lists it in `package.json` `dependencies` (`workspace:*`) and in `requires.plugins`
(`plugin check` fails a dependency on a plugin package that `requires.plugins` does not list); and
its `src/registry.test-d.ts` registers that plugin's unit and tables before its own, since its
typecheck compiles the other package from source. `plugin convert` writes all three when the other
plugin was converted first. A read of another plugin's tables (through `allTables`) counts that
plugin too, whether it is a package already or a tree its own convert has yet to make one: a
required one becomes a dependency, any other an `optional-peer-table` item.
`plugin export <dir> [--check]` writes a package's `uses` and `release.json` (a `minKit` floor
becomes a `"kit"` range; recorded `hashes` are dropped).
**The app's own plugin package** (its surface recorded `appOwned`, or `source.repo` `.`):
`upgrade` says it is the app's own and there is nothing to upgrade it from (edit it in place),
exit 0; `list` shows its source as "this app's own". `add packages/plugin-<id>` of it once
installed re-wires it (`Rewire plugin <id>`): each barrel's line for the package is taken out as
it was wired (by a package subpath or an assembly file) and put back from the manifest as it is
now, so a package that gained or dropped a scaffold assembly is wired to it. It writes the barrels
and nothing else (no scaffold, records, hooks or dependencies); a line already right is
left, and an assembly file missing from the app refuses `assembly-missing`. A barrel whose bytes
are not what the barrel writer would write (`normaliseBarrel`: a blank line after the header it
never writes, lines out of order) is re-written as the writer's, and the plan's notes say what
moved (`re-written as the barrel writer writes it (1 blank line removed)`); a barrel already right
is a no-op. `plugin convert` lays a re-pointed line out the same way, so a package name that sorts
before the tree's relative one leaves nothing for a formatter to move. A published plugin
already installed is still refused (`installed`: `plugin upgrade` moves it).
**`plugin check <id>`** shows that plugin's findings and exits on them alone: every plugin is still
read, so a collision with another (a table, an event, a tool) is in scope for both, and a closing
line counts what the other plugins have (`pnpm plugin check` shows it). With no id, every finding.
**One command writes a checkout at a time.** `plugin add|upgrade|remove|convert` with `--apply`,
`kit:upgrade --apply` and the rename take `.upgrade/tree.lock` (pid, command,
start; `packages/kit-tools/src/upgrade/tree-lock.mjs`): a second refuses, naming the first; a lock
whose pid is gone is taken over with a line saying so; it is released on exit and on SIGINT,
SIGTERM or SIGHUP (a SIGKILL leaves it, stale). A plan takes none, and a command the holder runs
inherits it (`RF_TREE_LOCK_PID`).
**The kit's example plugin is a package the kit ships.** `example-feature` is
`packages/plugin-example-feature/` (`@rocketflare/plugin-example-feature`, at the kit's version,
stamped by the kit's release) with its scaffold at its app paths: `apps/web/src/plugins/example-feature/`
and `apps/cli/src/plugins/example-feature/`, the same bytes as the package's `scaffold/`, and its
skill at `.claude/skills/example-feature/`. The kit's own `release.json` lists the package, so
`kit:verify` checks it, the test tiers
collect its tests only in the kit or when asked, and `kit:upgrade` moves it (`plugin upgrade
example-feature` says so and does nothing). It has no release manifest of its own. The rename keeps the package's bytes and
name and translates the scaffold; `pnpm examples remove` (or `plugin remove example-feature`) takes
the package, the scaffold and the barrel lines out together.

A plugin stays installed from a release while its release manifest or a surface recording it as
installed from a release remains. **Package known gaps:** a plugin copied as files is
refused by every command but `convert`, and is not upgraded to its package major in one step;
`--local`, `--rehearse`, `--continue` and `coreEdits` are refused for a package (`pnpm plugin
--help` still lists the first three); a host still carrying `coreEdits` lines an older plugin
release wrote keeps them (nothing reverts them any more: remove them by hand); a lockstep tag is
read only when it holds `rocketflare-plugin.json` (a package plugin is tagged `<id>-vX.Y.Z`); a
releases are not signed.

**Known gaps:** `leaveSupportAs`, `setGlobalAdminAs` and `endSupportMemberships` take `units`
as optional, and a caller that omits it runs no unit's `onMembershipEnded` for the `support` rows
it ends (the kit's routes and the IdP sync pass it); the optional form is deprecated
(`LeaveSupportDeps`, `SetGlobalAdminDeps`, `EndSupportMembershipsInput`), and a later minor makes
`units` required; `removeMember` and `setUserBlockedAs` take
`after`, `setTenantSuspendedAs` takes `cfg` and `OAuthCallbackDeps` takes `platform` as optional
the same way, so a caller that omits one runs no unit's `afterMembershipEnded` (and hands
`onTenantStatusChanged` no `after`; the kit's routes and the identity seam pass them); the tenant delete services take `units` as
optional the same way, so a caller that omits it asks no unit's `onTenantDeleting` (the kit's
routes pass it), and a timed-out `onTenantDeleting` is abandoned, not cancelled; no
sandbox, review or signing; no rename migrations (expand/contract only); no
cross-plugin FK tooling or `many()` onto core tables; `grants` is additive by convention only;
provisioning never deletes resources and never creates an Email Routing rule; `d1`/`vectorize`/`analytics_engine` bindings are refused;
compatibility is by name only (a changed signature is the plugin's typecheck to find, in `check` after the
install), the ledger ignores namespace imports, and `uses` is only as fresh as the last export
(`check` re-derives it and reports the difference); table collisions are caught by `check`, not
refused at `add`; `check` no longer looks, for a plugin package, for a tenant-isolation test, an
`onTenantDeleted` hook beside a Durable Object, its declared skills and hooks, its worker
exports, a migration tag for its tables or its declared host dependencies (the checks of the
shape before 1.0, not yet carried over); no database-free
test of data-touching handlers; one DO per row is unpurgeable (purge-intent ledger not built);
`plugin-ci.yml` input changes reach callers only via `main`, and nothing tests the kit releases
between the oldest and newest a range admits; the plugin matrix proves only each plugin's newest release (never an older one,
never an app's own code), reads only the public plugins repository (the commercial one runs its
own), is not yet called by a plugin release, and alerts nobody beyond a red run and its summary. `addedDependencies` starts after 0.17.1: a plugin installed by 0.17.1 or earlier has its
older packages kept, never removed, when a release drops them, and a package a plugin added that
the kit later starts declaring too is still the plugin's to remove. Public mounts (D34) have no `@testkit` builder
(test them through `request()`), and their rate limit is the kit's approximate KV window, keyed
on the client IP — a sender behind a shared egress shares one bucket; `verifyState` has no replay ledger — a token is reusable until it
expires, so a plugin whose callback must run once records that itself; an ingested document's
upsert reads the previous row before writing, so two racing re-ingests of a FILE may leave one
replaced original behind in R2; nothing validates what a plugin skill says — a stale command in a SKILL.md is caught only by reading it.
An outside mount's collision with the kit's routes is refused when the app is built, not by
`plugin check` (which sees only the plugins' declared claims); to read the kit's routes,
`createApp` builds the app once more over the kit's units alone (`kitApiPrefixes`), only when
some unit declares an outside mount.
The catalogue reads only the two published repositories (a third-party plugin is installed by URL
and listed nowhere; `PLUGIN_CATALOGUES` replaces the list but does not extend it), describes a
plugin from its README until manifests carry a `description`, lists only each repository's newest
tag (not what a given `"kit"` range can install), and judges commercial access by whether git can read
the repository, not by any licence record.
`startAgentRun`'s `idempotencyKey` is forever per (tenant, agent, key) — there is no expiry, so a
plugin that wants to re-run the same work later must vary the key. `RequestCtx.startAgentRun` has
no batch form (`POST /api/agents/runs/batch` has no unit-route twin), and `makeRequestCtx` checks
none of the person gates (the request does: test them with `request(...)`). `ctx.ai.structured`
checks no permission of its own: the route's `guard` (or the mount's) decides who may cause the
call, and a job or a system actor's event may call it in any organisation it names, as its other
writes may; it has no streamed or batch form, and no per-person cap. `streamChat` stores no turn (the plugin owns
its history and sends it back), has no feedback thumbs (its STATE_SNAPSHOT says `feedback: false`),
no summary of a trimmed history and no daily cost cap; a CUSTOM name a TOOL refuses still reaches
the model as that tool's error result before the run ends. Header items get no overflow menu: on a
narrow screen each plugin keeps its own control compact.

---

## 17. Connectors

An **organisation connection** to Microsoft 365 or Google Workspace (D34): an org admin grants an
operator-registered app access to the whole directory, calendars and — later — mail and files, and
Rocketflare syncs them into the tenant. It is **not login** (§2): a different app, a different
grant (admin consent / domain-wide delegation, app-only tokens), a different subject (the
organisation, not the signer). The design, operator and customer-admin setup, phases and the MCP
assessment are in `docs/CONNECTORS.md`.

It ships as plugins, not core: the `connectors` base plugin (installations, connections, sync
cursors, the settings tab, the sync job and cron) and one provider plugin each (`m365` first,
`google-workspace` next), registered through `extensions.connectorProviders`. The kit's part is
four generic seams on the plugin API (§16): public mounts at `/api/hooks/<id>`, `signState` /
`verifyState`, `ingestDocument` with an `externalId` upsert (§9), and `features(tenantId)` off the
request.

| # | Choice |
|---|---|
| 1 | Login and connection stay separate apps, even in production |
| 2 | One operator-registered app per deployment by default; a per-customer BYO app is the escape hatch |
| 3 | The data model covers all three usage models from day one: installation → connection with `ownerType` `tenant` or `user` |
| 4 | Org-wide app-only ships first; per-user delegated is phase 4 |
| 5 | Directory + calendar by delta polling first — no restricted scopes, so no Google CASA gate |
| 6 | Webhooks only ever trigger a delta fetch; polling stays the backstop |
| 7 | Every synced row carries its owner; tenant isolation alone is not enough inside one organisation |
| 8 | Vendor MCP servers are not a data plane (delegated only, no delta or webhooks) — at most a later chat-tool adapter |

**Known gaps:** no webhooks yet (phase 2); no mail or file ingestion (phase 3); no per-user
delegated connections or refresh-token rotation (phase 4); Google Workspace provider not built;
M365 uses a client secret, not a certificate assertion; no Exchange RBAC-for-Applications scoping
script; synced private rows are still readable by tenant admins (D29 owner-and-admins); the kit has
no MCP client; directory sync does not provision kit users or groups (it only matches by email).

TypeSafe (Jev) is NOT a connector in this sense: it answers questions rather than syncing an
organisation's data, so it is an AI provider in the `decisions` scope (§9, D37).

## 18. Security testing

**A security finding counts only when a test proves it, and stays outside the repository until its
fix has released.** `/rf-security` (`.claude/skills/rf-security/`) is a multi-agent audit built on
Cloudflare's vendored security-audit skill, run against `docs/THREAT-MODEL.md`. How to run it, what
it costs and how to read it: `docs/SECURITY-AUDIT.md`.

- **Modes**: `quick` (16 agent calls), `standard` (50; usually diff-scoped, `<ref>..<ref>`), `deep`
  (90). An agent call costs about $2.00–2.50, so roughly $35, $110–150 and $200+. A coding agent
  runs it only when asked, after agreeing the budget.
- **Independence**: hunters work alone on narrow units and never see a suspect list; one fresh
  verifier per candidate, on a different model from the hunters; a critic over the coverage
  ledger; Phase 5 reviewers; a fresh verifier again after a material review. Confirmed means a
  vitest proof that fails on untouched code.
- **The runner** (`tools/audit.mjs`) does every mechanical step: run directories, budgets, briefs,
  ledger updates through upstream's validators (a step that does not validate leaves
  `*.next.json` and blocks the next), citations, reports and measured cost. Its tests are synthetic
  fixtures in the kit repository.
- **Isolation**: proofs run only in the sandbox (`pnpm security:sandbox`: an image from `git
  archive`, its own Postgres on an internal network, a read-only root, no capabilities). While a
  run is active the guard hook in `.claude/settings.json` refuses deletes, moves, credential reads
  and writes outside the run directory for every agent, and a snapshot around each wave stops the
  run if anything else changed.
- **Privacy**: runs live in `~/.rocketflare/security-runs/<app>/run-N`. A public report carries
  counts only, never an individual issue: `audit.mjs public-report` renders it from a hand-curated
  file of counts by run, release and severity (fixed issues only), refuses any field that could
  describe an issue, and never reads a run's findings.
- **Cadence**: a diff-scoped `standard` run before a release touching auth, tenancy/RLS, the
  identity or plugin seams, or AI tool binding (the kit's `kit:release` warns, never fails,
  `AUDIT_CADENCE_GLOBS` in `scripts/release.mjs`); a quarterly `deep` run. A fixed finding's proof
  becomes a regression test in the package it tests, `packages/<id>/tests/api/security/`.

**Known gaps:** no scheduled or CI audit; proofs run locally only, under Node rather than workerd,
so runtime- and browser-specific behaviour needs a separate local check; it needs Docker and a
model budget; one run finds about half of what is there, so a clean area proves nothing; the guard
is a Claude Code hook, so it binds only agents run through Claude Code in this checkout; the
public report's counts are typed by hand, so nothing checks them against the runs.

## 19. MCP server

**An AI client connects to the app at `/mcp` and acts as one person in one organisation, with that
person's permissions and nothing more.** Clients are those that identify themselves with an OAuth
Client ID Metadata Document — Claude (claude.ai, Desktop, Code) and ChatGPT. The `rf-mcp` skill drives turning it on, adding a
tool and connecting a client; `.claude/rules/kit/tools.md` is the checklist for a safe tool, and
`packages/kit-mcp/README.md` maps the code and its invariants.

- **Deployment gate**: the environment-gated `mcp` flag (§15). Without `mcp` in `FEATURES_ENABLED`,
  `/mcp`, `/oauth/*`, the OAuth `.well-known` documents, `/api/mcp/*` and `/api/mcp-connections`
  answer 404. Each organisation's owners and admins then
  turn it on at Settings → MCP (`mcp_settings.enabled`, off by default).
- **Transport** (`routes/mcp.ts`, the official SDK's `createMcpHandler`): stateless Streamable
  HTTP, POST only (405 otherwise), both protocol eras (2026-07-28 and the 2025-11-25 `initialize`
  path), header/body agreement (-32020) from the SDK. Mounted before the mount table, outside the
  global CORS (its own: any origin, no credentials, `WWW-Authenticate` exposed) and outside
  `authMiddleware`. A browser `Origin` must be ours; none is fine. `capabilities.tools.listChanged`
  is false and a `subscriptions/listen` request is refused, so no request is held open. A JSON-RPC
  batch is refused (400, -32600) in both eras before the SDK sees it, so every call meets the
  limits one at a time. The global CORS skips these paths with or without one trailing slash.
- **Credential**: an OAuth access token (`mcpat_…`, one hour, SHA-256 at rest in `mcp_tokens`) of a
  live grant (`mcp_grants`: user, tenant, client, scopes, the exact URL it is for). Never a cookie,
  an API key or a CLI key. `/mcp/t/<slug>` is the same server pinned to one organisation, for a
  client that keys connectors by URL; a token is refused on any URL but its grant's.
- **The authorization server** (`packages/kit-mcp/src/authorization.ts`, `routes/oauth.ts`): the app is its
  own OAuth 2.1 server, in Postgres. Discovery: RFC 9728 protected-resource metadata for `/mcp` and
  every `/mcp/t/<slug>`, RFC 8414 metadata (also at `openid-configuration`) — S256 only, public
  clients only (`none`), `client_id_metadata_document_supported`, `iss` on every authorization
  response (RFC 9207), and no `registration_endpoint`. **Clients are their metadata document**
  (`packages/kit-mcp/src/cimd.ts`): `client_id` is an https URL on a public host and the default port; the
  fetch refuses redirects, takes ten seconds and 5 KB at most, needs a JSON type and a document
  naming its own URL; it is cached in `oauth_clients` for a day and a failed refetch fails. Every
  refusal of a fetched document reads the same on the page ("could not be used"), the specific
  cause only in the server log, so the page says nothing about what the URL reached. A document
  is cached only once it registers the request's `redirect_uri`, and the nightly `pruneMcp` drops a
  row unfetched for 30 days that no grant and no pending request names. A
  document must be usable as a public client: its `token_endpoint_auth_method` absent or `none`, or
  `none` among its `token_endpoint_auth_methods_supported` (ChatGPT prefers `private_key_jwt` and
  lists `none`, and falls back to it because our metadata offers nothing else); its `grant_types`
  and `response_types`, when present, must include `authorization_code` and `code`. The three v1
  clients' real documents are test fixtures (`packages/kit-mcp/tests/config/mcp-cimd.test.ts`). No DCR, no static
  clients. `GET /oauth/authorize` resolves the client and checks `redirect_uri` (exact;
  loopback any port) BEFORE anything is redirected — until then an error is a page on our origin;
  after it, the error goes back with `state` and `iss`. PKCE S256 is mandatory, `resource` must be
  one of our MCP URLs (`invalid_target`, also for a slug that does not decode), and the request waits ten minutes in `oauth_requests`.
  **Sign-in is the app's own `/login`** (a `returnUrl` to `/oauth/continue`), so every sign-in
  method, the single-sign-on policy, `SIGNUP_MODE` and blocking apply unchanged. **Consent** is the
  SPA page `/consent` (kit chrome, `frame-ancestors 'none'`): "<client> wants to use <APP_NAME> as
  you", the client's name and logo as CLAIMS beside the verified host of its `client_id` and the
  redirect host, a warning when it registers only loopback redirects, the organisations where
  `resolveMcpMember` admits the person (an `/mcp/t/<slug>` request offers only that one), the
  scopes and the tools. `POST /oauth/consent` (cookie + CSRF) re-checks it all, writes the grant
  (absolute end `MCP_GRANT_MAX_DAYS`, capped by `OIDC_SESSION_MAX_AGE_DAYS` under IdP-managed
  tenancy) and a code: SHA-256 at rest, sixty seconds, single-use — a second exchange revokes the
  grant. A live grant for the same client, organisation and URL that covers the asked scopes is
  remembered consent: no click. `POST /oauth/token` (form): `authorization_code` (PKCE verifier,
  client, redirect and resource must match) and `refresh_token`, which rotates every time; a spent
  refresh token presented again revokes the grant, **except** a retry within 30 seconds while its
  successor is unused, which gets the same pair back — sealed (AES-GCM) under a key derived from
  the spent token's own plaintext, so the database never holds an openable successor
  (`packages/kit-mcp/src/seal.ts`). `POST /oauth/revoke` (RFC 7009): a refresh token ends the connection,
  an access token itself; anything unknown is a silent 200. Rate limits: authorize, continue and
  consent take `authRateLimit`; token and revoke — called from the hosted clients' shared server
  IPs — take 600/min per IP plus 30/min per connection.
- **Lifecycle**: removing a member (by an admin or the IdP) revokes their grants there, and blocking
  someone (manually or by IdP deprovisioning) revokes all of theirs, in the same transaction
  (`revokeMcpGrantsOf`, the kit MCP unit's `onMembershipEnded` hook). Role, group and policy changes need nothing: every call re-reads them.
  Turning MCP off suspends connections (403) without revoking them.
- **Connections**: `/api/mcp/connections` lists the organisation's (`manage McpSettings`) with
  revoke and `POST /revoke-all`; `/api/mcp-connections` lists a person's own across organisations
  with revoke — account-wide, so a session only: an API key gets 403 `insufficient_scope`. Activity: `mcp.client_connected`, `mcp.client_revoked` (who, and why).
- **Who is calling** (`packages/kit-mcp/src/internal/caller.ts`), re-read on every call, nothing cached on the grant:
  401 `invalid_token` with the RFC 9728 challenge when the TOKEN is the problem (unknown, expired,
  revoked, idle past `MCP_GRANT_IDLE_DAYS`, past `MCP_GRANT_MAX_DAYS`, another URL); 403 with a
  code when the PERSON is (`blocked`, `tenant_suspended`, `mcp_disabled`, `mcp_not_allowed` — not a
  member, a support role, outside "who can connect"). The `AuthContext` is built by the same
  `tenantAuthContext` as an API key's, with `isGlobalAdmin` forced false: a client acts as the
  membership, never with platform reach.
- **Tools**: `toolsFor('mcp', ctx)` from the caller's own access scope, CASL, features and
  `domains` (a unit restricted to groups they are not in, or turned off, offers no tool — §1,
  "Domain access and the kill switch"; `requesterUrls` empty — the client's model typed every
  argument), then the organisation's
  exposure: `read_only` (default — tools with no `sideEffects` and the read scope), `all`, or
  `selected`. The list is built only for `tools/list` and `tools/call`: `initialize`, its
  notifications, `ping` and `server/discover` resolve the caller and build none (the tools
  capability is declared, never derived from the list); the unit autonomy limits are read with the
  member for those two. A write tool is listed to a read-only token and answers 403 `insufficient_scope`
  naming `mcp:read mcp:write` (the step-up). An unexposed tool is "not found". Every result opens
  with a line saying it is data, not instructions, and is capped at 60 000 characters (a tool with
  an `outputSchema` whose answer is over the cap sends no `structuredContent` — it would carry the
  whole answer — and answers an error result with the capped text); `get_document` windows are
  20 000.
- **Limits and audit**: `MCP_CALLS_PER_GRANT_PER_MINUTE` (60), `MCP_CALLS_PER_USER_PER_MINUTE`
  (120 — one person across all their connections in the organisation, so no member can spend the
  organisation's minute alone) and `MCP_CALLS_PER_TENANT_PER_MINUTE` (600), checked in that order
  on the KV window, answered as tool errors (`rate_limited`), never 429. A limiter that cannot be
  read fails the call closed, as every limiter in the app does, but as a logged tool error
  (`tool_failed`) rather than a thrown request. Model spend is not MCP's: a tool that calls a
  model records it in `ai_usage` under that tool's own feature, as it does from chat, with nothing
  marking it as an MCP call, under the same tenant caps. `mcp_tool_calls`
  records each call — who, which connection, which tool, outcome, duration — never its arguments or
  result; kept `MCP_CALL_RETENTION_DAYS` (90) by the nightly `pruneMcp`, which also drops expired
  tokens. Each call is a `mcp <tool>` span with an `execute_tool` child.
- **Visibility is the HTTP routes'**: `packages/kit-mcp/tests/api/security/mcp-visibility.test.ts` proves a
  group-only document, its facts and its entities do not exist for an outsider through every core
  tool the server lists (a new core tool without a case fails it), and that each answer equals
  chat's for the same person.
- **Branding**: what a client sees is `APP_NAME` and the organisation's name — `serverInfo`, the
  instructions, the notice, every error. `mcp-server.test.ts` sets `APP_NAME="Acme Tools"` and bans
  `/rocketflare/i` from every response.

- **Settings → MCP** (`ui/pages/settings/Mcp.tsx`, the tab guarded by the `mcp` flag AND
  `manage McpSettings`): the switch; the server URL to paste — the organisation's
  `/mcp/t/<slug>` under multi-tenancy, `/mcp` under single — with setup snippets for Claude
  (claude.ai/Desktop connector, `claude mcp add --transport http <name> <url>`, the name slugified
  from `APP_NAME`) and ChatGPT; who can connect (everyone, admins, chosen groups); exposure (All
  read-only, Enable all after a confirmation, Selected with ticks); and the tools grouped Knowledge
  first then per plugin, each with its read-only/writes badge, annotations and 30-day call count,
  approval-gated and terminal tools greyed with the reason. The switch and the modes save at once;
  the group and tool ticks save as one list. Below them, **Connected clients**: every live
  connection in the organisation — the person, the client by the name its document claims and the
  host its `client_id` was verified on, read or read-and-write, connected, last used, 30-day calls
  — with Revoke and Revoke all, each after a confirmation.
- **Profile → Connected apps** (`ui/pages/Profile.tsx`, shown where the deployment ships `mcp` and
  the reader has at least one): the reader's own connections in every organisation, with Revoke.
  Both tables are `components/mcp/McpConnectionsTable.tsx`.
- A consent makes the grant, but it is a **connection** only once its code is redeemed
  (`mcp_grants.activated_at`, set by the first token exchange, which also records
  `mcp.client_connected`): an unredeemed grant is never listed or counted, and the nightly
  retention deletes it an hour after it was made.

**Known gaps:** only clients with a Client ID Metadata Document can connect (Claude, ChatGPT;
Cursor has DCR only, VS Code is untested) — no DCR, no static clients; a Worker cannot resolve DNS,
so a public name pointing at a private address is caught by the platform's egress, not by the
fetch guard; a call's own model spend is not attributed to it (`mcp_tool_calls.cost_microcents`
is always null, and its `ai_usage` rows carry no MCP tag; embeddings for search are unmetered as
everywhere else); a renamed organisation slug breaks grants
made on its `/mcp/t/<slug>` (the client reconnects); calls the SDK refuses before the handler (bad
arguments, an unknown tool) are not in the call log; ChatGPT cannot connect to the local dev Worker
(chatgpt.com answers workerd's metadata fetch with 403; deployed Workers are not refused); no
resources, prompts, approval tools or agents.

---

## 20. App domains

**A domain holds this app's own concepts and logic; a plugin is a reusable capability that works
across domains and across apps.** A second process is another domain, not a new copy. An
app-owned plugin stays a plugin unless its owner follows the adoption recipe below ("Adopting an app-owned plugin as a domain"). Both are UNITS ("unit" means a plugin or a domain): an id, a
tree, the same slots (`ServerPlugin` minus the plugin-only ones), the same namespaces, read by every
registry through one list (`units/server.ts`, `units/ui.ts`, `@rocketflare/shared/units` — plugins
first, then domains). The server list reaches job, cron and email dispatch as `kit.units`
(`src/kit.ts`), and every request as `unitsOf(c)` (`packages/kit-core/src/http/middleware/units.ts`, mounted beside the
platform). The closed sets the units open (job variants, agent keys, the feature registry, the
realtime events) travel the same way as one object, `kit.contracts` (`@rocketflare/shared/contracts`,
built once from the shared unit list): a request reads `contractsOf(c)`
(`packages/kit-core/src/http/middleware/contracts.ts`, a bare router without it throws), a job, cron, email, agent or
tool context `ctx.contracts`, a CLI command its `CommandContext.contracts` (handed in by the
CLI's entry, `apps/cli/src/cli.ts`), the UI its assembly (`ui/kit.ts` hands `contracts` to
`createKitUi`; a kit hook or component reads the agent, flag and realtime slices with
`useContracts()`), and `kit.platform`'s jobs producer validates every send against
`contracts.jobs` — so no kit code imports a composer for a value. A kit function reading both
the units and the contracts takes them as ONE `host` (`HostSlice<K>`, `packages/kit-core/src/platform/host.ts`: the
units and the contract parts it names, never anything per invocation), so the two cannot come
from different compositions: a route passes `hostOf(c)` (`packages/kit-core/src/http/middleware/host.ts`), and every
context that carries both (`kit`, a job's or a plugin's `ctx`) is one as it stands. The server list holds the kit's own units first (`kind: 'kit'` — `kit:core`, `kit:ai`, `kit:chat`,
`kit:knowledge`, `kit:agents`, `kit:mcp`, each carrying its package's job handlers, cron tasks, Home parts and upload targets,
`packages/kit-core/src/units/units.ts`), then the plugins and domains, so a unit's tasks on a cron the kit runs are
appended after the kit's. Every other reader takes the list as a required argument — a route
passes `unitsOf(c)`, a job, cron or email handler `ctx.units`, an agent run the list its
Workflow step was handed — and nothing reads it at import: `createApp(units)` builds the app, and
`api/index.ts`'s `app` builds it from `kit.units` on its first request. The request's list is what `buildAbility` runs the units' `grants` over,
what the deployment's features (`deploymentFeatures`), who may open which unit
(`unitAccessDefaults`), the grantable units, Home and the upload targets are derived from. A kit
unit is never governed: every list an admin sees, and everything a grant, an access mode or the
kill switch may name, filters it out (`isGovernedUnit`), and its grants always run on the tenant
role — and so is any slot a kit unit declares that a governed unit also could (prompts, a budget,
tools, entity types, a knowledge domain): it is never an owner, a target or a grantable unit. A unit also carries the hooks the org services call (`CoreUnit.hooks`): the best-effort
tenant hooks, and two that are part of an operation, which a plugin or domain may declare too
(`ServerPlugin.hooks`; list order runs the kit's first) — `onTenantSuspended` (the kit's agents end the runs nothing is executing,
after the status write and before the activity row and every `onTenantStatusChanged`; a failure
to read them fails the suspension, one run's failure is logged) and `onMembershipEnded` (the kit's
MCP server revokes the person's connections inside the transaction that removed the membership or
set the block; a throw rolls it back). The org services take the list as a required argument and
run its hooks in list order (`packages/kit-core/src/units/unit-hooks.ts`), so kit-core never imports the agents or
MCP code it triggers. Dispatch
derives its tables from the list on every batch, tick or message, never at import, and an entry
still `undefined` when the list is read (an import cycle: a module imported a plugin or domain
entry before its barrel) fails there with the list and position named (`UnitListError`). A
domain is simpler than a plugin: no
manifest, no barrel line, no `pnpm plugin`; it is written in place and listed by hand.

- **Layout**: `apps/web/src/<id>/` — `index.ts` (`defineDomain` from `@rocketflare/kit-sdk/domain`), `server/`,
  `ui/` (`defineDomainUi`; Tailwind scans it and Vite hot-reloads it by a glob over
  `src/*/ui/`, so neither `index.css` nor `vite.config.ts` is edited per domain), `db/schema.ts`,
  at most one `public.ts`, and at most one `ui/public.ts(x)` (its UI door); contracts in
  `packages/shared/src/<id>/index.ts` (a `SharedDomain`, the `SharedPlugin` shape); CLI commands in
  `apps/cli/src/<id>/`; tests in `apps/web/tests/<id>/{api,ui,config}`, which join the existing
  vitest projects. Five app-owned lists wire them, one line per domain: `apps/web/src/app.ts`
  (server), `app-ui.ts`, `app-schema.ts` (tables, re-exported by `db/schema/index.ts`),
  `packages/shared/src/app.ts`, `apps/cli/src/app.ts` — split because the UI bundle, the shared
  package and the schema may not import the server half.
- **`defineDomain({ id, shared, dependsOn?, tablePrefix?, tables?, …slots })`**: `dependsOn` lists
  the other domains AND the installed plugins this one reads from or writes through — a declared
  data flow (a plugin declares none, and never depends on a domain); `tablePrefix`
  (default: the id's first segment + `_`) or an exact `tables` list is its table namespace. All
  three are read from SOURCE by the boundary check, so they are literals. A domain may not declare
  `loginMethods`, `ssoPolicy`, `publicSites`, `apiPrefixes` or `agentTools` — identity and public hosts are plugin capabilities, and a new `/api` prefix needs a
  manifest to provision. A domain's cron must be an expression both tomls already trigger. It
  may fire more often than hourly when its work needs it (a mailbox pickup), with a warning: every
  sub-hourly trigger that touches Postgres keeps a deployed Neon compute awake, and that costs money.
- **Ids**: `^[a-z][a-z0-9-]*$`; `core`, `kit` and `app` are reserved for every unit, and a domain
  may not take the name of a kit module in a unit root (`api`, `ui`, `units`, …). A plugin and a
  domain never share an id.
- **Couplings, one rule each**: something HAPPENED → an event (`<id>.x`, handled by the other
  domain, no import); a synchronous read or command → the other domain's `public.ts`, which takes
  the CALLER's context so the owner's rules apply, and only along a `dependsOn` edge; an agent
  needing both → one run, `ctx.tools` already holds every unit's tools for the requester. Calls
  through `public.ts` are not gated by the callee's grants (the caller's door decided); inside
  one, the callee's subjects answer on the callee's grant (§1, "Domain grants"). A domain that
  reads from a PLUGIN (its published entries, or its tables) names it in `dependsOn` too, so the
  flow shows in Settings → Domains and turning the plugin off warns that the domain stops with it.
- **One domain per feature, everything named from its id**: each feature of the app is its own
  domain, and everything it registers starts with that id — job types and events `<id>.x`, mounts
  under `/api/<id>`, query-key roots `<id>:…`, tables from its prefix (the config test checks the
  names; the boundary check the tables). A route whose path another party fixes is the one
  exception, and a declared one: `defineDomain({ outsideMounts: [{ path, router, access, reason }]
  })` mounts it at that exact path below `/api`, public or behind auth and the domain's door, and
  the units check lists it as a warning (§16, "Outside mounts"). A domain imports only its own folders, the declared kit
  entries, `packages/shared/src`, and, along a `dependsOn` edge, another domain's `public.ts` (or,
  from its own `ui/` folder, the other's `ui/public.ts`) or a plugin's published entries.
- **Code two domains share** has one home per kind. Server code (a query, a rule, a calculation
  over rows) belongs to the domain that owns the concept: the other calls it through that
  domain's `public.ts` and lists it in `dependsOn`; when neither owns it, a third domain holds it
  and both depend on that one. Pure code (constants, zod schemas, a formula over plain values) can
  also sit in the owner's shared contracts (`packages/shared/src/<owner>/`, reached as
  `@rocketflare/shared/<owner>/index`), or in a folder of the app's own in `packages/shared/src/`
  that no unit owns: the boundary check lets any unit import `packages/shared/src`, which imports
  only `zod` and its siblings. A folder of the app's own under `apps/web/src/` is refused (a
  domain's import of one fails as `kit-import`), so server code has no shared folder. UI code
  (a component, a hook) belongs to the domain that owns it too, and that domain lends it through
  its **UI door**, `apps/web/src/<owner>/ui/public.ts(x)` (a plugin's is `@/plugins/<id>/ui`):
  another domain's page or component imports `@/<owner>/ui/public` along a `dependsOn` edge, as
  it would the server door. Its server half never does (`ui-door-from-server`), and an import
  deeper into the owner's `ui/` is `internal-import`.
- **Kit rows a domain points at**: a domain table's foreign key to a kit row names the kit's table
  through `@rocketflare/kit-sdk/schema-symbols` at module scope: `tenants`, `users`, `groups`,
  `files` (a document it stored), `agentRuns` (the run that read it; nullable, `onDelete: 'set
  null'`, so a pruned run leaves the row) and `documents` (the knowledge-base document a row was
  ingested as; nullable and `set null` likewise, and only where the knowledge unit is composed).
  A document the domain stores itself (a mailbox
  attachment, a confirmed upload) gets the kit's `files` row from `storeUploadedFile` /
  `recordStoredFile` (`@rocketflare/kit-sdk/uploads`), so `/api/files/:id`, deletion and the
  tenant purge treat it as any upload.
- **Domain grants** (§1): a group granted `admin` of a unit runs that unit's own `grants` as an
  admin; `ctx.isAdmin` stays the tenant role, `ctx.unitRole` / `ctx.isUnitAdmin` carry the
  unit's. A run is stamped with its agent's unit (`agent_runs.domain`) and an admin of that unit
  sees it (§1, "The unit a run or a thread belongs to").
- **Access and the kill switch** (§1, "Domain access and the kill switch"): an admin restricts a
  unit to the groups granted in it, or turns it off for the organisation, in Settings → Domains;
  `defineDomain({ access: 'groups' })` sets the default for an organisation that has not chosen.
  **That default is live, not copied**: nothing is stored until an admin chooses, so changing it in
  code changes it, at the next deploy, for every organisation that never chose — opening a
  `groups` unit to everyone, or closing a `tenant` one. Pin an organisation first by saving its
  mode in Settings → Domains. Every door reads `auth.domains`. Every function a domain's
  `public.ts` exports is `definePublic('<id>', fn)`, so it refuses while the domain is off (the
  boundary check fails one that is not); a domain's cron task is `perTenantTask(name, fn)`, never
  called where the domain is off, or a plain task marked `allTenants: true` that skips
  `ctx.tenantsOff` itself (a task that is neither does not compile; §1 says what an all-tenants
  task must skip); a public mount's handler
  calls `ctx.requireOn(tenantId)` once it has proved the organisation, and the optional
  `hooks.onUnitToggled` drops what the unit serves outside the doors when its switch moves (what
  stays ungated, having no organisation yet, is listed in §1). With a plugin off, a
  domain's calls into the plugin's published functions refuse the same way: the boundary check
  fails a plugin's server-entry function that is not `definePublic`, as it does a domain's. A
  direct read of the plugin's tables still runs.
- **A domain's rollout flag is another switch** (§15): a domain that ships behind a flag of its
  own gates its mount with `requireFeature`, and each of its agents with `meta.feature`, so the
  agent is unlisted and every start, a person's or a background one, is 404 `feature_disabled`
  where the flag is off. A flag
  is never a reason to split a domain, and the kill switch above applies to the same agent anyway.
- **A unit's own runs**: a domain's route answers and cancels the runs of its own agents with
  `ctx.answerAgentRun` / `ctx.cancelAgentRun` under its own route guard (§16), not through the
  kit's run routes, which ask who started the run. An agent that only the domain's pages should
  start declares `meta.startedBy: 'unit'` (§9): the generic agent doors then refuse it to members
  (403 `agent_unit_only`; a run admin of the domain still starts it there), and the domain's
  `ctx.startAgentRun` remains its door.
- **The boundary check** (`packages/kit-tools/src/plugins/internal/units.mjs`, run by `packages/kit-testkit/checks/config/units.test.ts` and
  `pnpm plugin check`; `plugin add` runs its id/table half before copying anything) fails: a domain
  importing the kit outside the declared entries, another domain's internals (its `ui/public.ts` is
  its UI door, for the importer's own `ui/` files and tests only), or a domain not in
  its `dependsOn` (a PLUGIN it imports but does not list is a warning, not a failure: copies made
  before `dependsOn` could name a plugin already import plugins from their domains, and an upgrade
  must not turn their gate red — it will fail in a later release); a function a domain's `public.ts`
  or a plugin's server entry exports that is not `definePublic(...)` — types, constants, classes
  and re-exports of the shared contracts are exempt, a re-exported name is followed to its
  declaration, `export *` of a local module fails because it cannot be read, and on a plugin's
  entry objects are not read (its `ServerPlugin` object is one); a `dependsOn` cycle, self-edge or
  id that is neither a domain nor an installed plugin; a plugin importing a
  domain; kit core importing a domain except through the lists; a domain table outside its
  namespace; one table name defined by two units; any unit's table inside a domain's namespace —
  except between two of the kit's examples, which share `example_` on purpose (an example is
  copied or deleted, never extended in place). It WARNS (never fails) on direct use of another
  unit's table objects, pointing at the owner's public functions. The config test also checks, on
  the evaluated lists, that every job type, event, agent and prompt key, mount and query-key root
  carries the unit's id and that no two units claim one.
- **Examples**: `example-hr` (leave requests, an approval event, a policy knowledge collection, the
  `example_hr_availability` tool) and `example-sales` (a pipeline of leads through stages
  `new → contacted → qualified → proposal → won`, plus `lost`: a board at `/example-sales` with a
  column per stage, moved by native drag or a "Move to" menu through one optimistic `PATCH`, a
  table view, a funnel strip from one grouped read; a lead page at `/example-sales/:id` that
  edits in place against the shared schema, deletes behind a confirmation (the lead's owner or an
  admin), shows the lead's history (`recordActivityAs`, read back by the domain itself, since the
  kit's activity feed is admins' only) and HR's word on the owner through `example-hr/public.ts`,
  and starts the qualify agent through `ctx.startAgentRun`, watched live with
  `@rocketflare/kit-sdk/ui-runs`; assignment refused through `example-hr/public.ts` while the
  owner is on leave, the approval event releasing leads, a model-free qualify agent using both
  domains' tools, run about its lead as a subject, moving it to `qualified` or `lost`, and a
  follow-up agent triggered by the qualify run's `kit.agent-run.settled` — §9). In the nav,
  `example-hr` heads its group with a `section` ("HR") and a live count; `example-sales` shows a
  "Sales" group with a `New lead` action above its `Leads` item. A domain hears the
  settles of its own runs and of the units it `dependsOn`, the same edge as `public.ts`. Flags default off; `pnpm seed` turns them on
  and `--demo` adds rows. `kind: "example"` surfaces in `packages/kit-tools/kit.json`: they reach FRESH copies
  only.
- **Upgrades** (§13.7): `kit:upgrade` never writes the five lists (a kit change to one is a
  diff in the report), and adds none of an example's files: neither an example the app removed nor
  one new in the release. An example reaches a fresh app only.

**Adopting an app-owned plugin as a domain.** A copy made before domains existed may hold its own
processes as plugins of its own. They keep working as plugins, and each one is already a unit. Move one
only when it holds this app's own concepts, no other app installs it, and no other repository
imports its entries. It is a recipe, not a command, and it keeps the id and every table name, so
there is no migration and no data change. It was rehearsed on the kit's own `example-feature`, whose
example SSO slots are the "before you start" case below. The steps name a plugin's three trees as
it held them before 1.0; for a plugin package, the engine is `packages/plugin-<id>/src/` (its
server, `contracts/` and `schema/`) and the scaffold sits at the app paths: copy each into the
same domain place, and its imports of the package's own subpaths become relative.

**Before you start.** A domain cannot fill `loginMethods`, `ssoPolicy`, `publicSites` or
`apiPrefixes` (nor the deprecated `agentTools`). A plugin that does
keeps those in a plugin: split them into a small plugin of their own, or leave the whole thing a
plugin. A plugin never imports a domain, so another plugin that imports this one's entries, or
names it in `requires.plugins`, moves with it or first. Start from a clean branch.

1. **Copy the trees to their domain places**, same id. Copy rather than move, because step 2
   deletes the originals:
   - `apps/web/src/plugins/<id>/` → `apps/web/src/<id>/`, leaving out `plugin.json`, with its
     `tests/` → `apps/web/tests/<id>/` (the `api/`, `ui/`, `config/` folders keep their names and
     join the same vitest projects);
   - `packages/shared/src/plugins/<id>/` → `packages/shared/src/<id>/`;
   - `apps/cli/src/plugins/<id>/` → `apps/cli/src/<id>/`.
2. **Unwire the plugin**: `pnpm plugin remove <id>`, read the plan, then
   `pnpm plugin remove <id> --apply --allow-dirty` (the copies make the tree dirty). It deletes the
   old trees and the plugin's skill, takes its lines out of the six barrels (an emptied `schema.ts`
   keeps its `export {}` marker) and drops its surface from `.rocketflare.json`. **Skip the human
   step it prints**: there is no drop migration, because the tables are about to come back under
   the same names. Keep the skill with `git restore --source=HEAD .claude/skills/<id>` if you want
   it. Never edit the barrels by hand; the core guard refuses an edit to them.
3. **Rewrite the imports** for the new depth:
   - `@rocketflare/shared/plugins/<id>/…` → `@rocketflare/shared/<id>/…`, everywhere;
   - in the shared tree, one `../` fewer to a kit module (`../../pagination` → `../pagination`)
     and `../types` → `../plugins/types`;
   - a table file imports the kit's tables and helpers from `@rocketflare/kit-sdk/schema-symbols`;
   - in the shared tree, a sibling plugin's contracts move one level down: `../<other>/index` →
     `../plugins/<other>/index`;
   - the CLI tree imports `@rocketflare/kit-cli/plugins/api`, as before;
   - in the moved tests, `../../<file>` → `../../../src/<id>/<file>`;
   - in any other unit, `@/plugins/<id>` → `@/<id>/public`: move what those callers used out of
     the old published entry into one `apps/web/src/<id>/public.ts` (types, zod contracts and
     functions that take the caller's context, never module state).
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
The way back, a domain into a plugin, is the same steps reversed plus a `plugin.json` (§16,
"authoring" in `/rf-plugin`); there is no command for either direction yet.

- **Inventory** (§9, "The unit inventory"): each unit's view in Settings → Domains lists its agents
  and tools with their computed autonomy tier, egress and approval, and the functions its door
  publishes with the units that call each; "Agents and tools" lists every unit's, core first,
  with the trifecta for chat's and the agents' whole sets. An admin lowers the autonomy of one
  agent, or of every agent of the unit, there (§9, "An organisation may tighten a tier").
- **Budgets** (§9, "Budgets per agent and per domain"): `defineDomain({ budget })` declares the
  domain's daily spend and active-run ceilings; its runs and its `streamChat` count against them,
  and a tenant admin may lower them in Settings → Domains.
- **Deciding it**: `/rf-design` (`shape.md` §1) asks "is this a new domain in the app you already
  have?" before anything about organisations, and writes the answer, its reason, its `dependsOn`
  and the alternatives rejected to `docs/design/boundaries.md`; a new copy needs one of the reasons
  `shape.md` §1 lists, or is recorded as "no listed reason". `/rf-how-do-i` step 0 gives the
  same answer, and `pnpm eval how-do-i` (`apps/evals/suites/skills/how-do-i.eval.ts`) measures that
  it does.

**Known gaps:** a unit's knowledge collection follows its access mode and grants as a whole, not
a per-document grant (`visibility` still narrows inside it); the kill
switch reaches a public function only through `definePublic` — direct use of another unit's
tables bypasses it; `public.ts` exports are not
read for shape (a module-state export is caught only in review), and `definePublic` is checked by
its call, not by the id it is handed (the config test compares that at runtime); the table-use warning sees table
OBJECTS imported across units, not raw SQL naming another unit's table; a domain's own migration
is generated with the kit's (`pnpm db:generate`), so removing a domain leaves a drop migration to
write by hand. Three shell readers still take `serverUnits` from the barrel rather than a list
they are handed: the agent registry (`AGENTS`, read once and memoised — the agent-key enum is
frozen at import, so a fixture spliced in later is not seen there), and the plugin-only login
methods and SSO policy (`/auth/methods`, `units/sso.ts` — slots a kit unit cannot declare). A test has the app loaded for it: before each file's imports
in the shared-registry projects (`tests/shared-setup.ts`), after them in an isolated project when
the file imported the plugin API (`tests/test-app.ts`).

## 21. The kit's API: what is public, who acts, what conformance proves

**An app relies on the kit's public exports, every piece of work names who it acts for, and a
conformance suite per contract proves the kit's parts keep their rules.** The guide is
`docs/KIT-API.md`; this section is the summary.

- **Three tiers.** Every module the kit exports from is `public` (an app, its domains and its
  plugins may import it), `kit-internal` (only another part of the kit may) or `private`. A domain
  or a plugin is held to the declared plugin entries (`docs/plugin-api.md`): the boundary check
  (§20) and `pnpm plugin check` (§16) fail anything else, naming the entry to import instead. An
  import of a kit-internal module (a path with `internal/`) from any of the app's own code, a
  domain or a plugin is a warning from both: it carries no promise. A private module is not
  exported at all.
- **What is public.** The measured used set (what the scaffold, the example domains, the
  reference plugin and the published plugins import) plus a short deliberate list, each with a
  reason (the route contracts, the app's telemetry seam, a domain's SQL supplements, the kit-ui
  modules the SDK's UI entries re-export); everything
  else is kit-internal. Promoting a module later is free; taking one back is a removal.
- **The promise, from 1.0.0.** A public name stays for the major. The kit keeps a ledger of its
  public exports (name, kind, signature hash) in its own repository, and every release is checked
  against the last one: a changed shape is declared `compatible` or `breaking` in the release
  notes, and a removal or a breaking change ships only for a name deprecated in an earlier release,
  at least one minor after it (a major lifts the wait, not the declaration). A deprecated name
  carries `@deprecated Use X.` (or `No replacement:` and why). Each release's notes end with a
  table of the public exports it changed. Before 1.0.0 the kit narrowed its public names (the
  counts before and after in the guide); the ledger, `packages/kit-tools/ledger/<package>.json`, counts them now
  (a row with `tier: public` is one).
- **The actor** (§5): one `Actor`, a `person`, a unit's `system` actor or the `public`. The kit
  builds every one; code reads it as `auth.actor` or `ctx.actor` and passes it to the `…As` forms
  (`recordActivityAs`). A queued job carries its enqueuer's stamp and is refused if they have lost
  access; one with no stamp runs as its unit's system actor. `actor` is required on every
  published context type.
- **One host** (§20): a kit function reading the units and the contracts takes one
  `HostSlice<K>`; a route passes `hostOf(c)`.
- **Conformance.** 39 contracts, each with a suite in `@testkit/conformance/*` declared by
  `conformance('<contract>', …)`: the database driver, ten platform capabilities, the role matrix,
  the unit hooks, and 26 route areas. The app's gate runs them as kit checks
  (`packages/kit-testkit/checks/driver/`, and `checks/api/{route,roles}-conformance.test.ts`); the
  unit hooks suite is the test kit's own test (its subject is the kit's dispatchers);
  the platform suites run in the kit's own tests and in an app only when it builds its own
  platform (13.6).
  A route the CLI or the UI calls is a `defineRoute` contract (§12); the clients are built from it
  (`callRoute`, `routeUrl`), and a route an app edits must still answer it.
- **Waiving one route case.** An app that changed a scaffold route's behaviour on purpose waives
  that one case, never the suite: `RouteHost.waive` maps `'<contract> <case id>'` (the public case
  names, listed in `packages/kit-testkit/ROUTE-CASES.md`) to a reason. The case is skipped with
  `waived: <reason>` in the output and every other case runs. A key that names no case, a reason
  under five words, and a waiver no case matched (renamed, removed, its unit not composed) fail
  the file. What a case guards decides the rest: a `behaviour` case takes a reason; a `permission`
  case only `{ reason, replacedBy }`, naming the app's own test that proves the new rule and names
  the case; an `authentication` or `tenant-isolation` case (every generated sign-in case among
  them) is refused, the message saying to keep the behaviour. A renamed case keeps its old key for
  a release (`ROUTE_CASE_ALIASES`). Only the route suites take waivers: the platform, driver,
  roles and unit-hooks suites prove what the kit's own code relies on.

**Known gaps:** an app cannot read a module's tier (the lists and the ledger are the kit
repository's, though a path with `internal/` names a kit-internal one); only domains and plugins
are held to the declared entries, the rest of an app's code is warned only for a kit-internal
import; the upgrader does not
scan an app for the changed or deprecated exports it calls; a compatible change is declared, not
proved; a changed plugin hash only warns; the platform suites run on binding fakes, not real
Cloudflare services; the route suites use the kit's default member cells and have no contract for
`/ws` or the OAuth endpoints. The full list is in the guide.
