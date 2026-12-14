# Changing what roles can do

What each role in an organisation may do is **app data**: the role matrix, which the app builds in
`apps/web/src/kit.ts`, and the app's own roles, which it declares in
`packages/shared/src/units.ts`. Both are app files. Changing a role never means editing a kit file
or a kit test.

This guide is the one path through it. How the matrix is enforced is in `docs/CONCEPTS.md` §1
("Roles") and `packages/kit-core/src/permissions/README.md`; what your matrix says today is
`docs/roles-table.md`.

## The words

- **Role**: what a membership row holds (`tenant_users.role`, plain text). The kit has four
  **built-in roles**: `owner`, `admin`, `member` and `support` (the platform's visiting role, minted
  from `/admin`). The **global admin** is a flag on the user, not a role.
- **Subject**: a noun the ability is asked about (`Document`, `AgentRun`, `Invitation`). The kit's
  are the **core subjects** (`CORE_SUBJECTS` in `@rocketflare/kit-contracts/registry/permissions`). A domain's or
  a plugin's own nouns are its subjects, granted by its `grants`, never by the matrix.
- **Action**: `manage` (every action, including one added later), `create`, `read`, `update`,
  `delete`, `access` (features only).
- **Cell**: one role × one core subject: what that role holds there. A cell is a list of actions
  (`['create', 'read']`) or a list of rules (`{ actions, when?, fields? }`).
- **Condition** (`when`): limits a rule to the records it matches ("the runs they requested").
- **Field rule** (`fields`): limits a roster read to named fields.
- **Property**: a fact about a role that is not a rule: `seesAllRows`, `platform`,
  `countsAsMember`.

`kitRoles` is the kit's default matrix. `withCells`, `withProperties` and `withAppRoles` each
return a new matrix and leave the one they were given alone.

## 1. Replace a cell

`withCells(matrix, role, cells)` replaces the named cells of one role and keeps every other cell.
`[]` takes a subject away. Chain one call per role. In `apps/web/src/kit.ts`:

```ts
import { kitRoles, withAppRoles, withCells } from './permissions'

let roles = withAppRoles(kitRoles, contracts.roles)
// A member who sees no invitations and no groups, and reads documents without adding any.
roles = withCells(roles, 'member', { Invitation: [], Group: [], Document: ['read'] })
```

`roles` is the matrix the file already hands to `createKitCoreUnit(roles)` and exposes as
`kit.roles`; keep those lines as they are.

A cell is replaced whole: `Document: ['read']` drops the member's own-document rule too. There is
no `cannot`. CASL lets a later rule undo an earlier one, and `manage` still answers yes after a
`cannot`, so a narrower role is always a cell with fewer actions.

Every surface reads the one matrix: the browser session, API keys and the CLI, MCP clients, an
agent run's requester (so a narrowed member's agents are narrowed too) and a plugin's `memberCan`.

## 2. Add a condition

A condition limits a rule to the records it matches. It is data, not a function, so the kit can
check it at start and turn it into SQL for lists.

| Subject | Fields a condition may name | Actions a condition may limit |
|---|---|---|
| `AgentRun` | `agentKey`, `requestedByUserId`, `domain` | every action |
| `Document` | `ownerUserId` | `update`, `delete` |
| `File` | `ownerUserId` | `update`, `delete` |

A field test is a string, `null`, `actorRef('userId')` (the person asking), or one of `$eq`, `$ne`,
`$in`, `$nin`. Two examples:

```ts
import { actorRef, kitRoles, withAppRoles, withCells } from './permissions'

let roles = withAppRoles(kitRoles, contracts.roles)
// A member who starts only two agents, and sees, answers and cancels only their own runs.
roles = withCells(roles, 'member', {
  AgentRun: [
    { actions: ['create'], when: { agentKey: { $in: ['orders.draft-reply', 'orders.triage'] } } },
    { actions: ['manage'], when: { requestedByUserId: actorRef('userId') } },
  ],
})
// An admin who changes and deletes only the documents they added.
roles = withCells(roles, 'admin', {
  Document: [
    { actions: ['create', 'read'] },
    { actions: ['update', 'delete'], when: { ownerUserId: actorRef('userId') } },
  ],
})
```

Run lists build their `WHERE` from the same rules, so a list and a check cannot disagree. With no
person behind the ability (a job, a cron, the public), a rule naming `actorRef('userId')` matches
nothing.

**In your own code**, a check about one run, document or file passes the record:
`ability.can('delete', tenantInstance('Document', row, auth.tenantId))` on the server,
`can('delete', instanceOf('Document', doc))` in the UI. A check that names only the subject
(`can('delete', 'Document')`) answers yes when the role may delete *some* document, which is wrong
once the cell carries a condition.

Not expressible: a condition on any other subject (for them "own" is a service predicate:
conversations, notifications, review items, feedback); a condition on who may READ a document or
file (reads are the visibility predicate, groups and `visibility`); a condition naming anything
of the person but their id.

## 3. Add a field rule

The roster is the one subject with field rules: `read TenantMember` over named fields.
`userId`, `name` and `role` are always among them. The others are `email`, `avatarUrl`, `source`,
`joinedAt`, `lastLoginAt` and the rest of `TENANT_MEMBER_FIELDS` in
`@rocketflare/kit-contracts/registry/subjects`.

```ts
// A member's People page shows names, roles and pictures, no email or last sign-in.
roles = withCells(roles, 'member', {
  TenantMember: [{ actions: ['read'], fields: ['userId', 'name', 'role', 'avatarUrl'] }],
})
```

`GET /api/members` returns only those fields (the rest are absent, not null), and People draws only
those columns.

## 4. Change a property

`withProperties(matrix, role, properties)` changes a property. For the built-in roles only
`seesAllRows` may change.

| Property | Meaning | Kit default |
|---|---|---|
| `seesAllRows` | No visibility predicate narrows the role: restricted documents, units limited to groups, `groups` runs and prompts. With an unconditional `update AgentRun` it also administers every run of a unit | owner, admin, support |
| `platform` | The platform's visiting role: never assigned, never counted, never an MCP client | support (fixed) |
| `countsAsMember` | Counted among the organisation's people (Home, the admin console) | owner, admin, member (fixed) |

"Administer without reading" (an admin who runs the organisation but does not read restricted
content) is two changes, because whose run it is lives in the `AgentRun` cell:

```ts
import { actorRef, withProperties } from './permissions'

roles = withProperties(roles, 'admin', { seesAllRows: false })
roles = withCells(roles, 'admin', {
  AgentRun: [
    { actions: ['create'] },
    { actions: ['manage'], when: { requestedByUserId: actorRef('userId') } },
  ],
})
```

Support's `seesAllRows` may be turned off, never on again beyond the kit's.

## 5. Add a role

Declare it once, in `packages/shared/src/units.ts`:

```ts
export const APP_ROLES = defineRoles({
  reviewer: { label: 'Reviewer', rank: 150, like: 'member', tone: 'info' },
  auditor: { label: 'Auditor', rank: 50, like: 'member', invite: false, unitGrantsAs: null },
})
```

The browser and the CLI read it from there (labels, badges, pickers, the request schemas), and the
server's matrix adds it in `apps/web/src/kit.ts`: `withAppRoles(kitRoles, contracts.roles)` gives
each added role a copy of its `like` role's cells. Change its cells after that call as you would any
role's:

```ts
roles = withCells(roles, 'reviewer', { KnowledgeFact: ['manage'] })
roles = withCells(roles, 'auditor', {
  Invitation: [], AgentRun: [], Conversation: [], Document: ['read'], File: ['read'], Trace: ['read'],
})
```

`withAppRoles` copies the base's cells as they are at that call: change a built-in role before it for
the added role to start from your change, after it for the added role to keep the kit's.

| Field | Meaning | Default |
|---|---|---|
| `label` | What people see | required |
| `rank` | Order only: display order, "accepting an invitation never lowers a membership", whether a domain grant raises the role. Below owner's 300; member is 100, admin 200 | required |
| `like` | `'member'` or `'admin'`: its starting cells, `seesAllRows`, `countsAsMember` and unit grants | required |
| `tone` | The badge colour: `primary`, `secondary`, `accent`, `info`, `warning`, `ghost` | `ghost` |
| `invite` | Invitations, role changes and access-request approvals may give it | `true` |
| `idp` | `OIDC_ROLE_MAP` (and an identity plugin) may map an issuer's role to it | `true` |
| `countsAsMember`, `seesAllRows` | As the properties above | its base's |
| `unitGrantsAs` | Which built-in role's grants it receives from each plugin and domain; `null` for none | its base |
| `confinedTo` | An outside party's role: the API path prefixes its session may reach (below) | not confined |

An added role is never `platform`, never holds more than `read` on `Tenant`, and is never `owner`:
who governs the organisation stays the owner's. Rank decides no authority. Who may give a role is
`manage Invitation` and `manage TenantMember` in the matrix, with the owner backstops below.

**Where it reaches.** Invitations and role changes, access requests, API keys, MCP, a run's
requester, the session, People, badges, Home's counts and the activity log all read the declared
roles. No migration: roles are stored as text.

**A role for an outside party: `confinedTo`.** A role given to someone outside the organisation (a
contractor who sees one shared surface) is shut by default, rather than opened route by route:

```ts
outsider: { label: 'Outsider', rank: 50, like: 'member', idp: false, countsAsMember: false,
  unitGrantsAs: null, confinedTo: ['/api/orders/shared', '/api/notifications'] },
```

Its session resolves only under those prefixes and on the session plumbing
(`CONFINED_ROLE_SESSION_PATHS`: `/auth/session`, `/auth/select-tenant`, `/auth/logout`,
`/api/invite`). Everywhere else — every other authed mount, the kit's routes, a route added later,
the CLI handoff, the OAuth consent, and `/ws` for an organisation where the person holds the role —
answers 403 `role_confined`, and an API key or an MCP token held in the role never resolves. A
global admin is never confined. No group's domain grant raises it. No unit's code acts for it,
even inside its prefixes: starting an agent run, a run's or a tool loop's requester and `memberCan`
answer the same 403. The prefixes are not a grant:
what the role may do there is still its cells and its units' grants. `buildRoleContracts` refuses an
empty list, a prefix that is not a path below `/api/` (whole segments, no `.` segment or trailing
`/`), and a confined role that is `like: 'admin'`, has `unitGrantsAs` other than `'member'` or
`null`, or ranks at `admin` (200) or above. `checkMatrix` refuses a confined role holding a cell
action the kit's `member` does not hold on that subject, or `seesAllRows`. Each prefix must sit
under an app unit's own `/api/<id>` or one of its outside mounts, or under one of the kit's
per-person routes, `CONFINABLE_KIT_PREFIXES` (`/api/notifications`, the inbox; `/api/me`, the
person's profile and preferences: each answers only the person's own rows) — never another kit
route such as `/api/keys`: the app's first request refuses it otherwise. Add a prefix here with a reason, never in
a router.

**The role a person joins with** in a single-tenant app is `member`; another role is the third
argument of `buildKitContracts`:
`buildKitContracts(CONTRACT_UNITS, APP_ROLES, { joinRole: 'reviewer' })`. The addresses in
`TENANT_ADMIN_EMAILS` join as `admin` instead, at their first verified sign-in only (`SETUP.md` 2.4c).

**A role that sees flags ahead of rollout.** The same argument's `aheadOfRollout` names the roles
whose members see a feature flag while it is `off`, at any rollout percentage and at an `off`
default: `{ aheadOfRollout: ['reviewer', 'owner', 'admin'] }`. A flag the deployment does not ship
(`environmentGated`, not in `FEATURES_ENABLED`) stays off, and an organisation's override still
decides. It is flags only: the role's cells, its domains and its grants are unchanged. `support`
may not be named. None by default (`CONCEPTS.md` §15).

**An identity provider.** Map an issuer's role to it in `OIDC_ROLE_MAP`, for example
`org_admin:admin,org_reviewer:reviewer,org_member:member` (`SETUP.md` 2.3c). A role with
`idp: false`, `owner`, `support` or a role the app does not declare is refused when the config
loads.

**Units.** A plugin's or domain's `grants` are keyed by role. An added role receives the grant of
its `unitGrantsAs` role, unless the unit names the added role itself, which an app domain may:
`grants: { reviewer: can => can('read', ORDER_SUBJECT) }`. A domain grant raises a person inside one
unit when the granted role (`member` or `admin`) ranks above theirs.

**Removing a role.** Give everyone who holds it another role first. A stored role the app no
longer declares compiles to an empty ability: that person can do nothing in the organisation, a
warning is logged once per isolate and a `member.role_unknown` activity row is written. The person
stays in People, where an owner gives them a role that exists.

**Renaming a built-in role on screen** ("Manager" for `admin`) is not configurable yet: the
built-in roles' labels are the kit's (see Known gaps).

## 6. What no matrix changes, and why

These hold whatever the matrix says. Most are checked at start; the rest are code.

- **The owner.** `owner` always manages `Tenant`, `TenantMember` and `Invitation`, on every record
  and every field, so an organisation can always be governed. Only an owner (or a global admin)
  assigns, removes or invites an owner, changes the slug or deletes the organisation, and the last
  owner is never removed or demoted. These are code checks under the matrix, so a matrix that gave an
  admin `manage Tenant` still could not make an owner.
- **Support.** The platform's visiting role is minted from `/admin` only, never assigned in an
  organisation, never an MCP client, and removed when its global-admin flag clears. The app may take
  its cells away (an organisation that does not want visiting staff reading content), never change
  or add one. Its `platform` and `countsAsMember` are fixed.
- **The global admin** is `manage all`, compiled in code before the matrix and never from it.
- **Tenant isolation.** No condition names the tenant, and a record of another tenant is refused
  before any rule is read. Every query filters by the request's tenant.
- **Platform subjects.** No tenant role holds `User`, `AccessRequest`, `FeatureFlag` or `all`
  (support's kit cell `access all` aside).
- **One's own things.** Conversations, notifications and a person's own MCP connections are
  filtered by the person's id for every role, admins included.
- **Feature flags and unit access** are configuration, not cells: `FEATURES_ENABLED` and the
  rollout state, and a unit's access mode and kill switch (Settings → Domains).
- **A plugin's or domain's subjects** are granted by the unit's `grants`. A cell on a non-core
  subject is refused.

## 7. What the kit refuses at start

A refused matrix fails the Worker at start, and every test file that imports the app, with the
list of every reason. Three errors, each listing every problem at once:

**`RoleDeclarationError`** ("The app's roles were refused"), when `units.ts` builds the contracts:

| Message | Cause |
|---|---|
| `"admin" is a built-in role's name` | an added role named `owner`, `admin`, `member`, `support` or `globalAdmin` |
| `"Bad" is not a role key (…)` | a key that is not a lower-case letter then letters, digits, `-`, `_` (32 at most) |
| `boss: rank 300 is not below owner's (300)` / `rank is a number` | a rank at or above owner's, or not a number |
| `x: like is "admin" or "member"` | any other base |
| `x: no label` | an empty label |
| `x: confinedTo lists at least one path prefix` / `x: confinedTo prefix "…" is not a path below /api/ (…)` / `x: a confined role is never an admin (…)` | an empty `confinedTo`, a prefix outside `/api/` (or with a trailing `/` or `.` segment), or a confined role `like: 'admin'`, with `unitGrantsAs` other than `member`/`null`, or ranked 200 or above |
| `x: unitGrantsAs is "admin", "member" or null, never …` | any other `unitGrantsAs`, `owner` included |
| `x on S: a confined role holds no admin cell (…)` / `x: a confined role never sees every row` (`checkMatrix`) | a confined role's cell beyond the kit member's on that subject, or `seesAllRows` |
| `confined roles refused: x: confinedTo prefix … is under no app unit's /api/<id> or outside mount, nor a kit per-person route (…)` (first request) | a confined prefix on a kit route other than `CONFINABLE_KIT_PREFIXES`, or on no unit |
| `joinRole "owner" is not a role a person may be given` | a join role that is not assignable and IdP-mappable |
| `aheadOfRollout names "x", which is not a role` / `…, the platform's visiting role` | a cohort role nobody declared, or `support` |

**`RoleMatrixInvariantError`** ("The role matrix (kit.roles) was refused"), when `kit.ts` builds
kit-core's unit (`checkMatrix`):

| Message | Cause |
|---|---|
| `built-in role "admin" is missing` | a matrix without one of the four |
| `role "guest" is not a built-in role and the app does not declare it (…)` | a role added to the matrix but not to `APP_ROLES` |
| `role "reviewer" is declared (APP_ROLES) but not in the matrix (withAppRoles)` | a declared role the matrix lacks |
| `"globalAdmin" is the platform flag, never a role of the matrix` | a `globalAdmin` key |
| `owner must manage Invitation` (`…, on every record and every field (…)` when conditioned) | owner's governance taken away or narrowed |
| `member may not hold User: only the platform reaches it` | a platform subject |
| `support on McpSettings: the platform's visiting role may lose a cell, never change or gain one (…)` | support widened or changed |
| `support: "platform" is fixed for a built-in role (…)` | `platform` or `countsAsMember` changed on a built-in role |
| `member: "seesAllRows" is true or false` | a property that is not a boolean |
| `reviewer: only the kit's support is the platform's role (…)` | an added role marked `platform` |
| `reviewer on Tenant: an added role reads the organisation at most (…)` | an added role given more than `read Tenant` |
| `reviewer: rank … is not below owner's` / `unitGrantsAs "…" is not a built-in role` | a hand-built matrix that bypassed the declaration |
| `member has a cell on "ExampleNote", which is not a core subject (…)` | a unit's subject in the matrix: write it in the unit's `grants` |
| `member on Tenant: "approve" is not an action` | an unknown action |
| `member on Document: "read" may not carry a condition (…)` | a condition outside the actions table in step 2 |
| `member on Document: "tenantId" is not a field Document declares (…)` | a condition on an undeclared field |
| `member on Group: Group declares no condition fields, so no condition may be written on it` | a condition on a subject with no fields |
| `member on AgentRun: agentKey uses $regex; a test is one of $eq, $ne, $in, $nin` | an operator the kit cannot translate to SQL |
| `… refers to actor.x, which is not an actor field` / `… compares with …, not a string, null or the actor` / `an empty condition (…)` | a condition naming anything but the person's id, a value that is not a string, or `{}` |
| `member on Document: a field rule is written on TenantMember only` | a field rule off the roster |
| `… a field rule holds "read" alone` / `a field rule carries no condition` / `"x" is not a roster field` | a malformed field rule |
| `member on TenantMember: every reader of the roster sees "name"` | a field rule hiding `userId`, `name` or `role` |
| `… a rule has no "x"` / `a rule names at least one action` / `a cell is a list of actions or a list of rules, not both` | a malformed rule |

`withCells` and `withProperties` throw the same error at once for a role the matrix does not hold
(`role "x" is not in the matrix`), and `withAppRoles` for a base the matrix lacks.

**The config** (`loadConfig`) refuses an `OIDC_ROLE_MAP` entry that maps to a role an issuer may
not be given, naming the roles it may.

## 8. What to run afterwards

| Run | What a failure means |
|---|---|
| `pnpm web roles:table`, then commit `docs/roles-table.md` | The table is your matrix as a document, so a change to who may do what shows in review. `packages/kit-testkit/checks/config/roles-table.test.ts` warns (`⚠ [kit-check] roles-table`; the kit repository fails) while the committed file is stale; `pnpm web roles:table --check` exits 2 then |
| `pnpm test api packages/kit-testkit/checks/api/roles-conformance.test.ts` | The roles conformance suite (`@testkit/conformance/roles`), over your matrix. Every expectation comes from the matrix itself, so it never needs editing. A failure names the invariant broken: R1 to R13 over the compiled abilities (owner governs, no platform subject, support only narrowed, no inverted rule, a condition never widens its cell, nothing conditional without a person, an unknown role gets nothing, the global admin manages all, the browser answers as the server, another tenant refused first, field rules), D1 to D3 over the database (list SQL agrees with the instance check, only an owner makes an owner and the last owner stays, each role reads only its own roster). `checkMatrix` refuses most of these first, so a failure here means a matrix reached the app past the check, or a change to the kit's own code (an app edit to a kit file): treat it as a security bug |
| `pnpm gate` | The rest. The kit packages' tests run under the kit's default cells by rule, so they pass whatever your matrix says. The scaffold's tests ask the matrix for the role that may or may not act (`roleThatCan`), so they follow yours. A failure is in a test that names a role whose cells you changed: your own domain's or plugin's tests, which should follow your matrix the same way |

Then test what you changed through your own routes: a member refused what you took away, a role
given what you added.

## 9. Plugins and roles

A plugin never changes the matrix. It reads it:

- its `grants` run after the matrix, on its own subjects, keyed by role (an added role gets its
  `unitGrantsAs` role's entry);
- `ctx.can(action, subject)` and `memberCan` compile the app's matrix;
- `ctx.role` is the role held; `ctx.isAdmin` is `seesAllRows` on the tenant role, and
  `ctx.unitRole` / `ctx.isUnitAdmin` the same inside the plugin's unit (raised by a domain grant).

What a plugin cannot do: take a permission from a built-in role (it would change what every role
may do merely by being installed), or offer a role. A grant on a subject outside the plugin's own
is logged at start (`[roles] unit "<id>" grants …`), not yet refused.

## Known gaps

- **A plugin cannot offer a role.** Only the app declares roles (`APP_ROLES`).
- **Plugins that read role names.** A plugin that compares the built-in role names ignores an
  added role there: some published plugins count only owners, admins and members, pick a recipient
  by the name `owner`, or derive an audience from `isAdmin`; the vendored example plugin's SSO
  route accepts only `admin | member`. None fails with an added role.
- **The built-in roles' labels and tones are fixed.** An app that says "Manager" for `admin`
  declares no label for it; changing one is a local edit of `BUILT_IN_ROLE_CONTRACTS`
  (`@rocketflare/kit-contracts/registry/roles`), and the login page's dev-account buttons still read the
  deprecated `roleLabel`.
- **Conditions** are limited to the three subjects in step 2, and to the person's id. "A member
  sees only their own documents" is not expressible: document reads are the visibility predicate.
- **No cell on a unit's subject.** A plugin's or domain's nouns are only its own `grants`; the app
  cannot override a plugin's grant for one role.
- **Administer without reading** is not checked on the kit's admin pages (Settings → Domains, AI,
  agent models, usage, prompts, MCP, groups, activity, Home's admin parts, the run inspector) nor on
  plugin pages, which read `ctx.isAdmin`.
- **The kit's route conformance suites assume the default member** and run pinned to the kit's
  cells, so they do not check your routes under your matrix.
- **A kit release that adds a subject** gives it to every role by the kit's default, including a
  role you narrowed or added: the "fail closed for a changed role" upgrade rule is not built. Read
  each release's notes for new subjects.
- **Per-tenant roles** (edited by an organisation's admins at run time) do not exist; the matrix is
  the app's, the same for every organisation.
- **Unit grants outside their own subjects** are logged, not refused.
