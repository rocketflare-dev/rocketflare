# Permissions (CASL)

`buildAbility({ role, isGlobalAdmin, features, domainRoles?, actor? }, units)` → typed `AppAbility` (`MongoAbility<[Actions, Subjects | ShapedSubject]>`,
vocabulary in `@rocketflare/shared/kit/permissions`, composed for the app by `packages/shared/src/permissions.ts`). `units` is REQUIRED: the app's unit list (on a
request `unitsOf(c)`, the host's `kit.units`), whose `grants` run after the core matrix in list
order; nothing here imports a unit list. Built once per request by the auth middleware into
`c.get('auth').ability`; shipped to the UI as `packRules(ability)` on `/auth/session.permissions`.
`deploymentFeatures(cfg, units)` takes the list the same way; `resolveFeatures(cfg, host, rows,
subject)` takes the list and the app's contracts (the flag registry) as one `host`
(`HostSlice<'features'>`: `hostOf(c)`, a context, `kit`) rather than importing the composer.

## The matrix is data (`roles.ts`; how an app changes a role: `docs/ROLES.md`)

`kitRoles` is the default matrix: per role, per core subject, a cell (the actions held there).
The app passes the matrix it wants as `kit.roles` in `src/kit.ts` — `kitRoles`, or
`withCells(kitRoles, 'member', { Invitation: [] })` with cells replaced — and the composition builds it
into kit-core's unit (`createKitCoreUnit(roles)`, `api/kit-unit.ts`). `buildAbility` reads it from
the unit list every caller already passes (`roleMatrixOf(units)`: kit-core's unit alone may carry
one, and only one `checkMatrix` passed), so no surface can compile another. The compile emits one
`can` per non-empty cell in `CORE_SUBJECTS` order and never a `cannot`: a role is NARROWED by
replacing its cell, because CASL lets a later rule undo an earlier one and `manage` survives a
`cannot`. `checkMatrix` (once, when kit-core's unit is built — a refusal fails the isolate at
start, `RoleMatrixInvariantError` listing every violation) refuses: a built-in role missing or a
role the app did not declare; `owner` without `manage` on `Tenant`, `TenantMember`, `Invitation`; any role on
`User`, `AccessRequest`, `FeatureFlag` or `all` (support's kit cell `access all` aside); `support`
changed beyond removing a cell; a cell on a non-core subject; an unknown action. The global admin
is `manage all` in `buildAbility`'s code, never compiled from the matrix. A stored role the
matrix lacks compiles to an EMPTY ability (no cell, no unit grant, no feature), remembered for
`unknownRoleOf(ability)`; the auth middleware logs it once per isolate and records a
`member.role_unknown` activity row, and an owner repairs the row in People (the roster reads a
held role leniently). `kitRoles` is frozen. A copy that edited the old
`rolePermissions` / `ADMIN_MANAGED` / `MEMBER_READABLE` in `abilities.ts` writes the same change as
cells in `kit.roles` instead.

**A role also has properties** (`RoleProperties`, beside its cells): `seesAllRows` (no visibility
predicate narrows it: owner, admin, support), `platform` (the platform's visiting role, never one
of the organisation's: support) and `countsAsMember` (one of the team: owner, admin, member).
`withProperties(matrix, role, { seesAllRows: false })` changes one; `checkMatrix` refuses a
non-boolean and any change to a built-in role's `platform` or `countsAsMember`, and `seesAllRows`
is the app's (support's may only go off: narrowed, never widened). Every ability remembers the
matrix it was compiled from (`abilityRoles`). The rules that once compared role NAMES read them:
`seesAllRows(auth, unit?)` and `holdsIn(auth, unit, action, subject)` (`api/middleware/permissions.ts`,
the core matrix on the role held there — a unit grant's own rules are not read), `roleHolds`,
`rolesThatCan(matrix, action, subject)` (platform roles left out unless asked) and
`organisationAdmins(matrix)` for the role lists SQL filters by. What stays a name is listed, each
with its reason, in `tests/kit-only/role-name-comparisons.test.ts`: the owner backstops, the
platform's support row, display and ordering. `isAdminLevel` is deprecated (= `seesAllRows`).

## An app's own roles (`withAppRoles`)

An app ADDS a tenant role in one place, `APP_ROLES = defineRoles({ reviewer: { label, rank, like,
… } })` in `packages/shared/src/units.ts` (`@rocketflare/shared/kit/roles`: `tone`, `invite`, `idp`,
`countsAsMember`, `seesAllRows`, `unitGrantsAs`). `buildKitContracts(units, APP_ROLES)` carries it as
`contracts.roles` (keys by rank, labels, `assignableRoleSchema`, `idpRoleSchema`, `joinRole`), and
`RegisteredRole` is the app's union. `src/kit.ts` builds the matrix as
`withAppRoles(kitRoles, contracts.roles)`: each added role a copy of its `like` base's cells and
properties, then `withCells` like any role; the matrix carries the contracts
(`roleContractsOf(matrix)`). `checkMatrix` also refuses a role nobody declared, a declared one
missing, an added role marked `platform`, and an added role on `Tenant` beyond `read` (the owner's
governance). `rank` is order only: display, "accepting an invitation never lowers a membership",
a domain grant's raise. A unit grant for an added role is the unit's own entry for it when the unit
names it, else its `unitGrantsAs` base's, run with that role (`grantOf` in `abilities.ts`). Requests
validate a role per request (`validateFor` + `requestRoleContracts(c)`); responses read a held role
with `heldRoleSchema`. The owner backstops stay code and name `owner`.

## Conditions, the actor and field rules (`conditions.ts`, `subjects.ts`)

A cell is a list of actions (`['create', 'read']`) or a list of RULES — `{ actions, when?, fields? }`
(`CellRule`). `when` is a condition over the fields the subject DECLARES (`SUBJECT_FIELDS` in
`@rocketflare/shared/kit/subjects`: `AgentRun` `agentKey`/`requestedByUserId`/`domain`, `Document`
and `File` `ownerUserId`), as data: a value, `null`, `actorRef('userId')` (the asking person), or
one of `$eq` `$ne` `$in` `$nin`. `fields` is the roster's field rule (`read TenantMember` over named
`TENANT_MEMBER_FIELDS`, `userId`/`name`/`role` always among them).

- **The actor** (`Actor`, `actor.ts`) is who is asking, on `AbilityContext.actor`, and the same
  type every context carries as `actor`: a `PersonActor` `{ kind: 'person', via: 'session' |
  'apiKey' | 'mcp' | 'runRequester' | 'callback', userId, tenantId, role, groupIds }`, a
  `SystemActor` `{ kind: 'system', unit, onBehalfOf? }` (no `userId`), or `PUBLIC_ACTOR`. A person
  is built (`personActor`) only at the ability build sites — the cookie session and
  `tenantAuthContext` in `middleware/auth.ts` (the MCP caller passes `actorKind: 'mcp'`),
  `member-ability.ts` for a run's requester, a job's enqueuer and `memberCan`. `systemActor(unit)`
  (`system-actor.ts`) is kit-internal and called only by the dispatchers (job consumer, cron, email,
  event delivery, the agent-run Workflow); a literal cannot satisfy its type. The public actor is
  set only by `publicCtx`. `tests/kit-only/actor-constructions.test.ts` pins all three. The
  compile resolves `actorRef` against a PERSON only; **with no actor, a system actor (even one
  standing in for somebody) or the public, a conditional rule matches nothing**
  (`{ field: { $in: [] } }`), and `rulesToSql` agrees, so a caller that forgot it fails closed.
  `actorColumns(actor)` is what the audit and activity writers record. A condition never names
  the tenant: isolation is the query's predicate, and `tenantInstance` (`subjects.ts`) throws
  `CrossTenantInstanceError` for a row of another tenant before any rule is read.
- **Instances.** A check about ONE record of `AgentRun`, `Document` or `File` passes the record:
  `ability.can('delete', tenantInstance('Document', row, auth.tenantId))` on the server,
  `can('delete', instanceOf('Document', doc))` in the UI (`AbilityContext.tsx`) — both shaped by the
  shared `subjectFields`, so the browser answers as the server does. A NAME-only check on such a
  pair answers "yes" whenever SOME record could match (CASL E3): it is a gate at most, and
  `tests/config/instance-checks.test.ts` lists every one with the instance check behind it.
- **Lists** derive their `WHERE` from the same rules: `rulesToSql(ability, action, subject, columns)`
  (`api/services/rules-sql.ts` over the pure `abilityToQuery`): `undefined` = every row, `false` =
  none, else the translated conditions, null-safe the way CASL is (`$ne` → `IS DISTINCT FROM`,
  `$nin` keeps NULL). `visibleRunsSql` uses it; `tests/api/rules-sql-agreement.test.ts` proves the
  instance check and the SQL agree for generated runs, documents and files and every role.
- **What `checkMatrix` adds**: a condition only on a declared field (never `tenantId`), only in the
  forms above, and translated at start with a probe actor — an untranslatable one is refused there,
  never met at query time; on `Document`/`File` only `update`/`delete` may be conditional (their
  READS are the visibility predicate, which the rules do not reach yet); a field rule only on
  `TenantMember`, `read` alone, over roster fields, never hiding `userId`/`name`/`role`; owner's
  governance cells hold an unconditional, field-free `manage`; `support` compared rule by rule.
- **The roster**: `listMembers` projects each row through `rosterFieldsOf(ability)`; a withheld
  field is absent (the contract marks it optional) and People draws only the columns the session
  reads (`ability.can('read', 'TenantMember', field)`).

**Unit grants are confined to the unit's own subjects — reported, not refused yet.**
`unitGrantScope(units, contracts.units, CORE_SUBJECTS, features)` (`unit-grants.ts`) runs every
unit's `grants` against a recorder and lists each subject outside the unit's declared `subjects`;
`createApp` logs each as `[roles] unit "<id>" grants <role> on <subject>…`. `buildAbility` still
runs such a rule.

## Matrix (`kitRoles` in `roles.ts` holds exactly this; globalAdmin is code)

| Subject \ Role | globalAdmin | owner | admin | support | member |
|---|---|---|---|---|---|
| `all` | manage | – | – | access (every feature) | – |
| `Tenant` | manage | manage | read | manage | read |
| `TenantMember`, `Invitation` | manage | manage | manage | manage | read |
| `ApiKey`, `ActivityEvent` | manage | manage | manage | manage | – (the services always refused a member both; the matrix says so) |
| `Notification` (own, route-scoped) | manage | manage | manage | manage | manage |
| `File` | manage | manage | manage | manage | create + read; `delete` when `ownerUserId` is theirs (a condition; `deleteFile` asks about the instance) |
| `AiConfig`, `Prompt` | manage | manage | manage | manage | read (Settings → AI / Prompts are read-only for members; `/api/ai/usage` and `/api/ai/agent-models` writes need `manage AiConfig`) |
| `Conversation` | manage | manage | manage | manage | manage (own only — `routes/chat.ts` filters every query by `userId`; another member's thread is 404, admins included) |
| `AgentRun` (#17) | manage | manage | manage | manage | create; `manage` when `requestedByUserId` is theirs (a condition). Asserted by the run services themselves from the `ability` they are passed — `routes/agents.ts` calls no `guardPermission`; `services/agents/visibility.ts` asks the instance (`canSeeRun` read, `canActOnRun` update) and lists through `rulesToSql`, unless `isRunAdmin` (the role in the run's unit has `seesAllRows` and an unconditional `update AgentRun`), which sees and cancels every run of the unit; a start asks `create` on the run it would start (`runToStart`: this agent, this person) |
| `Group` | manage | manage | manage | manage | read (administering groups is `manage Group`; a member's only read is `GET /api/groups/mine`. Which ROWS a group lets you see is a SQL predicate in `services/access.ts`, never a CASL condition) |
| `Document` | manage | manage | manage | manage | create + read (anyone ingests and searches); `update` + `delete` when `ownerUserId` is theirs (a condition: `deleteDocument`, `retryDocument` and `setDocumentVisibility` ask about the instance) |
| `AccessRequest`, `User` (platform) | manage | – | – | – | – |
| `Feature:<name>` via `access` | all | by `features` | by `features` | all | by `features` |
| `FeatureFlag` (administering flags) | manage | – | – | – | – |
| `Trace` | manage | read | read | read | – |
| `Feedback` (thumbs on AI answers) | manage | create + read | create + read | create + read | create only (on an answer they can read — `services/feedback.ts` checks the target; reading ratings back is admin+) |
| `KnowledgeFact` (D43: facts + staging entities) | manage | manage | manage | manage | read + update (own review items — `routes/knowledge.ts` checks `reviewerUserId === user.id` unless `manage KnowledgeFact`; which facts you may see at all is the source document's visibility, a SQL predicate) |
| `McpSettings` (who may connect an AI client) | manage | manage | manage | – | – (a member's own connections are a service predicate; support never connects: `platform`) |

- Actions: `manage` (wildcard) · `create` · `read` · `update` · `delete` · `access` (features only)
- Roles come from `tenant_users.role`; `support` is minted only from `/admin`. `globalAdmin` is `users.isGlobalAdmin`
- **Owner-only checks are explicit `role === 'owner'`, not CASL** (`isOwnerLevel` in
  `src/api/middleware/permissions.ts`): delete tenant, change the slug, assign, remove or invite
  `owner`, keep the last owner. `manage Tenant` alone is NOT proof of ownership — `support` and
  global admins hold it too. These backstops hold under a matrix granting the rest away
  (`tests/api/role-rules-backstops.test.ts`)
- `features: string[]` comes from `src/permissions/features.ts` and only ever ADDS `access` rules
- **Never gate a surface on `access Feature:<name>`.** `globalAdmin` is `manage all` and `support`
  is granted `access all`; in CASL both are wildcards covering `access` on every `Feature:` subject,
  so an ability check answers "on" for platform staff whatever the deployment ships — while
  `requireFeature` and an installed plugin's own registries, which read the ARRAY, answer "off". A flag is CONFIGURATION:
  read `auth.features` / `session.features`. `applyFeatureFlags` stays for an app that wants
  permission-style entitlements, and nothing hiding a dark surface may use it

## Domain grants (per-unit roles)

`buildAbility({ …, domainRoles }, units)` runs the core matrix on the TENANT role, each kit
unit's `grants` on the tenant role too (`ownerUnitId`: a kit unit is nobody's to grant), and each
governed unit's `grants` on the person's role in that unit (`domains.ts`: `resolveDomainRoles(role, heldGrants)`
— the best `domain_grants` row through any of their groups, only ever `member` → `admin`;
`unitRoleOf` reads it, falling back to the tenant role). So a grant reaches only that unit's own
subjects; no core cell of the matrix above moves, and with no grants `domainRoles` is `{}` and the
ability is byte-identical. `seesAllRows(auth)` / `holdsIn(auth, undefined, …)` are the tenant
answer; with a unit id, the unit's role's. Never a CASL condition: the roles are resolved before the ability is built.

## Usage

Server: `guardPermission(c, 'manage', 'TenantMember')` throws 401/403; `can(c, …)` for branching.
UI: `AbilityProvider` rebuilds with `abilityFromPackedRules(session.permissions)`; `<IfCan action="read" subject="ApiKey">`.
Tests: `tests/kit-only/default-matrix.test.ts` asserts every cell above (the kit's own: a copy
has no kit-only tests) — change the table and the test together. What holds under ANY matrix is
the roles conformance suite (`@testkit/conformance/roles`), which an app runs over its own
(`tests/api/roles-conformance.test.ts`); a DB-backed test whose answers are the kit's cells pins
them with `withKitDefaultRoles()`. The app's matrix as a table is `docs/roles-table.md`
(`rolesTable`, `roles-table.ts`; `pnpm web roles:table` writes it, a config test fails when stale).

## Adding a subject

Add it to `CORE_SUBJECTS` in `packages/shared/src/kit/permissions.ts`, give it a cell per role in
`kitRoles` (default posture: owner/admin/support `manage` through `adminCells`, member `read`; a
member `['create', 'read']` only when anyone may write, as `File` and `Document`; member `manage`
only when ownership is enforced by the service's user filter, as `Conversation` and `AgentRun`),
add the row above and to the matrix test (`tests/kit-only/default-matrix.test.ts`), and
regenerate `docs/roles-table.md`. A condition is
written only on a subject that declares fields (`SUBJECT_FIELDS`); for any other subject "own" is
a service predicate (conversations, notifications, review items, feedback).

A PLUGIN never touches the matrix: it declares the noun in `SharedPlugin.subjects` (which
`Subjects` unions in as `PluginSubject`) and its rules in `ServerPlugin.grants`, run after the
core matrix in `buildAbility`. Those grants are **additive and over the plugin's OWN subjects** —
CASL can only take a rule back with `cannot`, so a plugin that revoked a core grant would change what
every role may do merely by being installed. The core matrix test stays core-only; a plugin ships
its own.

**Who may open a unit is NOT the ability.** `resolveOpenDomains` (`domains.ts`) folds the
organisation's `domain_settings` (access `tenant | groups`, the kill switch) and the person's
grants into `AuthContext.domains`, an array read like `features`: a global admin's `manage all`
must not open a unit an admin restricted or turned off. A role with `seesAllRows` (the row-visibility
bypass set) opens every `groups` unit; nobody opens one that is off.

**Answering an agent's question is `update AgentRun` PLUS a policy the ABILITY cannot express**.
`AgentMeta.approvers` is `'requester'` (the default — whoever may act on the run) or
`'admin'`, and `canAnswerRun` in `services/agents/visibility.ts` is `approversFor(agents, agentKey)
=== 'admin' ? isRunAdmin(auth, run) : canActOnRun(auth, run)` (`update` on the instance) — a service
check, applied by `answerInterrupt` and the inbox (`asks.ts`), so a rewritten route cannot skip it.
The approver policy is the agent's code, not a cell: the matrix decides whose run it is. The inbox
(`GET /api/agents/interrupts`) returns `canAnswer` **per item instead of filtering**, so somebody
sees the question they may not answer rather than a hole they cannot explain.
