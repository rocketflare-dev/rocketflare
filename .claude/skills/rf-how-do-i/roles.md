# Changing what roles can do

What each role may do is app data, in two app files: the **role matrix** in `apps/web/src/kit.ts`, and the app's own
roles in `packages/shared/src/units.ts`. Never edit a kit file or a kit test for it. `docs/roles-table.md` shows
what the matrix says today.

## The words

- **Role**: what a membership holds. Four are built in: `owner`, `admin`, `member`, and `support` (platform staff
  visiting from `/admin`). The **global admin** is a flag on the user, not a role
- **Subject**: a noun a permission is about (`Document`, `AgentRun`). The matrix covers the **core subjects**
  (`CORE_SUBJECTS` in `@rocketflare/kit-contracts/registry/permissions`). A domain's or plugin's own subjects are
  granted by its `grants`
- **Action**: `create`, `read`, `update`, `delete`, `access` (features), or `manage` (all of them)
- **Cell**: what one role holds on one subject: a list of actions (`['create', 'read']`), or a list of rules
  (`{ actions, when?, fields? }`)

Every door reads the same matrix: the browser, API keys, the CLI, MCP, and an agent run through the person who asked
for it.

## 1. Replace a cell

In `apps/web/src/kit.ts`, change `const roles` to `let roles` and add lines below it:

```ts
import { kitRoles, withAppRoles, withCells } from '@rocketflare/kit-core/permissions/roles'

let roles = withAppRoles(kitRoles, contracts.roles)
// A member who sees no invitations and no groups, and reads documents without adding any.
roles = withCells(roles, 'member', { Invitation: [], Group: [], Document: ['read'] })
```

`[]` takes the subject away. Cells you do not name stay. **A cell is replaced whole**: `Document: ['read']` also drops
the member's rule for their own documents. There is no `cannot`: a narrower role is a cell with fewer actions.

## 2. Add a condition

`when` limits a rule to the records it matches.

| Subject | Fields | Actions it may limit |
|---|---|---|
| `AgentRun` | `agentKey`, `requestedByUserId`, `domain` | every action |
| `Document` | `ownerUserId` | `update`, `delete` |
| `File` | `ownerUserId` | `update`, `delete` |
| `Integration` | `integrationId` | every action |
| `IntegrationConnection` | `integrationId`, `ownerType`, `ownerUserId` | every action |

A test is a string, `null`, `actorRef('userId')` (the person asking), or one of `$eq`, `$ne`, `$in`, `$nin`.

```ts
// `actorRef` comes from the same module.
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

Run lists filter by the same rules. With no person behind the work (a job, a cron), a rule naming `actorRef('userId')`
matches nothing.

**In your own code, check the record, not the subject**: `ability.can('delete', tenantInstance('Document', row,
auth.tenantId))` on the server, `can('delete', instanceOf('Document', doc))` in the UI. `can('delete', 'Document')`
answers yes when the role may delete *some* document.

Who may READ a document or file is not a condition: that is its visibility and groups. On any other subject, "only
their own" is a filter in the service.

**Integrations.** `Integration` is an organisation's installation of a vendor, `IntegrationConnection` an account
under it. Scope a role to one vendor with `integrationId`; the services, routes, screens and tools all ask the
ability on the row, so nothing else changes.

```ts
// A finance role that runs Xero and nothing else. `withAppRoles` first, as in section 5.
roles = withCells(roles, 'finance', {
  Integration: [{ actions: ['read', 'update'], when: { integrationId: 'xero' } }],
  IntegrationConnection: [{ actions: ['manage'], when: { integrationId: 'xero' } }],
})
```

An installation's own policy ("members may connect their own account") only narrows the matrix. Where the
role asks for a screen: `apps/web/src/ui/pages/integrations-guards.ts`.

## 3. Add a field rule

Only the roster has them: `read TenantMember` over named fields. `userId`, `name` and `role` are always among them; the
rest are `TENANT_MEMBER_FIELDS` in `@rocketflare/kit-contracts/registry/subjects`.

```ts
// A member's People page shows names, roles and pictures, no email or last sign-in.
roles = withCells(roles, 'member', {
  TenantMember: [{ actions: ['read'], fields: ['userId', 'name', 'role', 'avatarUrl'] }],
})
```

`GET /api/members` leaves the other fields out, and People draws only these columns.

## 4. Change a property

`withProperties(matrix, role, properties)`. On a built-in role only `seesAllRows` may change.

| Property | Meaning | True for |
|---|---|---|
| `seesAllRows` | sees restricted documents, runs and prompts, and units limited to groups. With an unconditional `update AgentRun` it also administers every run | owner, admin, support (which may only lose it) |
| `platform` | never assigned, counted, or an MCP client | support |
| `countsAsMember` | counted among the organisation's people | owner, admin, member |

An admin who runs the organisation without reading restricted content takes both changes:

```ts
roles = withProperties(roles, 'admin', { seesAllRows: false })
roles = withCells(roles, 'admin', {
  AgentRun: [
    { actions: ['create'] },
    { actions: ['manage'], when: { requestedByUserId: actorRef('userId') } },
  ],
})
```

## 5. Add a role

Declare it in `packages/shared/src/units.ts`. No migration.

```ts
export const APP_ROLES = defineRoles({
  reviewer: { label: 'Reviewer', rank: 150, like: 'member', tone: 'info' },
  auditor: { label: 'Auditor', rank: 50, like: 'member', invite: false, unitGrantsAs: null },
})
```

`withAppRoles(kitRoles, contracts.roles)` gives it a copy of its `like` role's cells, as they are at that call. Change
them after it:

```ts
roles = withCells(roles, 'reviewer', { KnowledgeFact: ['manage'] })
roles = withCells(roles, 'auditor', {
  Invitation: [], AgentRun: [], Conversation: [], Document: ['read'], File: ['read'], Trace: ['read'],
})
```

| Field | Meaning | Default |
|---|---|---|
| `label` | what people see | required |
| `rank` | order only, below owner's 300 (member 100, admin 200). It grants nothing | required |
| `like` | `'member'` or `'admin'`: where its cells and properties start | required |
| `tone` | badge colour: `primary`, `secondary`, `accent`, `info`, `warning`, `ghost` | `ghost` |
| `invite` | invitations, role changes and access approvals may give it | `true` |
| `idp` | an identity provider may map a role to it | `true` |
| `countsAsMember`, `seesAllRows` | as in step 4 | its base's |
| `unitGrantsAs` | whose `grants` it receives from each plugin and domain; `null` for none | its base |
| `confinedTo` | the only API path prefixes it may reach (below) | not confined |
| `external` | an outside person's role (below); it fixes most of the fields above | `false` |

Any other field, a misspelt one included, is refused.

**A role for an outside party: `confinedTo`.** Shut everywhere except the prefixes you name:

```ts
outsider: { label: 'Outsider', rank: 50, like: 'member', idp: false, countsAsMember: false,
  unitGrantsAs: null, confinedTo: ['/api/orders/shared', '/api/notifications'] },
```

- Every other route, present or future, answers 403 `role_confined`, and so do the CLI sign-in, OAuth consent and the
  websocket. An API key or MCP token held in the role never works, and it starts no agent run
- **The prefixes grant nothing**: what it may do there is still its cells and its units' grants. It may hold no more
  than the kit's `member` on any subject, and never `seesAllRows`
- A prefix sits under an app unit's `/api/<id>` or outside mount, or is `/api/notifications` or `/api/me`. Add one
  here with a reason, never in a router

**A role for an outside person who never uses this app: `external`.** A customer or a partner's staff, whose pages
are somewhere else (a plugin's portal):

```ts
partner: { label: 'Partner', rank: 50, like: 'member', external: true },
```

- It starts from no cell, not from `member`'s, and can be given none: it reads the organisation's name and brand.
  Its powers are the `grants` that name it in a domain or plugin
- On the app's own host it may sign in, switch organisation and sign out. Everything else answers 403
  `role_confined`, over a session, an API key, the CLI and an MCP token alike
- On a public site that declares `visitors` they are signed in by an emailed link, on that host alone, and see what
  the plugin's pages show them (`.claude/skills/rf-plugin/reference.md`, "Public site hosts")
- Nobody invites a person into it from the People page or changes a member to it. An admin may remove one, or change them to a staff role
- **`read ExternalMember`** decides who sees these people in `GET /api/members`: owners and admins, unless you change
  the cell. `?kind=staff` leaves them out for everybody: ask for it wherever a person picks a colleague. Your own
  queries on `tenant_users` say it with `staffOnly(ctx)` in the `where` (`@rocketflare/kit-sdk/auth`), and
  `isExternalRole(ctx, row.role)` tells one person apart. A service handed no context passes the app's contracts:
  `staffOnly(contracts)`, from `@rocketflare/shared/contracts`. **In an app with an external role the gate fails**
  on a query or a page's list that does neither in its own file; one that means everybody goes in
  `everyMemberQueries` (`apps/web/src/kit-checks.ts`), with why. Without the cell, a group
  leaves them out and the activity log does not name them, nor anyone who has left. Inviting an address that is
  already a member still answers 409 `already_member`, whoever asks
- **An identity provider never makes staff of one**: a sign-in, SCIM or an issuer's event leaves the membership as it
  is and logs it. Only an owner or an admin changes it, by hand
- **A global admin is not fenced.** The platform flag outranks any role, this one included: never set it on an
  outside person

**The role a person joins with** in a single-tenant app is `member`. To change it:
`buildKitContracts(CONTRACT_UNITS, APP_ROLES, { joinRole: 'reviewer' })`. Addresses in `TENANT_ADMIN_EMAILS` join as
`admin` at their first verified sign-in (`SETUP.md` 2.4c).

**Roles that see a feature flag while it is off**: `{ aheadOfRollout: ['reviewer', 'owner', 'admin'] }` in the same
argument. It does not reach a flag the deployment does not ship, and an organisation's override still decides.

**An identity provider's role** maps to it in `OIDC_ROLE_MAP`: `org_admin:admin,org_reviewer:reviewer` (`SETUP.md`
2.3c).

**A domain may name an added role** in its own `grants`: `grants: { reviewer: can => can('read', ORDER_SUBJECT) }`.

**Removing a role: first give everyone who holds it another one.** A person left in a role the app no longer declares
is treated as an external user, whatever the role was: 403 `role_confined`, and off the roster for everyone without
`read ExternalMember`. An owner or an admin gives them one that exists; an identity provider does so only for a
membership it wrote itself.

## 6. What no matrix changes

- **The owner** always manages `Tenant`, `TenantMember` and `Invitation`. Only an owner or a global admin makes, removes
  or invites an owner, changes the slug or deletes the organisation. The last owner is never removed or demoted
- **Invitations**: one is accepted only while its issuer could still issue it. Removing, demoting or blocking a person
  revokes what they could no longer issue
- **Support** may lose cells, never gain or change one. It is given only from `/admin`:
  entering an organisation there creates a real `support` membership, which goes when the global admin flag does
- **The global admin** may do everything, whatever role they hold in the organisation, a confined or external one included
- **An added role** holds at most `read` on `Tenant`, and is never `platform`
- **Tenant isolation**: a record of another organisation is refused before any rule is read
- **`User`, `AccessRequest` and `FeatureFlag`** belong to the platform, never to a tenant role
- **Conversations, notifications and MCP connections** are their person's, whatever the role
- **Feature flags, unit access and the kill switch** are settings, not cells

## 7. What is refused at start

A bad declaration or matrix stops the Worker, and every test that imports the app, with an error listing every reason at
once.

| Error | Where to look |
|---|---|
| `RoleDeclarationError` ("The app's roles were refused") | `APP_ROLES`, `joinRole` or `aheadOfRollout` in `packages/shared/src/units.ts` |
| `RoleMatrixInvariantError` ("The role matrix (kit.roles) was refused") | the `roles` lines in `apps/web/src/kit.ts` |
| `confined roles refused: …`, on the first request | a `confinedTo` prefix no app unit owns |
| `external roles refused: …`, on the first request | a domain or plugin whose `grants` give an external role one of the kit's subjects, or `all` |
| a config error naming `OIDC_ROLE_MAP` | a role an issuer may not give: `owner`, `support`, one with `idp: false`, or one not declared |

## 8. What to run afterwards

| Run | If it fails |
|---|---|
| `pnpm web roles:table`, then commit `docs/roles-table.md` | an app's gate only warns while the file is stale; `--check` exits 2 |
| `pnpm test api packages/kit-testkit/checks/api/roles-conformance.test.ts` | **treat it as a security bug.** Its expectations come from your matrix, so it never needs editing |
| `pnpm gate` | a test names a role whose cells you changed. Ask the matrix instead (`roleThatCan`, from `@testkit/integration`) |

Then test your own routes: a role refused what you took away, and one given what you added.

## 9. Plugins and roles

A plugin never changes the matrix.

- It may **offer** roles, which nobody can hold until you register them in `APP_ROLES`: `pnpm plugin add` prints the
  line, `pnpm plugin check` warns while it is missing. Change one by spreading it:
  `portal_member: { ...portalShared.roles.portal_member, label: 'Client' }`
- Its `grants` cover its own subjects, keyed by role. An added role gets its `unitGrantsAs` role's entry
- `ctx.can(action, subject)` and `memberCan` read the app's matrix: ask them, never compare a role's name
- `ctx.isAdmin` is `seesAllRows` on the person's role; `ctx.unitRole` and `ctx.isUnitAdmin` are the same inside the unit,
  where a domain grant may raise it

## Known gaps

- **Built-in labels are fixed.** Showing "Manager" for `admin` is an edit of `BUILT_IN_ROLE_CONTRACTS` in
  `packages/kit-contracts/src/registry/roles.ts`, and the dev sign-in buttons do not follow it
- **Some plugins compare role names**, and ignore an added role there
- **The app cannot override a plugin's grant** for one role
- **A plugin's grant on a subject that is not its own** is logged at start, not refused,
  unless it is one of the kit's subjects given to an external role
- **Taking `read Document` from a role** closes the documents pages and API to it, not the knowledge tools of chat,
  agents and MCP, which follow each document's visibility
- **`seesAllRows: false` on admin** does not narrow the kit's admin pages (Settings, activity, the run inspector) or a
  plugin's, which read `ctx.isAdmin`
- **The kit's route conformance suites** run under the kit's own cells, so they do not check your routes under yours
- **A kit release that adds a subject** gives it to every role by the kit's default, narrowed and added roles included.
  Read each release's notes
- **No per-organisation roles**: the matrix is the same for every organisation
