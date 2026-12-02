# Permissions (CASL)

`buildAbility({ role, isGlobalAdmin, features }, units)` → typed `AppAbility` (`MongoAbility<[Actions, Subjects]>`,
vocabulary in `packages/shared/src/permissions.ts`). `units` is REQUIRED: the app's unit list (on a
request `unitsOf(c)`, the host's `kit.units`), whose `grants` run after the core matrix in list
order; nothing here imports a unit list. Built once per request by the auth middleware into
`c.get('auth').ability`; shipped to the UI as `packRules(ability)` on `/auth/session.permissions`.
`deploymentFeatures(cfg, units)` / `resolveFeatures(cfg, units, contracts, rows, subject)` take the
list the same way, and the flag registry from the app's contracts (`contractsOf(c)`,
`kit.contracts`) rather than importing the composer.

## The matrix is data (`roles.ts`)

`kitRoles` is the default matrix: per role, per core subject, a cell (the actions held there).
The app passes the matrix it wants as `kit.roles` in `src/kit.ts` — `kitRoles`, or
`withCells(kitRoles, 'member', { ApiKey: [] })` with cells replaced — and the composition builds it
into kit-core's unit (`createKitCoreUnit(roles)`, `api/kit-unit.ts`). `buildAbility` reads it from
the unit list every caller already passes (`roleMatrixOf(units)`: kit-core's unit alone may carry
one, and only one `checkMatrix` passed), so no surface can compile another. The compile emits one
`can` per non-empty cell in `CORE_SUBJECTS` order and never a `cannot`: a role is NARROWED by
replacing its cell, because CASL lets a later rule undo an earlier one and `manage` survives a
`cannot`. `checkMatrix` (once, when kit-core's unit is built — a refusal fails the isolate at
start, `RoleMatrixInvariantError` listing every violation) refuses: a built-in role missing or a
role added; `owner` without `manage` on `Tenant`, `TenantMember`, `Invitation`; any role on
`User`, `AccessRequest`, `FeatureFlag` or `all` (support's kit cell `access all` aside); `support`
changed beyond removing a cell; a cell on a non-core subject; an unknown action. The global admin
is `manage all` in `buildAbility`'s code, never compiled from the matrix. A stored role the
matrix lacks throws `UnknownRoleError`. `kitRoles` is frozen. A copy that edited the old
`rolePermissions` / `ADMIN_MANAGED` / `MEMBER_READABLE` in `abilities.ts` writes the same change as
cells in `kit.roles` instead.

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
| `TenantMember`, `Invitation`, `ApiKey`, `ActivityEvent` | manage | manage | manage | manage | read |
| `Notification` (own, route-scoped) | manage | manage | manage | manage | manage |
| `File` | manage | manage | manage | manage | create + read (own-file delete is the `ownerUserId` check in `services/ai/files.ts` `deleteFile`, not CASL) |
| `AiConfig`, `Prompt` | manage | manage | manage | manage | read (Settings → AI / Prompts are read-only for members; `/api/ai/usage` and `/api/ai/agent-models` writes need `manage AiConfig`) |
| `Conversation` | manage | manage | manage | manage | manage (own only — `routes/chat.ts` filters every query by `userId`; another member's thread is 404, admins included) |
| `AgentRun` (#17) | manage | manage | manage | manage | manage (asserted by the run services themselves from the `ability` they are passed — `routes/agents.ts` calls no `guardPermission`; own runs — the run services (`services/agents/visibility.ts`, applied by `run-reads.ts` / `run-actions.ts` / `asks.ts`) filter by `requestedByUserId` unless `isAdminLevel(auth, run.domain)`, which sees and cancels every run of the unit) |
| `Group` | manage | manage | manage | manage | read (administering groups is `manage Group`; a member's only read is `GET /api/groups/mine`. Which ROWS a group lets you see is a SQL predicate in `services/access.ts`, never a CASL condition) |
| `Document` | manage | manage | manage | manage | create + read (anyone ingests and searches; own-document delete is the `ownerUserId` check in `services/ai/documents.ts` `deleteDocument`, others' need `delete Document`) |
| `AccessRequest`, `User` (platform) | manage | – | – | – | – |
| `Feature:<name>` via `access` | all | by `features` | by `features` | all | by `features` |
| `FeatureFlag` (administering flags) | manage | – | – | – | – |
| `Trace` | manage | read | read | read | – |
| `Feedback` (thumbs on AI answers) | manage | create + read | create + read | create + read | create only (on an answer they can read — `services/feedback.ts` checks the target; reading ratings back is admin+) |
| `KnowledgeFact` (D43: facts + staging entities) | manage | manage | manage | manage | read + update (own review items — `routes/knowledge.ts` checks `reviewerUserId === user.id` unless `manage KnowledgeFact`; which facts you may see at all is the source document's visibility, a SQL predicate) |

- Actions: `manage` (wildcard) · `create` · `read` · `update` · `delete` · `access` (features only)
- Roles come from `tenant_users.role`; `support` is minted only from `/admin`. `globalAdmin` is `users.isGlobalAdmin`
- **Owner-only checks are explicit `role === 'owner'`, not CASL** (`isOwnerLevel` in
  `src/api/middleware/permissions.ts`): delete tenant, transfer/assign `owner`. `manage Tenant` alone
  is NOT proof of ownership — `support` and global admins hold it too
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
ability is byte-identical. `isAdminLevel(auth)` stays the tenant answer; `isAdminLevel(auth, unitId)`
is the unit's. Never a CASL condition: the roles are resolved before the ability is built.

## Usage

Server: `guardPermission(c, 'manage', 'TenantMember')` throws 401/403; `can(c, …)` for branching.
UI: `AbilityProvider` rebuilds with `abilityFromPackedRules(session.permissions)`; `<IfCan action="read" subject="ApiKey">`.
Tests: `tests/config/permissions.test.ts` asserts every cell above — change the table and the test together.

## Adding a subject

Add it to `CORE_SUBJECTS` in `packages/shared/src/kit/permissions.ts`, give it a cell per role in
`kitRoles` (default posture: owner/admin/support `manage` through `adminCells`, member `read`; a
member `['create', 'read']` only when anyone may write, as `File` and `Document`; member `manage`
only when ownership is enforced by the service's user filter, as `Conversation` and `AgentRun`),
add the row above and to the matrix test (`tests/config/permissions.test.ts`). CASL conditions are
never used — "own" is always a service predicate.

A PLUGIN never touches the matrix: it declares the noun in `SharedPlugin.subjects` (which
`Subjects` unions in as `PluginSubject`) and its rules in `ServerPlugin.grants`, run after the
core matrix in `buildAbility`. Those grants are **additive and over the plugin's OWN subjects** —
CASL can only take a rule back with `cannot`, so a plugin that revoked a core grant would change what
every role may do merely by being installed. The core matrix test stays core-only; a plugin ships
its own.

**Who may open a unit is NOT the ability.** `resolveOpenDomains` (`domains.ts`) folds the
organisation's `domain_settings` (access `tenant | groups`, the kill switch) and the person's
grants into `AuthContext.domains`, an array read like `features`: a global admin's `manage all`
must not open a unit an admin restricted or turned off. Admins (`isAdminLevel`, the row-visibility
bypass set) open every `groups` unit; nobody opens one that is off.

**Answering an agent's question is `update AgentRun` PLUS a policy the ABILITY cannot express**.
`AgentMeta.approvers` is `'requester'` (the default — anyone who can see the run) or
`'admin'`, and `canAnswerRun` in `services/agents/visibility.ts` is `approversFor(agents, agentKey)
=== 'admin' ? isRunAdmin(auth, run) : canSeeRun(auth, run)` — a service check, applied by
`answerInterrupt` and the inbox (`asks.ts`), so a rewritten route cannot skip it, rather than a CASL condition
for the reason every "is this row yours" check in this app is: an ability answers "may this role do
this KIND of thing", and the rest is a predicate where the query is. The inbox
(`GET /api/agents/interrupts`) returns `canAnswer` **per item instead of filtering**, so somebody
sees the question they may not answer rather than a hole they cannot explain.
