# kit-core: permissions

The area guide for `permissions/`: the role matrix, abilities, actors and the row predicates that
follow from them. The package's own guide is `../../README.md`. How an app changes what a role may
do: `docs/ROLES.md`. Row visibility by group: `docs/CONCEPTS.md` §1. A path starting with `src/` is from kit-core's root; any other path is relative to this folder unless another package is named.

`buildAbility({ role, isGlobalAdmin, features, domainRoles?, actor? }, units)`
(`internal/abilities.ts`) returns a typed `AppAbility` (`MongoAbility<[Actions, Subjects |
ShapedSubject]>`). Its vocabulary is `@rocketflare/kit-contracts/registry/permissions`, composed
for the app by `packages/shared/src/permissions.ts`. `units` is required: the app's unit list (on
a request `unitsOf(c)`, in a script the host's `kit.units`), whose `grants` run after the core
matrix in list order; nothing in this folder imports a unit list. The auth middleware builds the
ability once per request into `c.get('auth').ability` and ships it to the UI as
`packRules(ability)` on `/auth/session`'s `permissions`. `deploymentFeatures(cfg, units)` takes the
list the same way; `resolveFeatures(cfg, host, rows, subject)` (`src/features/internal/resolve.ts`)
takes the list and the app's contracts (the flag registry) as one `host` (`HostSlice<'features'>`:
`hostOf(c)`, a context, or `kit`) rather than importing the composer.

## The matrix is data (`roles.ts`)

`kitRoles` is the default matrix: per role, per core subject, a cell (the actions held there). The
app passes the matrix it wants as `kit.roles` in `apps/web/src/kit.ts`: `kitRoles`, or
`withCells(kitRoles, 'member', { Invitation: [] })` with cells replaced. The composition builds it
into kit-core's unit (`createKitCoreUnit(roles)`, `src/unit.ts`). `buildAbility` reads it from the
unit list every caller already passes (`roleMatrixOf(units)`: kit-core's unit alone may carry one,
and only one `checkMatrix` passed), so no surface can compile another. The compile emits one `can`
per non-empty cell in `CORE_SUBJECTS` order and never a `cannot`: a role is narrowed by replacing
its cell, because CASL lets a later rule undo an earlier one and `manage` survives a `cannot`.

`checkMatrix` runs once, when kit-core's unit is built; a refusal fails the isolate at start with
`RoleMatrixInvariantError`, listing every violation. It refuses: a built-in role missing, or a role
the app did not declare; `owner` without `manage` on `Tenant`, `TenantMember` and `Invitation`; any
role on `User`, `AccessRequest`, `FeatureFlag` or `all` (support's kit cell `access all` aside);
`support` changed beyond removing a cell; a cell on a non-core subject; an unknown action. The
global admin is `manage all` in `buildAbility`'s code, never compiled from the matrix. A stored
role the matrix lacks compiles to an empty ability (no cell, no unit grant, no feature), remembered
for `unknownRoleOf(ability)`; the auth middleware logs it once per isolate and records a
`member.role_unknown` activity row, and an owner repairs the row in People (the roster reads a held
role leniently). `kitRoles` is frozen. A copy that edited the old `rolePermissions`,
`ADMIN_MANAGED` or `MEMBER_READABLE` in `abilities.ts` writes the same change as cells in
`kit.roles` instead.

**A role also has properties** (`RoleProperties`, beside its cells): `seesAllRows` (no visibility
predicate narrows it: owner, admin, support), `platform` (the platform's visiting role, never one of
the organisation's: support) and `countsAsMember` (one of the team: owner, admin, member).
`withProperties(matrix, role, { seesAllRows: false })` changes one; `checkMatrix` refuses a
non-boolean and any change to a built-in role's `platform` or `countsAsMember`, and `seesAllRows`
is the app's (support's may only go off: narrowed, never widened). Every ability remembers the
matrix it was compiled from (`abilityRoles`). The rules that once compared role names read them:
`seesAllRows(auth, unit?)` and `holdsIn(auth, unit, action, subject)`
(`src/http/middleware/internal/permissions.ts`, the core matrix on the role held there; a unit
grant's own rules are not read), `roleHolds`, `rolesThatCan(matrix, action, subject)` (platform
roles left out unless asked) and `organisationAdmins(matrix)` for the role lists SQL filters by.
What stays a name is listed, each with its reason, in
`apps/web/tests/kit-only/role-name-comparisons.test.ts`: the owner backstops, the platform's
support row, display and ordering. `isAdminLevel` is deprecated (it equals `seesAllRows`).

## An app's own roles (`withAppRoles`)

An app adds a tenant role in one place, `APP_ROLES = defineRoles({ reviewer: { label, rank, like,
… } })` in `packages/shared/src/units.ts` (`@rocketflare/kit-contracts/registry/roles`: `tone`,
`invite`, `idp`, `countsAsMember`, `seesAllRows`, `unitGrantsAs`). `buildKitContracts(units,
APP_ROLES)` carries it as `contracts.roles` (keys by rank, labels, `assignableRoleSchema`,
`idpRoleSchema`, `joinRole`), and `RegisteredRole` is the app's union. `apps/web/src/kit.ts` builds
the matrix as `withAppRoles(kitRoles, contracts.roles)`: each added role is a copy of its `like`
base's cells and properties, then `withCells` like any role; the matrix carries the contracts
(`roleContractsOf(matrix)`). `checkMatrix` also refuses a role nobody declared, a declared one
missing, an added role marked `platform`, and an added role on `Tenant` beyond `read` (the owner's
governance). `rank` is order only: display, "accepting an invitation never lowers a membership", a
domain grant's raise. A unit grant for an added role is the unit's own entry for it when the unit
names it, else its `unitGrantsAs` base's, run with that role (`grantOf` in
`internal/abilities.ts`). Requests validate a role per request (`validateFor` +
`requestRoleContracts(c)`); responses read a held role with `heldRoleSchema`. The owner backstops
stay code and name `owner`.

## Conditions, the actor and field rules (`conditions.ts`, `internal/subjects.ts`)

A cell is a list of actions (`['create', 'read']`) or a list of rules, `{ actions, when?, fields? }`
(`CellRule`). `when` is a condition over the fields the subject declares (`SUBJECT_FIELDS` in
`@rocketflare/kit-contracts/registry/subjects`: `AgentRun` `agentKey`/`requestedByUserId`/`domain`,
`Document` and `File` `ownerUserId`), as data: a value, `null`, `actorRef('userId')` (the asking
person), or one of `$eq` `$ne` `$in` `$nin`. `fields` is the roster's field rule (`read
TenantMember` over named `TENANT_MEMBER_FIELDS`, `userId`/`name`/`role` always among them).

- **The actor** (`Actor`, `internal/actor.ts`) is who is asking, on `AbilityContext.actor`, and the
  same type every context carries as `actor`: a `PersonActor` `{ kind: 'person', via: 'session' |
  'apiKey' | 'mcp' | 'runRequester' | 'callback', userId, tenantId, role, groupIds }`, a
  `SystemActor` `{ kind: 'system', unit, onBehalfOf? }` (no `userId`), or `PUBLIC_ACTOR`. A person
  is built (`personActor`) only at the ability build sites: the cookie session and
  `tenantAuthContext` in `src/http/middleware/auth.ts` (the MCP caller passes `actorKind: 'mcp'`),
  and `internal/member-ability.ts` for a run's requester, a job's enqueuer and `memberCan`.
  `systemActor(unit)` (`internal/system-actor.ts`) is kit-internal and called only by the
  dispatchers (the job consumer, cron, email, event delivery, the agent-run Workflow); a literal
  cannot satisfy its type. The public actor is set only by `publicCtx`.
  `apps/web/tests/kit-only/actor-constructions.test.ts` pins all three. The compile resolves
  `actorRef` against a person only: **with no actor, a system actor (even one standing in for
  somebody) or the public, a conditional rule matches nothing** (`{ field: { $in: [] } }`), and
  `rulesToSql` agrees, so a caller that forgot the actor fails closed. `actorColumns(actor)` is
  what the audit and activity writers record. A condition never names the tenant: isolation is the
  query's predicate, and `tenantInstance` (`internal/subjects.ts`) throws
  `CrossTenantInstanceError` for a row of another tenant before any rule is read.
- **Instances.** A check about one record of `AgentRun`, `Document` or `File` passes the record:
  `ability.can('delete', tenantInstance('Document', row, auth.tenantId))` on the server,
  `can('delete', instanceOf('Document', doc))` in the UI (kit-ui's
  `components/permissions/AbilityContext.tsx`); both are shaped by the shared `subjectFields`, so
  the browser answers as the server does. A name-only check on such a pair answers "yes" whenever
  some record could match (CASL's documented behaviour): it is a gate at most, and
  `apps/web/tests/config/instance-checks.test.ts` lists every one with the instance check behind it.
- **Lists** derive their `WHERE` from the same rules: `rulesToSql(ability, action, subject,
  columns)` (`internal/rules-sql.ts`, over the pure `abilityToQuery` in `conditions.ts`):
  `undefined` means every row, `false` none, else the translated conditions, null-safe the way CASL
  is (`$ne` becomes `IS DISTINCT FROM`, `$nin` keeps NULL). kit-agents' `visibleRunsSql` uses it;
  `packages/kit-core/tests/api/rules-sql-agreement.test.ts` proves the instance check and the SQL agree for
  generated runs, documents and files and every role.
- **What `checkMatrix` adds**: a condition only on a declared field (never `tenantId`), only in the
  forms above, and translated at start with a probe actor, so an untranslatable one is refused
  there, never met at query time; on `Document`/`File` only `update`/`delete` may be conditional
  (their reads are the visibility predicate, which the rules do not reach yet); a field rule only on
  `TenantMember`, `read` alone, over roster fields, never hiding `userId`/`name`/`role`; owner's
  governance cells hold an unconditional, field-free `manage`; `support` compared rule by rule.
- **The roster**: `listMembers` (`src/org/members.ts`) projects each row through
  `rosterFieldsOf(ability)`; a withheld field is absent (the contract marks it optional) and People
  draws only the columns the session reads (`ability.can('read', 'TenantMember', field)`).

**Unit grants are confined to the unit's own subjects: reported, not refused yet.**
`unitGrantScope(units, contracts.units, CORE_SUBJECTS, features)` (`unit-grants.ts`) runs every
unit's `grants` against a recorder and lists each subject outside the unit's declared `subjects`;
`createApp` (`apps/web/src/api/index.ts`) logs each as `[roles] unit "<id>" grants <role> on
<subject>…`. `buildAbility` still runs such a rule.

## The matrix (`kitRoles` in `roles.ts` holds exactly this; the global admin is code)

| Subject \ Role | globalAdmin | owner | admin | support | member |
|---|---|---|---|---|---|
| `all` | manage | – | – | access (every feature) | – |
| `Tenant` | manage | manage | read | manage | read |
| `TenantMember`, `Invitation` | manage | manage | manage | manage | read |
| `ApiKey`, `ActivityEvent` | manage | manage | manage | manage | – (the services always refused a member both; the matrix says so) |
| `Notification` (own, route-scoped) | manage | manage | manage | manage | manage |
| `File` | manage | manage | manage | manage | create + read; `delete` when `ownerUserId` is theirs (a condition; `deleteFile` asks about the instance) |
| `AiConfig`, `Prompt` | manage | manage | manage | manage | read (Settings → AI and Prompts are read-only for members; `/api/ai/usage` and `/api/ai/agent-models` writes need `manage AiConfig`) |
| `Conversation` | manage | manage | manage | manage | manage (own only: the chat service filters every query by `userId`; another member's thread is 404, admins included) |
| `AgentRun` | manage | manage | manage | manage | create; `manage` when `requestedByUserId` is theirs (a condition). Asserted by the run services themselves from the `ability` they are passed: `apps/web/src/api/routes/agents.ts` calls no `guardPermission`; kit-agents' `runs/internal/visibility.ts` asks the instance (`canSeeRun` read, `canActOnRun` update) and lists through `rulesToSql`, unless `isRunAdmin` (the role in the run's unit has `seesAllRows` and an unconditional `update AgentRun`), which sees and cancels every run of the unit; a start asks `create` on the run it would start (`runToStart`: this agent, this person) |
| `Group` | manage | manage | manage | manage | read (administering groups is `manage Group`; a member's only read is `GET /api/groups/mine`. Which rows a group lets you see is a SQL predicate in `internal/access.ts`, never a CASL condition) |
| `Document` | manage | manage | manage | manage | create + read (anyone ingests and searches); `update` + `delete` when `ownerUserId` is theirs (a condition: `deleteDocument`, `retryDocument` and `setDocumentVisibility` ask about the instance) |
| `AccessRequest`, `User` (platform) | manage | – | – | – | – |
| `Feature:<name>` via `access` | all | by `features` | by `features` | all | by `features` |
| `FeatureFlag` (administering flags) | manage | – | – | – | – |
| `Trace` | manage | read | read | read | – |
| `Feedback` (thumbs on AI answers) | manage | create + read | create + read | create + read | create only (on an answer they can read: kit-agents' `evals/feedback.ts` checks the target; reading ratings back is admin and above) |
| `KnowledgeFact` (facts and staging entities) | manage | manage | manage | manage | read + update (own review items: the facts service checks `reviewerUserId === user.id` unless `manage KnowledgeFact`; which facts you may see at all is the source document's visibility, a SQL predicate) |
| `McpSettings` (who may connect an AI client) | manage | manage | manage | – | – (a member's own connections are a service predicate; support never connects: `platform`) |

- Actions: `manage` (wildcard) · `create` · `read` · `update` · `delete` · `access` (features only).
- Roles come from `tenant_users.role`; `support` is minted only from `/admin`. `globalAdmin` is
  `users.isGlobalAdmin`.
- **Owner-only checks are an explicit `role === 'owner'`, not CASL** (`isOwnerLevel` in
  `src/http/middleware/internal/permissions.ts`): delete the tenant, change the slug, assign, remove
  or invite `owner`, keep the last owner. `manage Tenant` alone is not proof of ownership: `support`
  and global admins hold it too. These backstops hold under a matrix granting the rest away
  (`packages/kit-core/tests/api/role-rules-backstops.test.ts`).
- `features: string[]` comes from `src/features/internal/resolve.ts` and only ever adds `access` rules.
- **Never gate a surface on `access Feature:<name>`.** `globalAdmin` is `manage all` and `support`
  is granted `access all`; in CASL both are wildcards covering `access` on every `Feature:`
  subject, so an ability check answers "on" for platform staff whatever the deployment ships, while
  `requireFeature` and an installed plugin's own registries, which read the array, answer "off". A
  flag is configuration: read `auth.features` / `session.features`. `applyFeatureFlags` stays for
  an app that wants permission-style entitlements, and nothing hiding a dark surface may use it.

## Domain grants (per-unit roles)

`buildAbility({ …, domainRoles }, units)` runs the core matrix on the tenant role, each kit unit's
`grants` on the tenant role too (`ownerUnitId`: a kit unit is nobody's to grant), and each governed
unit's `grants` on the person's role in that unit (`internal/domains.ts`:
`resolveDomainRoles(role, heldGrants)`, the best `domain_grants` row through any of their groups,
only ever `member` → `admin`; `unitRoleOf` reads it, falling back to the tenant role). So a grant
reaches only that unit's own subjects; no core cell of the matrix above moves, and with no grants
`domainRoles` is `{}` and the ability is byte-identical. `seesAllRows(auth)` and
`holdsIn(auth, undefined, …)` are the tenant answer; with a unit id, the unit's role's. Never a
CASL condition: the roles are resolved before the ability is built. The grant and group records,
which tenant admins administer, are `src/org/`'s.

**Who may open a unit is not the ability.** `resolveOpenDomains` (`internal/domains.ts`) folds the
organisation's `domain_settings` (access `tenant | groups`, the kill switch) and the person's
grants into `AuthContext.domains`, an array read like `features`: a global admin's `manage all`
must not open a unit an admin restricted or turned off. A role with `seesAllRows` opens every
`groups` unit; nobody opens one that is off.

## Row visibility (`internal/access.ts`, `internal/access-sql.ts`)

- `accessScopeOf(auth)` returns `{ tenantId, userId, groupIds, bypass, domains }` (`bypass` is
  `seesAllRows`, the role property; `domains` is `auth.domains`, the units whose knowledge
  collections it reads, applied to admins too; absent reads `core` only unless `bypass`, which is
  maintenance). A prompt's read rule is kit-ai's `prompts/prompt-visibility.ts` (`canSeePrompt`),
  not a predicate: the registry is code. A resource's predicate is **ANDed with the tenant
  predicate and never replaces it**; a hidden row is the same 404 as an absent one.
  `fullAccessScope(tenantId)` is for maintenance paths only.
- A restrictable resource is a `VisibilityResource` (`{ key, noun, usageKey, predicate, setGroups,
  grantRows, countGrants }`) on a unit's `visibilityResources`: documents are kit-ai's unit's
  (`knowledge/documents/document-visibility.ts`: `documentVisibility`, `visibleDocuments`), then
  each plugin's `ServerPlugin.visibilityResources`, composed by `visibilityResources(units)` over
  the list the caller holds (`visibilityResourceFor(units, kind)` for one; no units, no resource).
  `setResourceGroups`, `grantsForResources` and `countGroupGrants` dispatch through it, never an
  `if (kind === …)` branch; an unknown kind throws. The 409 `group_in_use` count includes every one.
- Drizzle: the `EXISTS` subquery uses a literal alias (a column object renders with whatever table
  alias is in scope where the fragment lands: wrong rows, still compiles), and a raw predicate
  cannot go into `db.query.X.findFirst` (it renames the table): use `db.select()`.
- A value a plugin needs at module scope lives in the leaf `internal/access-sql.ts` and is
  re-exported from `internal/access.ts`, or the plugin barrel cycle leaves it `undefined` at import.
- `src/org/group-admin.ts` imports `internal/access.ts` (`countGroupGrants`) and so lives apart from
  `src/org/internal/groups.ts`, which `internal/access.ts` imports: putting the refusal in
  `groups.ts` would close a module cycle.

## Usage

Server: `guardPermission(c, 'manage', 'TenantMember')` throws 401 or 403; `can(c, …)` for
branching (`src/http/middleware/internal/permissions.ts`). A service asserts on the ability it is
handed with `assertCan(ability, action, subject)` (`internal/assert-can.ts`), the same 403, and
checks a raw id with `requireUuid` after it. UI: kit-ui's `AbilityProvider` rebuilds with
`abilityFromPackedRules(session.permissions)`; `<IfCan action="read" subject="ApiKey">`.

Tests: `apps/web/tests/kit-only/default-matrix.test.ts` asserts every cell above (the kit's own: a
copy has no kit-only tests); change the table and the test together. What holds under any matrix
is the roles conformance suite (`@testkit/conformance/roles`, `packages/kit-testkit/src/conformance/roles.ts`),
which an app runs over its own (`apps/web/tests/api/roles-conformance.test.ts`); every kit package's
test runs under the kit's cells by rule (`packages/kit-testkit/src/setup/kit-roles.ts`), and an
app's test asks the matrix for the role that may act (`roleThatCan`,
`packages/kit-testkit/src/fixtures/roles.ts`). The app's matrix as a table is `docs/roles-table.md`
(`rolesTable`, `roles-table.ts`; `pnpm web roles:table` writes it, and a config test fails when it
is stale).

## Adding a subject

Add it to `CORE_SUBJECTS` in `packages/kit-contracts/src/registry/permissions.ts`, give it a cell
per role in `kitRoles` (the default posture: owner, admin and support `manage` through
`adminCells`, member `read`; a member `['create', 'read']` only when anyone may write, as `File`
and `Document`; member `manage` only when ownership is enforced by the service's user filter, as
`Conversation` and `AgentRun`), add the row above and to the matrix test
(`apps/web/tests/kit-only/default-matrix.test.ts`), and regenerate `docs/roles-table.md`. A
condition is written only on a subject that declares fields (`SUBJECT_FIELDS`); for any other
subject "own" is a service predicate (conversations, notifications, review items, feedback).

A plugin or a domain never touches the matrix: it declares the noun in its unit's `subjects`
(`SharedPlugin.subjects` for a plugin, which `Subjects` unions in as `PluginSubject`) and its rules
in its `grants` (`ServerPlugin.grants`), run after the core matrix in `buildAbility`. Those grants
are **additive and over the unit's own subjects**: CASL can only take a rule back with `cannot`, so
a plugin that revoked a core grant would change what every role may do merely by being installed.
The core matrix test stays core-only; a plugin ships its own.

**Answering an agent's question is `update AgentRun` plus a policy the ability cannot express.**
`AgentMeta.approvers` is `'requester'` (the default: whoever may act on the run) or `'admin'`, and
`canAnswerRun` in kit-agents' `runs/internal/visibility.ts` is `approversFor(agents, agentKey) === 'admin' ?
isRunAdmin(auth, run) : canActOnRun(auth, run)` (`update` on the instance): a service check,
applied by `answerInterrupt` and the inbox (kit-agents' `interrupts/asks.ts`), so a rewritten route
cannot skip it. The approver policy is the agent's code, not a cell: the matrix decides whose run it
is. The inbox (`GET /api/agents/interrupts`) returns `canAnswer` per item instead of filtering, so
somebody sees the question they may not answer rather than a hole they cannot explain.
