# Kit 1.0: narrowing a built-in role, and extensible tenant roles

Design only; nothing here is built. Written 2026-12-01 on `kit/roles-design` (cut from
`kit/1.0-phase-a`) for the owner to decide from. It covers two of the four extension points that
decision 26 takes into 1.0 (`hybrid-kit-1-0.md` §17, §18 "Spike 4"). Kit-only, like the rest of
this folder. The composition file is called `src/kit.ts` here (decision 25); on this branch it is
still `src/host.ts`.

## Recommendation

Make the tenant role matrix **app data**. `kit-core` exports the default matrix as data (one
**cell** per role and subject, see Terms) and a small builder; the app's composition file passes
the matrix it wants (`kit.roles`: the default, or the default with some cells replaced and some roles
added), and `buildAbility`, the one function every ability is made by today (session, API key, MCP,
agent run requester, plugin callback), compiles it. Narrowing replaces a cell; it never appends a
`cannot`, because CASL lets a later rule undo an earlier one and a `cannot` leaves `manage` intact
(measured, E1, E2). The owner-of-record rules and invitation authority that services write as code
today become CASL **conditions** on the subject instance, with list queries derived from the same
rules. Every check that reads a role by name becomes a CASL check or a named role property. A plugin
can never take a permission away from a built-in role, and its grants are confined to its own
subjects, which today they are not. A plugin may offer a role, and it takes effect only when the
app lists it. A startup check fails closed, with a named error, on any matrix that could lock owners
out, reach platform subjects, condition on a tenant, or widen the support role. Roles are already
stored as plain text with no constraint, so an added role needs no migration. Per-tenant roles
edited at run time stay out of 1.0. The data form keeps that door open.

## Decisions needed

1. **Where the matrix lives.** Recommended: app data in `src/kit.ts`, default from `kit-core`
   (option a below). Rejected: subtracting rules declared by units, per-tenant roles in the
   database, and a recorded patch.
2. **How a role is narrowed.** Recommended: replace the cell, never append `cannot`. The kit's own
   matrix and the app's emit no inverted rule.
3. **Conditions.** Recommended: adopt CASL conditions for owner-of-record and authority rules, on
   fields each subject declares. This reverses a written rule ("CASL conditions are used nowhere",
   `docs/CONCEPTS.md` §1, lines 64–65; `apps/web/src/permissions/CLAUDE.md` "Adding a subject").
   Group visibility stays a SQL predicate, never a condition.
4. **What a plugin may do.** Recommended: add rules on its own subjects only, enforced (today it is
   a comment). Never subtract from or widen a built-in role. It may offer a role that the app opts
   into. App domains get the same confinement: a core cell changes only in the app's matrix.
5. **New kit subjects in a later release.** Recommended: a role the app never changed follows the
   kit. A role the app changed or added is **fail-closed** for any cell the kit adds or changes
   after the version the app last reviewed. The upgrade report lists each such cell.
6. **Role ordering.** Recommended: no rank in any authority decision. Authority is a condition on
   the role being assigned. `rank` survives for display order, for "accepting an invitation never
   demotes", and for deciding whether a domain grant raises a role.
7. **Admin-level and support.** Recommended: replace `isAdminLevel` and every `'support'`
   comparison with role properties (`seesAllRows`, `platform`, `countsAsMember`) and CASL checks.
   The app may turn `seesAllRows` off for admin ("administer without reading", #280). The app may
   narrow support but never widen it, and global admin is never compiled from app data.
8. **Owner.** Recommended: `owner` stays a fixed kit key. Its governance cells (`manage Tenant`,
   `TenantMember`, `Invitation`) are invariant. Owner-only irreversible acts, the last-owner guard
   and "only an owner makes an owner" stay code, as a backstop under whatever the matrix says.
9. **Field-level reads.** Recommended: yes, CASL field rules, starting with the roster (`TenantMember`),
   applied by the service through `permittedFieldsOf`.
10. **Scope.** Recommended for 1.0: slices 1 to 5 below. Per-tenant roles and attribute rules on app
    records come later. The first shippable step that makes "a member who may only chat"
    expressible without a patch is slices 1 and 2.

## Terms

- **Subject**: a CASL noun (`Document`, `AgentRun`). **Action**: `manage | create | read | update
  | delete | access`; `manage` matches every action, including one added later (E21).
- **Role**: what a membership row holds (`tenant_users.role`). **Built-in role**: `owner`, `admin`,
  `member`, `support`. **Global admin** is a platform flag on the user, not a role.
- **Matrix**: per role, per subject, the rules that role holds. **Cell**: one role × one subject.
- **Condition**: a CASL query on the instance (`{ ownerUserId: <me> }`). **Field rule**: a rule
  limited to named fields. **Type-level check**: `can('delete', 'Document')` with no instance.
  **Instance check**: `can('delete', subject('Document', row))`.
- **Role property**: a named fact about a role that is not a CASL rule (it feeds SQL or lifecycle
  code): `seesAllRows`, `platform`, `countsAsMember`, `rank`, `unitGrantsAs`.
- **Narrowing** removes something a role could do; **widening** adds something.
- **Unit grant**: the per-role rules a plugin or domain declares (`grants`), run after the core
  matrix. **Domain grant**: a group's row in `domain_grants` raising a member to admin inside one
  unit (`docs/CONCEPTS.md` §20).
- **Reviewed role**: a role the app changed or added, stamped with the kit version it was written
  against (`reviewedAt`).
- **Invariant**: holds whatever the app's matrix says. **Policy**: the app may change it.

## Evidence

### How an ability is made today

One function, `buildAbility(ctx, units)` (`apps/web/src/permissions/abilities.ts` 157–181): the
role's grant function from the literal `rolePermissions` (94–136), then each unit's `grants` in unit
order (168–177), then feature `access` rules (179). It has exactly three callers, and every surface
reaches one of them:

| Caller | File | Serves |
|---|---|---|
| cookie session | `api/middleware/auth.ts` 171 | browser, and the UI through `packRules` |
| `tenantAuthContext` | `api/middleware/auth.ts` 277 | API keys (Bearer, so the CLI), MCP access tokens (`services/mcp/caller.ts` 156, `isGlobalAdmin: false`) |
| `memberGrant` | `api/services/member-ability.ts` 112 | agent run requesters (`runRequester`, 140–183), plugin public callbacks |

So one change to `buildAbility`'s input reaches every surface. That is the strongest fact in
this design's favour.

### The matrix is not the whole policy

The matrix says a member may `read` `ApiKey` and `ActivityEvent` (`MEMBER_READABLE = ['Tenant',
...ADMIN_MANAGED]`, `abilities.ts` 54). The services refuse anyway: `listApiKeys` asserts `manage
ApiKey` (`services/api-keys.ts` 61), and `listActivity` refuses a non-admin by role name (`services/activity.ts`
56, whose own comment says "although the role matrix lets them read ActivityEvent"). An app that
edits the matrix therefore does not control what it thinks it controls. The rest of the policy
lives in code after the assert:

### Rules written as code after the assert (`apps/web/src/api/services/**`)

| # | Rule | Where | Kind |
|---|---|---|---|
| 1 | Delete a document: its owner, or `delete Document` | `ai/documents.ts` 471 | owner of record |
| 2 | Retry a document: owner, or `manage Document` | `ai/documents.ts` 510 | owner of record |
| 3 | Change a document's visibility: owner, or `manage Document` | `ai/documents.ts` 553 | owner of record |
| 4 | Delete a file: uploader, or `delete File` | `ai/files.ts` 185 | owner of record |
| 5 | See, cancel, answer a run: requester, or admin in the run's unit | `agents/visibility.ts` 49–61, 67–79 (SQL), 103–106 | owner of record + admin level |
| 6 | Read a run's trace for feedback: admin, requester, or unit admin | `feedback.ts` 108–112, 272 | owner of record + admin level |
| 7 | Settle a knowledge review item: its reviewer, or `manage KnowledgeFact` | `knowledge/review.ts` 106–108, 131; list `knowledge/facts-read.ts` 446–462 | owner of record |
| 8 | Conversations: own only, admins included | `ai/conversations.ts` 99, 123 | own only (privacy) |
| 9 | Notifications: own only | `notifications.ts` 134 | own only (privacy) |
| 10 | Activity log: admin level only | `activity.ts` 56 | admin level by role name |
| 11 | Agent audit export: admin level only | `routes/agents-audit.ts` 31 | admin level by role name |
| 12 | Home spend and activity parts: admin level only | `home.ts` 154, 189 | admin level by role name |
| 13 | Tenant admin actions | `tenant-admin.ts` 81, 86 | admin / owner by role name |
| 14 | Prompt visibility: unit admin sees all | `prompt-visibility.ts` 30 | admin level (unit) |
| 15 | Unassigned asks: admins by name, `IN ('owner','admin')` | `agents/asks.ts` 202; `agents/hitl.ts` 81, 114 | role list in SQL |
| 16 | Invitation authority: owner needs owner; others owner or admin | `invitations.ts` 128–142; accept 649; notify `IN ('owner','admin')` 694 | rank + role names |
| 17 | Role change and removal: owner rows only by owner; last owner | `members.ts` 87, 139–148, 241–242 | owner by name (+ invariant) |
| 18 | Support rows are not edited or removed here | `members.ts` 132, 234 | support by name |
| 19 | MCP: support may not connect; owner and admin always may | `mcp/caller.ts` 141; `mcp/settings.ts` 110–111 | role names |
| 20 | AI readiness: `read AiConfig` | `ai/configs.ts` 212–215 | business choice (a chat-only member is refused) |
| 21 | Roster: every field to every reader | `members.ts` 49–70 (`lastLoginAt` 60) | business choice (no field rule) |
| 22 | Row-visibility bypass: owner, admin, support | `access-sql.ts` 83 via `middleware/permissions.ts` 61–65 | admin level by role name |
| 23 | Starting a run: type-level `create AgentRun` only | `agents/run-actions.ts` 132 | cannot see which agent |

Rows 1–7 are the ones spike 4 named ("owner rules in the documents service; who may read AI
readiness"). Rows 8 and 9 are privacy promises and stay code (see the invariant list).

### Roles read by name: the real size of "extensible roles"

Method: grep for the four role literals, `isAdminLevel`, `isOwnerLevel`, `ROLE_RANK`/`RANK`, the
role schemas and `role ===` across `apps/web/src`, `apps/cli/src` and `packages/shared/src`. That
gives 309 matching lines. With message roles (`'user' | 'assistant'`), agent `approvers: 'admin'`,
query-key roots, comments and the example plugin's tests removed, about 115 sites remain in roughly
50 files. Tests are separate: 209 test files name a role.

| Class | Sites | Examples | After this design |
|---|---|---|---|
| "At least admin" | 28 | `isAdminLevel` def + 21 callers; `asks.ts` 202, `mcp/settings.ts` 111, `plugins/api/ai.ts` 219 by name; SQL `IN ('owner','admin')` `hitl.ts` 81, `invitations.ts` 694 | 0 by name: CASL checks (10), `seesAllRows` (8), a derived unit-admin test (8), role lists from the matrix for SQL (2) |
| Owner-level | 15 | `isOwnerLevel`, `guardOwner`, `members.ts` 139–148, 241, `invitations.ts` 129–141, 635, owner counts `members.ts` 87, `tenant-helpers.ts` 107 | 5: the fixed key `owner` in `isOwnerLevel` and the three owner-count/creation invariants. Assignment authority moves to conditions, with `isOwnerLevel` kept as the backstop |
| Support | 10 | `mcp/caller.ts` 141, `members.ts` 132/192/234, `home.ts` 119/211, `NON_MEMBER_ROLES`, `idp-tenancy.ts` 333/431 | 2 (minting and clearing in `admin.ts`, the platform's own role); the rest read `platform` / `countsAsMember` |
| Rank / order | 5 | `ROLE_RANK` `invitations.ts` 54, 649; `RANK` `permissions/domains.ts` 26, 40; `ROLE_ORDER` `HomeTeam.tsx` 21 | 0: the registry's `rank` |
| Assignment defaults | 6 | creator becomes `owner` (`auth.ts` 316, 344; `tenant-admin.ts` 250; `admin.ts` 165; `tenant-helpers.ts` 147); single-tenant join as `member` (`auth.ts` 328) | 5 stay (owner is fixed); the join role becomes a registry default |
| IdP role map | 8 | `config.ts` 349–355; `plugins/api/identity.ts` 269, 429; `shared/idp.ts` 36; the example SSO plugin; `idp-tenancy.ts` 347, 751 | 0: roles with `assignable.idp` |
| Contracts and storage enums | 16 | `tenants.ts` 10, 13, 30–43; `kit/permissions.ts` 105–107; `domain-grants.ts` 25; `db/schema/tenant-users.ts` 25; `team-invitations.ts` 17 | built from the registry |
| UI | about 30 in 19 files | `useNavGuard.ts` 43, 71; `InviteModal.tsx` 40–41; `People.tsx` 71–85; `General.tsx` 59, 181; `RoleBadge.tsx`; `HomeTeam.tsx` 21; `activity-words.ts` 54, 63; `usePermissions.ts` 23–25; `DocumentsPage.tsx` 522 | registry labels and tones; ability checks with instances |
| Fixtures in source | 2 | stub requesters `role: 'owner'` in `agents/inventory.ts` 190, `ai/tools/egress.ts` 120 | unchanged (they need any admin-level requester) |
| Seeds | 16 lines | `apps/web/scripts/seed*.ts` | registry-aware seed helpers |

So the honest size is about 115 source sites, of which about 105 stop reading a role name. The 10
that remain all name `owner` or `support`, the two roles whose meaning is fixed.

### Storage

`tenant_users.role` and `team_invitations.role` are `text NOT NULL DEFAULT 'member'`
(`migrations/0000_cute_violations.sql` 86, 120). The TypeScript enum is type-only (`text('role', {
enum: MEMBERSHIP_ROLES })`, `db/schema/tenant-users.ts` 37), and no CHECK constraint, Postgres enum
or RLS policy mentions a role. The only index is `(tenant_id, role)` (`0000` line 200).
`domain_grants.role` is plain text too (`0039_kit-domain-grants.sql` 5). The schema comment already
says why: "Stored as text with a TypeScript enum (not a pg enum) so adding a role is a code change"
(`tenant-users.ts`, kit 0.51.4). One copy's added role confirms it: `db:generate` reported no
schema change.

### What real apps changed

All nine private copies, read-only, at kit 0.51.4: every kit file compared with the kit's, with the
rename undone (`/tmp`, not committed). Three copies carry most of the permission edits. Generically:

| Need | Copies |
|---|---|
| A member who may only chat: the kit's admin-shaped reads removed (invitations, keys, activity, AI settings, prompts, groups) | 2 |
| A member may start, see and answer only listed agents | 2 |
| A member reads documents but adds none; owning a document written on their behalf does not let them delete or re-share it | 1 (the other closed documents entirely) |
| A member's roster without last sign-in, inviter and groups | 1 |
| "Will chat answer?" readable by anyone who may chat, without reading AI settings | 1 |
| An extra member-equivalent role (an early-access cohort; its other half, running ahead of a rollout, is seam 5) | 1 |
| An extra read-only role below member, whose screens units grant, raisable by a domain grant | 1 |
| The app's own nouns written into the core matrix (a unit's `grants` already covers this) | 3 |
| The role a person joins a single-tenant app with, from a configured address list | 1 |
| Its own copy of the kit's matrix test, rewritten | 4 |

How they did it: one copy narrowed `MEMBER_READABLE`, added a conditional `AgentRun` rule with
`as never` (string subjects type a condition as `never`, T1), made the members route pass
`full: can(manage TenantMember)`, split the readiness route, and made the own-document path also
need `create Document`. Another kept a set of startable agent keys and checked it by role in the
agents route. A third added a role below member to five enums and two rank tables. In the busiest
copy, 22 kit test files changed because of the narrowed member and 4 because of the added role.
That agrees with spike 4's "about 21" and "6".

### Prior art in the product family

Rocketpod (`~/work/rocketpod`, read-only) has the same matrix: `rolePermissions`, additive unit
grants, `isAdminLevel` by name, and no domain grants. Nothing there to borrow or reconcile.

### CASL behaviour, measured

CASL 7.1.1 (`apps/web/package.json` 62). Prototype in `apps/web/scratch-roles-prototype/` (see the
last section). E = runtime check, T = type check, Q = list-query check. Each passed.

| # | Observed |
|---|---|
| E1 | `can manage Document` then `cannot create Document`: create is false, read true, and **`can('manage', 'Document')` stays true**, so a service asserting `manage` (`documents.ts` 510, 553) still passes |
| E2 | A `can` after a `cannot` wins: order decides |
| E3 | A conditional `can` answers **true** to a type-level check; the instance decides; an untagged plain object matches nothing (fails closed) |
| E4 | An inverted conditional rule is ignored by a type-level check |
| E5 | Field rules: type-level `read` true, a withheld field false, `permittedFieldsOf` lists the rest |
| E6 | `packRules`/`unpackRules` carry conditions and fields to the browser intact |
| E7 | A trailing `cannot` narrows even `manage all` |
| E8 | The default as data compiles to today's answers for the cells modelled, and passes the startup check |
| E9 | Owner of record as a condition: own delete yes, another's no, admin any |
| E10 | Invitation authority `{ role: { $nin: ['owner'] } }` covers an added role with no code |
| E11 | A member who may only chat, as cells: no inverted rule, `manage Document` false (unlike E1) |
| E12 | The run requester's ability comes from the same function, so the narrowing follows the agent |
| E13 | A plugin grant on a subject not its own: refused at startup, dropped at run time |
| E14 | The app's cell on a plugin's subject beats the plugin's grant for that role |
| E15 | One named error lists every violation: owner locked out, platform subject reached, tenant in a condition, support widened |
| E16 | A subject the kit adds after the app reviewed member is denied to member and reported; a role "like member" inherits the denial |
| E17 | The SQL role lists (`IN ('owner','admin')`) derive from the matrix and grow with an added role |
| E18 | An unknown stored role builds the empty ability |
| E19 | A domain grant still runs a unit on the raised role, never the core cells |
| E20 | Today, a unit's grant can grant a core subject (`tests/config/units-grants.test.ts` 40–49, 65–68 assert it) |
| E21 | `manage` covers an action invented later; an explicit action list does not |
| E22 | An added role takes units' grants as the role it is "like", or none |
| T1 | Today's string-only subjects (`kit/permissions.ts` 100–102) type every condition as `never` |
| T2 | Subjects declared with their condition fields type conditions, and reject an undeclared field (`tenantId`) |
| T3 | A `roles` key on `KitRegistry` gives a role union that flows into tables and calls; a table missing the added role and an unregistered role are both errors |
| T4 | With nothing registered, the union is the kit's four |
| Q1–Q4 | `rulesToAST` turns the member's `read AgentRun` into `agent_key IN (…) AND requested_by_user_id = …`; unconditional is an empty `and`; no rule is `null`; the SQL and `can()` agree on every fixture row |

Two of these change the design. E1 and E2 rule out "narrowing by `cannot`". E3 and E4 mean that
**every check that could meet a conditional rule must pass the instance**: a type-level check would
let a member start any agent once their `create AgentRun` rule carries a condition. The UI has the
same trap (`DocumentsPage.tsx` 522: `canDeleteAny = can('delete', 'Document')` becomes true for a
member with an own-document rule).

## Design

### Where the matrix lives

**Options.**

- **(a) The matrix as app data.** `kit-core` exports `kitRoles` (the default matrix as data:
  cells, role properties, and each cell's kit-version history) and a builder. The app's
  `src/kit.ts` passes `roles: kitRoles` or a changed copy. Recommended.
- **(b) Units declare `cannot` rules or restrictions that subtract.** Rejected: rule order decides
  (E2), `manage` survives a `cannot` (E1), an inverted conditional rule is invisible to type-level
  checks (E4), and it would let an installed plugin change what every role may do, which the kit has
  refused since D31 (`abilities.ts` 162–167).
- **(c) Per-tenant role definitions in the database, edited by tenant admins.** Rejected for 1.0:
  every request would read and validate a rule set, a tenant admin could lock their own owners
  out at run time with no gate in the way, the startup check could not run, and the UI and tests
  would face an open world. The data form in (a) serialises, so (c) can be built on it later.
- **(d) Leave it sealed; an app records a patch on `kit-core`.** Rejected: a standing patch on the
  most security-relevant package of the busiest app, re-applied on every upgrade, which is what
  decision 26 exists to avoid.

**Shape (sketch, not an API commitment):**

```ts
// src/kit.ts — the app's composition file
import { kitRoles, onlyAgents, none } from '@rocketflare/kit-core/roles'

export const kit = {
  units: …,
  roles: kitRoles
    .change('member', {
      reviewedAt: '1.0.0',
      cells: {
        Invitation: none, ApiKey: none, ActivityEvent: none, AiConfig: none, Prompt: none,
        Group: none,
        Document: ['read'],
        TenantMember: [{ actions: ['read'], fields: ['userId', 'name', 'email', 'avatarUrl', 'role'] }],
        AgentRun: onlyAgents(['<listed agent>']),
      },
    })
    .add('earlyAccess', { like: 'member', reviewedAt: '1.0.0' }),
} satisfies KitComposition
```

`kit.roles` meets the composition file's four-part rule for a field (`src/host.ts` header): only
the app makes the choice, the auth middleware, member ability, MCP caller and testkit all read
it, it is not per invocation, and it cannot be derived from `units`.

**Who may narrow.**

| Who | Narrow a built-in role | Widen beyond own subjects | Add a role |
|---|---|---|---|
| The app, at build time (`src/kit.ts`) | yes | yes, within the invariants | yes |
| An app domain (`grants`) | no | no (own subjects only) | no |
| A plugin (`grants`) | no | no (own subjects only, enforced) | offers one; the app opts in |
| A tenant admin, at run time | no (groups, domain grants and unit access modes, as today) | no | no |

Should an installed plugin ever be able to take a permission from a built-in role? No. A plugin is
installed into many apps, and the people who install it don't read its grants. A narrowing it ships
changes what every member of every tenant may do, silently, which is the reason `abilities.ts`
gives for additive grants. A plugin that needs a narrower role ships a role and says so in its
install plan. Widening beyond its own subjects is worse: today a unit's `grants` receive the full
`can` and nothing filters the subject (E20). A plugin could grant `manage ApiKey` to members. No
published plugin does: every catalogue and commercial plugin grants only its own subjects, as
checked across `rocketflare-plugins` and `rocketflare-commercial-plugins`. The one offender is the
kit's own test fixture. App domains get the same rule. With domain grants, a domain whose `admin`
grant names a core subject turns "admin of this domain" into tenant-wide power on that subject
(E20 is exactly that), which nobody granting the domain would expect.

**Order and determinism.** The compiled rule list is fixed: the role's core cells in
`CORE_SUBJECTS` order, then the app's cells on unit subjects, then each unit's grants in
`kit.units` order (kit units first). Each grant runs on the role in that unit, confined to the
unit's subjects, and skips any subject where the app wrote a cell for that role (E14). Feature
`access` rules come last. With no `cannot` emitted for the matrix, the order changes nothing a
check answers. A unit may still use `cannot` inside its own subjects. Its effect stays inside that
unit, and the conformance test lists it.

**Global admin and support.** Global admin is `manage all`, compiled before and apart from the
matrix. App data never reaches it, so the E7 hazard cannot arise. Support is the platform's
visiting role: the app may remove its cells (an app that does not want visiting staff reading
content), never change them otherwise. The check is structural (each support cell either empty or
exactly the kit's), because a type-level comparison cannot see a dropped condition. The first
prototype of this check missed exactly that case. Support keeps `seesAllRows` by default, and the
app may turn it off.

### Invariants, and how they are enforced

**Never expressible as app data** (the code holds them whatever the matrix says):

1. **Tenant isolation.** Every query filters by the auth context's `tenantId`, and RLS backs it. A
   condition may not name `tenantId` or any field the subject does not declare (startup check, E15;
   type error, T2).
2. **Cross-tenant reach** only through the global-admin flag. No tenant role may hold `all`,
   `User`, `AccessRequest` or `FeatureFlag` (startup check, E15).
3. **Secrets.** Credentials are never on an instance or in a field list; `hasCredential` stays.
   `read AiConfig` with every field still returns no key.
4. **Privacy of one's own things.** Conversations, notifications and a person's own MCP connections
   are filtered by the actor's id in code for every role (rows 8 and 9 above).
5. **Owner.** The key `owner` exists, holds `manage` on `Tenant`, `TenantMember` and `Invitation`
   with no condition, and only an owner (or a global admin) assigns, demotes or removes an owner.
   That last rule is checked in code even if the matrix would allow it. The last-owner guard and
   the owned-tenant ceiling stay code. Ownerless tenants under IdP-managed tenancy remain allowed
   (`docs/CONCEPTS.md` §1, line 312); a global admin is the way back.
6. **Support** is minted only by the platform, never assigned, refused as an MCP client, and
   removed when the global-admin flag clears.
7. **Feature flags are configuration**, never gated through CASL `access` (unchanged).
8. **The unit kill switch and access mode** (`AuthContext.domains`) are not the ability, and no cell
   overrides them.
9. **An unknown stored role** builds the empty ability (E18) and logs once per isolate.
10. **Unit grants stay inside the unit's own subjects** (startup check, E13).

**Policy** (the app may change it): every cell of `admin`, `member` and added roles; `owner`'s cells
outside the three governance subjects; every role's `seesAllRows`; support's cells, by removal only;
owner-of-record conditions; field rules; invitation authority below owner; which agents a role may
start; who reads AI readiness; labels, ranks and tones; which roles invitations, IdP maps and the API
may assign.

**Enforcement.** `checkMatrix(kit.roles, kitRoles, kit.units)` runs once per isolate, where
`loadConfig` runs (and in a conformance test, so the gate fails before a deploy can). It throws
`RoleMatrixInvariantError` listing every violation (E15), and `UnitGrantScopeError` names the unit
and subject (E13). At run time, a rule outside a unit's subjects is dropped rather than thrown, so
one bad plugin cannot 500 every request if the startup check was skipped.

### Making the hard-coded rules matrix-driven

Each kind, before and after. The pattern: the rule becomes a **condition in the cell**, the service
asserts on the **instance**, and a list derives its WHERE clause from the same rules (Q1–Q4). A
second assert is used only where the rule is an invariant.

**Owner of record** (rows 1–4, 7):

```ts
// before — ai/documents.ts 471
assertCan(auth.ability, 'read', 'Document')
const row = await findVisibleDocument(db, accessScopeOf(auth), id)
if (row.ownerUserId !== auth.user.id && !auth.ability.can('delete', 'Document')) throw …

// after
const row = await findVisibleDocument(db, accessScopeOf(auth), id)          // visibility: SQL, unchanged
assertCan(auth.ability, 'delete', subject('Document', row))                  // the cell decides
// kit default member cell: [{ actions: ['create', 'read'] },
//                          { actions: ['update', 'delete'], when: a => ({ ownerUserId: a.userId }) }]
```

The app that wanted "own documents only if you may add documents" simply drops the second rule.

**Requester and admin on runs** (rows 5, 6, 15, 23): the member cell becomes `create` (with an
optional `agentKey` condition) plus `read`/`update` when `{ requestedByUserId: <me> }`. Admin holds
it unconditionally. `startRun` asserts `create` on `subject('AgentRun', { agentKey, domain })`; the
run list ANDs `rulesToAST(ability, 'read', 'AgentRun')` with the tenant predicate and the
group-visibility predicate, and both of those stay code. "Admin in this unit" (domain grants) stays
a unit-role fact, now derived without names: the role the person runs as in the unit is one the
matrix lets `update AgentRun` unconditionally (`rolesThatCan`, E17).

**Admin-only reads** (rows 10–13): each becomes a CASL check on what is read: `read ActivityEvent`,
`read` on an audit subject (the agent audit record gets its own subject), `manage AiConfig` for
spend. The default cells make them owner/admin/support, as today. This also makes the matrix
truthful: the member's `read ApiKey` and `read ActivityEvent` cells go, matching what the services
already enforce.

**Authority over roles** (rows 16–18): conditions on the role being assigned. Invitation: admin
`create` when `{ role: { $nin: ['owner'] } }`. Role change: admin `update` on
`subject('TenantMember', { role: target.role, nextRole })` when neither is `owner` (E10). Accept
re-checks the issuer by building the issuer's ability (`memberAbility`) and asking the same
question. `roleMayIssue`, `rolesNotIssuableBy` and `ROLE_RANK` go. The owner backstop (invariant
5) stays.

**SQL role lists** (`hitl.ts` 81, `invitations.ts` 694): `rolesThatCan(kit.roles, 'manage',
'TenantMember')` without platform roles, computed once at startup and passed as `IN (…)` (E17).

**Business choices** (rows 20, 21): readiness splits into a chat half that any `create
Conversation` holder may read and the full shape for `read AiConfig`. The roster applies
`permittedFieldsOf(ability, 'read', 'TenantMember')` to each row (E5). The contract marks those
fields optional (absent, not null, as the copy that needed it decided).

**Row-visibility bypass** (row 22): `seesAllRows`, a role property, read by `accessScopeOf` and
unit opening. It is a SQL posture, not a CASL rule, and it should stay one (`.claude/rules/api.md`
"Row VISIBILITY is a predicate too").

**What the kit must add for this.** An actor (`userId`, `groupIds`) in `AbilityContext`, so
conditions can name "me". Subject types that carry their condition fields, so conditions type
(T1, T2). An `assertCan` that requires an instance for a subject that declares condition fields,
which is a compile-time guard against the E3 trap; the UI's `can` gets the same overload plus an
`isUnconditional` helper for "may do this to any row". A rules-to-SQL interpreter with a column map
per subject, refusing any operator it does not know (Q1–Q4). And a field-projection helper.

### Extensible roles

**Declaring one.** A role has two halves, like a unit:

- **Contract half** (the app's `packages/shared`, the browser needs it): key, label, tone (badge
  colour), `rank`, `assignable: { invite, idp, api }`, `platform`, `countsAsMember`. It is built
  with a `kit-contracts` builder that unions the kit's four with the app's, and registered once:
  `declare module './kit/registry' { interface KitRegistry { roles: typeof APP_ROLES } }`. That is
  the same pattern as `units` (`packages/shared/src/kit/registry.ts` 42–47). It fits (T3, T4): the
  kit's generic code sees `RegisteredRole`, the kit's four with nothing registered and the app's
  union in the app. `tenantRoleSchema` and `membershipRoleSchema` become builder outputs (a refined
  string, like `agentKeySchema`, because the set is the app's). A table keyed by roles
  (`Record<RegisteredRole, …>`) then fails to compile when an app adds a role and the table
  doesn't name it. That is how the kit's own code is kept from switching on role names: it takes
  tables, never `switch` (`packages/shared/CLAUDE.md` "Generic code never switches exhaustively").
- **Server half** (`src/kit.ts`): `kitRoles.add(key, { like?, cells?, seesAllRows?, unitGrantsAs?,
  reviewedAt })`. `like` copies another role's effective cells and posture (E16, E22). The startup
  check asserts the two halves name the same keys.

**Rank.** A total order is wrong for authority: an added role below member and one beside admin
are not comparable to every other role in any useful way, and "who may invite whom" is a relation,
not a ladder. Authority is the role condition above. `rank` remains for three things that really
are an order: display (badges, pickers, home counts), "accepting an invitation never demotes an
existing membership" (`invitations.ts` 649), and whether a domain grant (`member` or `admin`,
built-in only) raises a person's role in a unit (`domains.ts` 26–40; the copy with a role below
member gave it rank −1 for exactly this).

**Units and an added role.** A plugin's grants are keyed by the kit's role names, so an added role
says which built-in role's unit grants it receives: `unitGrantsAs: 'member'` (the default for
`like: 'member'`) or `null`, when the app writes the unit cells itself (E22). A unit may still key a
grant by an added role's name if the unit knows the role (an app domain, or a plugin that offered
the role).

**Assignment.** Invitation, role change and access-request approval accept any role with
`assignable.invite`, subject to the authority conditions. The IdP role map (`OIDC_ROLE_MAP`)
accepts any role with `assignable.idp` (never `owner`, never a platform role). That is today's rule
generalised, so the config schema builder takes the role list. API: the same as invitation. The
single-tenant join role becomes a registry default (`joinRole: 'member'`). Assigning a role
per email address is not in this design.

**UI.** `RoleBadge` reads the tone. Pickers list `assignable.invite` roles the viewer may assign
(`can('create', subject('Invitation', { role }))`, which works in the browser, E6). The `'admin'`
nav guard becomes an ability guard (`manage TenantMember`), and home counts iterate the registry
with `countsAsMember`. `HomeTeam`, `activity-words`, `dev-accounts` and `ApproveRequestModal` read
labels from the registry.

**Database.** Nothing changes: `role` is text, no constraint, no RLS mention. A CHECK constraint
cannot be added because table definitions are byte-identical across apps and the role list is
the app's. Validation is at write (the registry's zod schema) and at read (unknown → empty
ability). **Removing** a role is the only data step: the app migrates the rows first, and a
conformance test against the app's database refuses a stored role the registry lacks. **Replant:** a
copy that added a role by editing enums already has rows holding the key. It declares the same key
in its registry and drops the enum edits. No data migration.

**A plugin-offered role** (the governed-workspace `guest` of #280 and #288, "tenants are
tenants"). The plugin exports a role definition from its contracts. `plugin add` prints "this
plugin offers role `guest`; add it to `APP_ROLES` and `kit.roles` to use it". Nothing is
registered until the app does so, because a role is stored in rows that outlive the plugin and is
shown to every tenant admin.

### The surfaces beyond sessions

| Surface | How it builds its ability | With a changed matrix and an added role |
|---|---|---|
| Browser session | `buildAbility` (`auth.ts` 171) | the app's matrix; `packRules` ships conditions and fields to the UI (E6) |
| API key, CLI | `tenantAuthContext` (`auth.ts` 277) on the key creator's role; scopes on top (`apiKeyScopesAllow`) | same matrix; an added role works with no change |
| MCP client | `resolveMcpMember` → `tenantAuthContext` with `isGlobalAdmin: false` (`mcp/caller.ts` 115–167) | same; `role === 'support'` → `platform`; `mayConnect`'s "owner and admin always" → holders of `manage McpSettings` |
| Agent run requester | `runRequester` → `memberGrant` → `buildAbility` (`member-ability.ts` 112, 140–183); `bypass: false` always | **a narrowed member's agent is narrowed** (E12). The tools' `AbilityCheck` must take an instance, or a tool starting a child run would pass a conditional `create AgentRun` at type level (E3). `ToolRequester.isAdmin` becomes "may manage `TenantMember`" |
| Plugin callback | `memberAbility` | same |
| Support | a real `support` membership, compiled from the matrix | the app may only remove cells; `seesAllRows` default on |
| Global admin | `manage all` before the matrix | never touched by app data |

The kit's existing rule ("one assembly, so no credential can drift", `auth.ts` 252–254) is what
makes this table short. The design keeps every surface on that one function.

### Tests (#290)

In 1.0, a sealed package's tests never run in an app (§12). Permission tests split three ways:

- **Conformance** (ship with the kit, run in every app, hold for any matrix): `checkMatrix` passes
  on `kit.roles` (owner governance, platform subjects, unit confinement, condition fields, support
  only narrowed); the registry and the server matrix name the same keys and every key has a label;
  platform roles are not assignable; an unknown stored role gets nothing; tenant isolation and RLS
  coverage (unchanged); the session, API-key, MCP and requester abilities agree for the same
  membership; for each subject with condition fields, the derived SQL and `can()` agree on generated
  rows for every registered role (Q4 at scale); no non-owner role can assign or remove an owner
  through the services (the backstop).
- **Default matrix** (kit-only, `tests/kit-only` or the package's own tests): today's cell-by-cell
  `tests/config/permissions.test.ts`, and every kit test that assumes a member may start any agent,
  add documents or read the roster in full.
- **The app's own**: a generated table of the app's matrix (`roles table` → a committed snapshot),
  so a change to a cell shows in review, plus its own route tests.

**The testkit** builds actors from the app's composed matrix by default: `requestCtx({ role })`
(`tests/kit/unit.ts` 120) and the fixture helpers compile through `kit.roles`, `{ matrix: kitRoles }`
asks for the default, and `registeredRoles()` lets a conformance test iterate every role. The
fixture helpers take `RegisteredRole`, not `MembershipRole`.

### Upgrades

When a later kit release adds a subject, an action, or changes a default cell:

- **A role the app never changed** follows the kit, as today. That is fail-open for the new subject,
  and it is what the app chose by leaving the role alone.
- **A changed or added role** (it has `reviewedAt`) is fail-closed: it holds the cell the kit had
  at `reviewedAt` and nothing the kit added since (E16). That needs each default cell to keep its
  history (`[{ since: '1.0.0', cell }, { since: '1.2.0', cell }]`). The prototype models only
  "added after", not "changed after".
- **An action added later** reaches every role whose cell says `manage` (E21) and no other. The
  report says so.
- **The upgrade report** gets a Roles section: per reviewed role, each kit cell added or changed
  since `reviewedAt`, with the kit's value, the app's value and which kit services assert it ("chat
  attachments answer 403 for `member` until you decide"). Bumping `reviewedAt` is the app's way of
  saying it has decided.

Why fail-closed for changed roles: an app that narrowed member did so deliberately, usually to keep
something away from people. A kit release that quietly gives that member a new surface defeats it,
and the app would learn about it from a user. A feature that is dark for one role until someone
decides is the cheaper failure, and the report names it.

### Slices

Each slice can ship on its own and changes nothing for an app that changes nothing. Sizes are
files touched, roughly.

| # | Slice | Size | Risk | Proof it is behaviour-frozen |
|---|---|---|---|---|
| 1 | **The matrix as data.** `kitRoles` data + compile; `kit.roles` on the composition; the three callers take it; `checkMatrix` at startup; unit-grant confinement (warn first, then enforce); `RegisteredRole` typing with nothing new registered | ~12 | low–medium | for every role × feature set × the kit's unit lists, the compiled rules equal today's, deep-equal |
| 2 | **Conditions where the chat-only member needs them.** Actor in the ability context; shaped subjects; instance asserts on `AgentRun` start/batch/list/answer (agent key), `Document`/`File` owner of record; the rules-to-SQL interpreter for runs; roster field rules; readiness split; the UI's instance checks on the same subjects | ~20 | medium (access control: the mutation table the plan's working rules require) | the default cells reproduce rows 1–5, 20, 21 exactly; mutation table over each rule |
| 3 | **The rest of the hard-coded rules.** `isAdminLevel` family → CASL checks and `seesAllRows`; knowledge review conditions; feedback; prompt visibility; authority conditions with the owner backstop; derived SQL role lists; the matrix made truthful (member loses `read ApiKey`, `read ActivityEvent`, which services already refuse) | ~25 | medium–high (many security paths, though no new capability) | per-site before/after tests; the conformance suite from slice 5 |
| 4 | **Extensible roles.** The registry key and contract builders; `addRole`; `unitGrantsAs`; invitations, IdP map, access requests, join role; UI badges, pickers, guards, home counts; domain-grant raise by `rank`; plugin-offered roles in `plugin add` and `plugin check` | ~35 | medium | with no role added, the registry is the kit's four and every schema is identical |
| 5 | **Tests and testkit (#290).** The conformance suite; testkit actors from `kit.roles`; the default-matrix tests moved to kit-only; the `roles table` snapshot | ~20 test files | low | runs alongside 1–4 |
| 6 | **Docs and skills.** A CONCEPTS section on permissions end to end; reverse the "no conditions" rule in CONCEPTS §1 and `permissions/CLAUDE.md`; `rf-how-do-i` "narrow a role / add a role"; `rf-design` asks about roles; the replant step | ~10 | low | n/a |

**The smallest first slice** that makes "a member who may only chat" expressible without editing a
sealed file is **1 + 2**. Slice 1 alone expresses the removed reads (cells), but not the agent list,
the document ownership change, the roster fields or the readiness split. All four live in service
code until slice 2.

**What the busiest app's permission edits become.** The narrowed member, its startable agent, its
roster fields and its document rule become one `kit.roles.change('member', …)` call, as in the sketch
above. Its early-access role becomes `add('earlyAccess', { like: 'member' })` plus one entry in its
role contracts. Its own nouns move into its domains' `grants`, which is possible today. Gone:
edits to `abilities.ts`, `tenants.ts` (enums, labels), `domains.ts` (rank),
`invitations.ts` (rank), `home.ts` (counts), the two schema enums, and the four route edits
(documents, AI config, agents, members). What stays: "the early-access role runs ahead of a
rollout" (`permissions/features.ts`), which is seam 5 (role-aware feature evaluation), deferred by
decision 26. Until then it is a small recorded patch on `kit-core`.

**Which of its edited tests disappear.** All 22 kit test files it changed for the narrowed member
(the matrix test, the agent run, interrupt, volume and domain tests, documents, members, home, nav
guard, AI config, chat, keys, ingest) stop running in the app under §12 whatever happens here. The
difference this design makes is that their behaviour has a home that isn't a patch. The matrix
becomes the app's generated table, and the conformance suite checks the invariants under its
matrix. Without it, those 22 would come back as the tests of a patched `kit-core`, which §12 runs in
full. The 4 files changed for the added role (labels, pickers, home counts, login) disappear the
same way. The feature-flag test for the cohort stays until seam 5.

### What this design does not solve

- **Per-tenant roles edited at run time** (option c). The door stays open: the matrix is data, and
  a tenant's rows could one day be one more input to `buildAbility`, narrowed by the same invariants.
- **Attribute rules on an app's own records** beyond declared fields: "a member sees the records in
  their region". A unit can already write conditions on its own subjects through `grants`. The kit
  will not translate them to SQL for the unit. The unit owns that.
- **Role-aware feature evaluation** (seam 5) and **a feature gate on a unit's agents** (seam 6):
  deferred by decision 26.
- **Per-person roles held by a plugin** (an auditor, a department admin; #280 "plugin grants can't
  see the person"). The actor's `groupIds` in the ability context makes a group-conditioned rule
  possible. A per-person role registry is not designed here.
- **"Administer without reading" across the kit's own pages.** `seesAllRows: false` on admin hides
  restricted rows. Whether every admin page then behaves sensibly (Settings → Domains, the AI page)
  is untested here.

None of these is closed off by the design. Option (b), if chosen instead, would close the
per-tenant door: subtraction rules from units do not compose with tenant data.

## Risks

1. **The instance trap.** A conditional rule answers "yes" to any type-level check (E3). One missed
   site in a service, a tool or the UI quietly widens a narrowed role. Mitigation: the `assertCan`
   overload, a source scan in the ledger tooling, and the SQL-versus-`can()` conformance test. This
   is the largest risk in the design.
2. **List queries.** The rules-to-SQL interpreter is small but is security code: a wrong operator
   mapping leaks rows across people (never across tenants: the tenant predicate is ANDed outside
   it). Restricting conditions to declared fields and a few operators keeps it small; Q4 run at
   scale is the check.
3. **Reversing "no CASL conditions".** Every agent and doc that learned the old rule must learn the
   new one, and "visibility is SQL, ownership is a condition" is a subtle line to hold.
4. **Fail-closed upgrades** will make some kit features dark for a narrowed role after an upgrade.
   That is intended, but it reads as a bug unless the report is good.
5. **Grant confinement** is a behaviour change for any app domain that grants a core subject today.
   No published plugin does, and the copies examined write core subjects into the matrix rather
   than into a domain's grants. Warn for one release, then enforce.
6. **Slice 3 touches many security paths at once.** It should follow the plan's working rule: a
   refactor of access-control code proves its new tests with mutations.
7. **The plugin API's `isAdmin` / `isOwner` flags** (`plugins/api/http.ts` 298–301) change meaning
   slightly for added roles and for an admin without `seesAllRows`. Published plugins read them, so
   this needs a note and a test that installs each plugin, per the S12 lesson.

## What I am least sure of

- Whether **cell replacement** is ergonomic enough: an app that wants "member minus one action on
  ten subjects" writes ten cells. A `without('create')` helper may be needed. It is sugar over
  cells, never a `cannot`.
- Whether `reviewedAt` per role is the right granularity, and the **cell history** that "changed
  after" needs was not prototyped.
- The **unit-admin derivation** ("admin in this unit" from `rolesThatCan`) was reasoned, not run
  against the real domain-grant tests.
- Whether **support** should remain in the app's matrix at all, rather than being entirely
  platform-owned. Recommended as "narrow only", but the owner may prefer it sealed.
- The **site counts** come from grep and reading, not a parser. The classes are firm; individual
  numbers may move by a few.

## The prototype (not for merging)

`apps/web/scratch-roles-prototype/` is throwaway. It sits outside `apps/web/tsconfig.json`'s
`include`, so the gate does not compile it. Delete it before anything here is built.

- `matrix.ts`: the data model, `changeRole`, `addRole`, `buildAbility`, `checkMatrix`,
  `rolesThatCan`, `undecidedCells`.
- `semantics.run.ts`: E1–E22.
- `typing.check.ts`: T1–T4, via `tsc -p`; each `@ts-expect-error` must be a real error.
- `list-query.run.ts`: Q1–Q4.

```bash
cd apps/web
PATH=~/.nvm/versions/node/v26.13.0/bin:$PATH ./node_modules/.bin/tsx scratch-roles-prototype/semantics.run.ts
PATH=~/.nvm/versions/node/v26.13.0/bin:$PATH ./node_modules/.bin/tsx scratch-roles-prototype/list-query.run.ts
PATH=~/.nvm/versions/node/v26.13.0/bin:$PATH ./node_modules/.bin/tsc -p scratch-roles-prototype
```

## As built

(One note per slice, added when it lands.)

### Slice 1. The matrix as data (`kit/s12-1-matrix-as-data`)

Built as the "Slices" row says, behaviour frozen, with these differences from the design above.

- **The matrix rides on kit-core's unit, not on a new parameter.** `src/kit.ts` declares
  `const roles = kitRoles`, builds kit-core's unit from it (`createKitCoreUnit(roles)`,
  `api/kit-unit.ts`) and exposes it as `kit.roles`. `buildAbility(ctx, units)` keeps its signature
  and reads `roleMatrixOf(units)`: only the unit with kit-core's id and kind `kit` may carry one,
  exactly one must, and it must have passed `checkMatrix` (a `WeakSet`), else
  `RoleMatrixMissingError`. Every caller already passes the unit list, so none changed. So the
  "four-part rule" claim above ("it cannot be derived from `units`") no longer holds: `kit.roles`
  is the same object as the one on the unit, kept as a field for readers (the testkit, slice 5).
  No kit package imports the app's matrix.
- **Callers, recounted.** Three build sites, five surfaces, all reading the matrix from the unit
  list they are handed: the cookie session (`api/middleware/auth.ts`, `unitsOf(c)`);
  `tenantAuthContext` (same file) for an API key (`unitsOf(c)`) and an MCP token
  (`services/mcp/caller.ts`, the units its route passes); `memberAbility`
  (`api/services/member-ability.ts`, not `memberGrant`) for a run's requester (`runRequester`:
  `agents/runtime.ts`, `triggers.ts`, `replay.ts`) and a plugin's `memberCan`
  (`plugins/api/public.ts`). The UI compiles nothing: `AbilityProvider` unpacks
  `/auth/session.permissions`, so it cannot be fed a different matrix than the server's (the golden
  asserts the UI's answers equal the server's on every probe). The UI bundle is byte-identical.
- **"Deep-equal" became "answer-equal".** The compile emits one `can` per non-empty cell in
  `CORE_SUBJECTS` order, where the literal grouped subjects (`can('manage', [...ADMIN_MANAGED])`).
  The rule LISTS differ; with no inverted, conditional or field rule (asserted on every compiled
  ability), CASL answers `can(a, s)` true exactly when some rule names `a` or `manage` and `s` or
  `all`, so order and grouping cannot change an answer. The freeze is therefore a golden of
  ANSWERS (`tests/kit-only/roles-golden.test.ts`, recorded on the base in its own commit: every
  action × subject for every role × the platform flag × feature sets × domain roles × four unit
  lists, on `buildAbility`, `tenantAuthContext`, `runRequester`, `memberCan` and the UI's unpack),
  plus `units-grants-composition`'s unchanged fixture compared in canonical `action subject` form.
  Over HTTP, 680 calls (68 requests × 5 accounts, twice) answered identically on the base and here.
- **Support holds `access all`.** The kit's own support cell is `all: ['access']`, a platform
  subject. `checkMatrix` therefore exempts support from the platform-subject rule and relies on
  "support may lose a cell, never change or gain one" for it.
- **Not built in slice 1, though the design's data shape has them:** `reviewedAt` and each cell's
  kit-version history (decision 5), role properties (`seesAllRows`, `platform`, `countsAsMember`),
  a `change`/`add` builder (as built: `withCells(matrix, role, cells)`, replace only), app cells on
  unit subjects and the "skip a unit grant where the app wrote a cell" rule (E14). A cell on a
  non-core subject is REFUSED by `checkMatrix` until then; so is any role beyond the four, and a
  `globalAdmin` key.
- **An unknown stored role throws** `UnknownRoleError` (before: a `TypeError` from calling
  `undefined`). Invariant 9's "empty ability, logged once" is slice 4's, when roles become
  extensible.
- **Where `checkMatrix` runs:** when kit-core's unit is built, at `src/kit.ts` import, not where
  `loadConfig` runs. A refused matrix fails the isolate at start, and every test file, with the
  list of violations. Its signature is `checkMatrix(matrix)`: confinement is a separate function.
- **Confinement warns only.** `unitGrantScope(units, contracts.units, CORE_SUBJECTS, features)`
  (`permissions/unit-grants.ts`) runs each unit's grants against a recorder, with no features and
  with every feature, and `createApp` logs each subject outside the unit's declared `subjects` as
  `[roles] unit "<id>" grants …`. Not `UnitGrantScopeError`, and the rule is not dropped at run
  time: both are the enforcement step. The kit composition reports nothing; the seven plugins'
  verdicts are in the slice's report.
- **Stale references above:** `abilities.ts` line numbers and `rolePermissions` (gone);
  `memberGrant` (it is `memberAbility`); `src/host.ts` (it is `src/kit.ts`);
  `packages/shared/src/permissions.ts` (it is `kit/permissions.ts`); the prototype directory
  (`apps/web/scratch-roles-prototype/`) is no longer in the tree.

**What slices 2 to 6 should know.** The compile is `compileRole(can, matrix, role)` in
`permissions/roles.ts`; a condition or field rule (slice 2) changes the "answer-equal" argument,
so the golden's `shape` assertion (no inverted, conditional or field rule) must be relaxed
deliberately, per subject. `withCells` and `RoleCells` are the extension seam slice 4 grows
(`addRole`, `RegisteredRole` already exported from `@rocketflare/shared/kit/registry`). The member's
`read ApiKey` and `read ActivityEvent` cells are still in `kitRoles` (slice 3 makes the matrix
truthful); the golden pins them, so that slice regenerates it on purpose with
`ROLES_GOLDEN_WRITE=1`. Slice 5 moves `tests/config/permissions.test.ts`' default-matrix table to
kit-only and builds testkit actors from `kit.roles`.

### Slice 2. Conditions where the chat-only member needs them (`kit/s12-2-conditions`)

Built as the "Slices" row says, behaviour frozen: pins first (`fc9da110`, passing on the base),
then each rule moved, the pins passing unchanged. Rows 1 to 5, 20, 21 and 23 of the evidence
table are now matrix data or derived from it.

- **The actor** (`permissions/conditions.ts`), one small named type, in `AbilityContext.actor`:

  ```ts
  type ActorKind = 'session' | 'apiKey' | 'mcp' | 'runRequester' | 'callback'
  interface Actor {
    readonly kind: ActorKind
    readonly userId: string
    readonly tenantId: string | null   // the tenant the ability is for; null: none selected
    readonly role: Role | null         // the membership role there; null: a visiting global admin
    readonly groupIds: readonly string[]
  }
  ```

  Every build site sets it: the cookie session, `tenantAuthContext` (`actorKind` `apiKey` or
  `mcp`), `memberAbility` (`callback`) and `runRequester` (`runRequester`; `memberGrant` now loads
  the groups in the same `Promise.all`). A condition may name only `ACTOR_FIELDS = ['userId']`;
  `kind`, `tenantId`, `role` and `groupIds` are carried for slices 3 and 4 and read by no
  condition yet. An ability built WITHOUT an actor resolves every actor reference to
  `{ $in: [] }`: every conditional rule matches nothing (fail closed, tested).
- **Conditions are data, not functions.** The design's `when: a => ({ ownerUserId: a.userId })`
  became `when: { ownerUserId: actorRef('userId') }`: a function can be neither checked at start
  nor translated to SQL. The closed set is a value, `null`, `actorRef`, `$eq`, `$ne`, `$in`,
  `$nin`, over the fields a subject declares (`SUBJECT_FIELDS` in the new
  `@rocketflare/shared/kit/subjects`: `AgentRun` agentKey/requestedByUserId/domain, `Document`
  and `File` ownerUserId; `TENANT_MEMBER_FIELDS` for field rules). `tenantId` is never declared, so no
  cell can widen or narrow the tenant; the tenant stays a code predicate (`tenantInstance` throws
  `CrossTenantInstanceError` for another tenant's row before any rule is read; lists keep their
  `tenant_id =` clause).
- **A cell** is an action list (as before) or a list of `CellRule { actions, when?, fields? }`.
  The kit's member cells: `AgentRun: [{create}, {manage when requestedByUserId = me}]`,
  `Document: [{create, read}, {update, delete when ownerUserId = me}]`,
  `File: [{create, read}, {delete when ownerUserId = me}]`. Where conditions may appear is
  `CONDITIONAL_ACTIONS`: every `AgentRun` action; `update`/`delete` only on `Document` and `File`.
  A READ condition on a document or file is refused: their reads stay the visibility SQL
  (`accessScopeOf`), and "a member sees only their own documents" is NOT expressible yet.
- **The design said** member runs `read`/`update` when own; built as `manage` when own, which
  answers every action identically to the old unconditional `manage AgentRun` gated by the
  requester check. Retry and re-share moved from `manage Document` to `update` on the instance
  (identical answers under the kit's matrix; an app's `update` cell now governs them).
- **Instance checks.** Server: `tenantInstance(type, row, tenantId)` + `can`/`assertCanOn`.
  UI: `instanceOf(type, row)` (`AbilityContext.tsx`), both built from the same
  `subjectFields(type, row)`, so the browser evaluates the same fields the server does (the
  conditions arrive already resolved). The design's compile-time "assertCan requires an
  instance" overload was NOT built: CASL's types would need a wrapper on every caller. In its
  place `tests/config/instance-checks.test.ts` scans the source for a name-only check on a
  conditional pair and fails on any not in its allowlist (11, each with the instance or SQL
  check behind it, among them `run-stream.ts`'s `read AgentRun`, left type-level because
  `loadRun` admits assignees).
- **Rules to SQL.** `abilityToQuery(ability, action, subject, emitter)` walks CASL's
  `rulesToAST`; `rulesToSql` (`api/services/rules-sql.ts`) is the drizzle emitter, null-safe
  (`$ne` → `IS DISTINCT FROM`, `$nin` → `NOT IN … OR IS NULL`, `$in` with `null` → `OR IS
  NULL`), so SQL and CASL agree on null. `visibleRunsSql` ANDs it with the tenant clause and the
  group-visibility clause (both code). Run list SQL for a member and an admin is byte-identical
  before and after (Postgres statement log), so the plan is too: an index scan on
  `agent_runs_tenant_status_idx` filtered by requester, 13 of 32 rows for the seeded member.
- **Untranslatable conditions fail closed, loudly, at start.** `checkMatrix` runs every
  conditional rule through the text emitter with a probe actor; an operator, field or value it
  cannot translate is a violation, so the isolate (and every test file) fails at import with
  the list. At query time an unknown node throws `UntranslatableConditionError`, never "all rows".
- **`checkMatrix` grew**: a condition on an undeclared field (`tenantId` above all) or an
  unknown actor field; an operator outside the set, a non-string value, an empty condition; a
  condition outside `CONDITIONAL_ACTIONS`; a field rule anywhere but `read TenantMember`, or one
  hiding `userId`/`name`/`role` (`TENANT_MEMBER_ALWAYS`); owner's governance must stay an
  unconditional, field-free `manage`; support is compared rule by rule (`canonicalCell`), still
  "may lose, never change or gain". Plain cells keep slice 1's messages word for word.
- **Packing for the UI.** `/auth/session.permissions` carries the rules with the actor already
  substituted (the member's own user id, which the session already holds): nothing secret, no
  function. Member payload +240 bytes raw (630 → 870), +48 gzip (552 → 600 for the whole
  session); owner, admin and support unchanged. The UI's evaluator is CASL's own matcher, already
  in the bundle: start-up JS went 192.3 → 192.5 kB gzip, 5 files (ceiling 196 kB).
- **Roster field rules.** `rosterFieldsOf(ability)` = `permittedFieldsOf(read, TenantMember)`,
  with a field-free rule meaning every field; `listMembers` projects each row through it and
  queries groups only when readable. `memberSchema` makes every field but `userId`/`name`/`role`
  optional (absent, not null; `source` lost its default). People draws a column only when
  `can('read', 'TenantMember', field)`.
- **Readiness split.** `GET /api/ai/config/readiness/chat` (`create Conversation`) answers
  `{ ready }`; the chat page reads it. The full readiness still needs `read AiConfig`.
- **Agent keys.** `startRun`, `startRunBatch`, a trigger's follow-up and `GET /api/agents`
  (`agentsOpenTo`) ask `create` on `runToStart(...)` (the agent key and domain of the run that
  would start), so a cell may list the agents a role starts. Cancel or steer of a run the caller
  sees but may not `update` is now 403 (unreachable under the kit's matrix).
- **The golden's `shape` relaxations.** `canonical` suffixes ` when <fields>` to a conditional
  atom; `shape` still demands zero inverted rules and zero field rules, and conditions only on
  `CONDITIONED` subjects. The fixture was NOT rewritten: `MEMBER_CONDITIONAL` applies exactly one
  delta to member scenarios without the platform flag (type-level `update`/`delete Document` and
  `delete File` 0 → 1, the conditional atoms), and every other answer is compared unchanged.
  `units-grants-composition` takes the same delta.
- **Fixture-app proof.** `tests/api/roles-chat-only-member.test.ts`: one `withCells(kitRoles,
  'member', {...})` (AgentRun: create when `agentKey` is the fixture agent, read/update own;
  Document: read; TenantMember: read of userId/name/role/avatarUrl; AiConfig: none) gives a member
  who starts only that agent, sees and cancels only their own runs, cannot add, delete or share a
  document, reads four roster fields, gets chat readiness but not the full one; owner and admin
  sessions answer as in the kit; a Document read condition in the same call is refused at start.

**Left as code, and why.** Spawn (`spawn_agent`, the parent run's authority), the plugin
`agentRunStarter`, rerun, `runAudience` (`subject.ts`), `addressedToSql` (`asks.ts`) and
`feedback.ts`'s trace read (row 6): each decides by unit admin or assignment, which is slice 3's
`seesAllRows`/`rolesThatCan`. `isRunAdmin` (admin in the run's unit) stays code and ORs with the
matrix. An assignee answers through `canAnswerAsk`, and the UI's `useMayAnswer` stays true for a
run not your own (the assignee path), checking the instance only for your own.

**Stale above:** the `when` function form; "member `read`/`update`" (it is `manage`); the
`assertCan` overload and `isUnconditional` helper (not built; a source-scan gate instead);
`rulesToAST` "ANDed" (it is an emitter over it, with null semantics of its own).

**What slices 3 to 6 should know.** `CONDITIONAL_ACTIONS` and `SUBJECT_FIELDS` are the two
lists to grow when a rule moves (a new subject or field needs both, plus its `SubjectColumns`
for SQL and the agreement property test, `tests/api/rules-sql-agreement.test.ts`, which
generates matrices over every declared field). `Actor` already carries `role` and `groupIds` for
"admin of this unit" and group conditions; adding one to `ACTOR_FIELDS` needs the resolver, the
emitter and `checkMatrix`'s probe. The instance-check allowlist shrinks as slice 3 moves its rows.
Slice 5's testkit actors must pass an `actor`, or conditional rules match nothing. Slice 6 owns
the CONCEPTS section; §1 and `permissions/CLAUDE.md` already say conditions exist.

### Slice 3. The rest of the hard-coded rules (`kit/s12-3-role-rules`)

Built behaviour-frozen: 433 pins first (`0decc650`, recorded on the base: every read, refusal,
authority and principal path that decided by role, one test per case), then one family per
commit, the pins passing unchanged. Under the kit's matrix nothing answers differently except
the deliberate change below.

**The deliberate change: the matrix made truthful.** The member cells no longer hold
`read ApiKey` or `read ActivityEvent`, which every service already refused a member. A member's
session loses exactly those two rules (the pins' session cases for m1, m2 and m3, and the live
run). Readers checked: the UI guards (`ACTIVITY_GUARD`, Home's activity part, the nav's
`'admin'` guard) now ask the ability, and were already hidden from members by role, so no screen
changed; no installed or published plugin reads either cell (`memberCan` in connectors names its
own subject; analytics' `ActivityEvents` cube is its own admin check). The roles golden and the
units composition fixture were NOT rewritten: a second named delta, `MEMBER_TRUTHFUL`
(`read ApiKey`, `read ActivityEvent`: 1 → 0, the two atoms removed, member scenarios only), is
applied after slice 2's `MEMBER_CONDITIONAL`, so the diff is exactly those cells. Rewriting with
`ROLES_GOLDEN_WRITE=1` would have re-applied the conditional delta to a fixture recorded before
it. No other design-listed correction was found.

**Inventory, re-measured on the base** (`src/`, comments out; every site deciding by role NAME or
rank). Fates: (a) a CASL check, (b) a role property or a list derived from the matrix, (c) an
owner backstop kept as code and tested, (d) display or ordering, (p) the platform's fixed
support role, (v) not a membership role.

| Site (base) | Was | Fate | Now |
|---|---|---|---|
| `middleware/permissions.ts` `isAdminLevel` | owner/admin/support names | b | `seesAllRows(auth, unit?)`; `isAdminLevel` deprecated, same answer |
| `middleware/auth.ts` 159, 283; `member-ability.ts` 123 (open-domains bypass) | `isAdminLevel` | b | `seesAllRows` on the unit list's matrix |
| `member-ability.ts` 238, 251 (`requester.isAdmin`) | `isAdminLevel` | b | `seesAllRows` |
| `access-sql.ts` 83 (visibility bypass) | `isAdminLevel` | b | `seesAllRows` |
| `prompt-visibility.ts` 30 | `isAdminLevel(auth, domain)` | b | `seesAllRows(auth, domain)` |
| `activity.ts` 50; `agents/audit.ts` 431; `home.ts` 131 | `isAdminLevel` | a | `holdsIn(auth, undefined, 'read', 'ActivityEvent')` |
| `ai/home-spend.ts` 42 | `isAdminLevel` | a | `holdsIn(…, 'manage', 'AiConfig')` |
| `tenant-admin.ts` 83 (rename, settings) | `isAdminLevel` | a | `holdsIn(…, 'manage', 'TenantMember')` |
| `tenant-admin.ts` 88; `members.ts` 151–155, 253–254; `invitations.ts` 129 | owner by name | c | unchanged, `role-rules-backstops.test.ts` |
| `members.ts` 99 `countOwners`; `tenant-helpers.ts` 115 | owner count | c | unchanged (last owner; owned-tenants ceiling) |
| `members.ts` 144, 246 (support locks) | `=== 'support'` | b | `roleProperties(…).platform` |
| `members.ts` 204 (`endSupportMemberships`) | support rows | p | unchanged |
| `invitations.ts` 140–141 `roleMayIssue` | owner/admin names | a + c | non-platform role holding `manage Invitation`; owner invitation still needs owner |
| `invitations.ts` 693 (who is told of a join) | `IN ('owner','admin')` | b | `organisationAdmins(matrix)` (`rolesThatCan(manage TenantMember)`) |
| `invitations.ts` 54, 649 `ROLE_RANK` | rank | d | unchanged: "accept never lowers"; who may issue is `roleMayIssue` |
| `invitations.ts` 635 (`becomesOwner`) | owner | c | unchanged (owned-tenants ceiling) |
| `idp-tenancy.ts` 337, 435 | owner, support | c / p | unchanged |
| `admin.ts` 311, 457 | support | p | unchanged |
| `home.ts` 110, 154 (team counts, actor named) | support by name | b | `countsAsMember`, `platform` |
| `mcp/settings.ts` 110–111 `mayConnect` | support/owner/admin | b + a | `platform` refuses; `manage McpSettings` always connects |
| `mcp/caller.ts` 151 | support | b | `platform` |
| `plugins/api/ai.ts` 234 (`unitRoleFor`) | owner/admin/support | b | `seesAllRows` of the unit role |
| `plugins/api/http.ts` 284, 303, 411 (`isUnitAdmin`, `isAdmin`) | `isAdminLevel` | b | `seesAllRows` (same meaning; risk 7 holds for an app that turns it off) |
| `agents/visibility.ts` 68, 74, 130 (`adminUnitsOf`, `isRunAdmin`, list bypass) | `isAdminLevel` | b + a | `seesAllRows` AND an unconditional `update AgentRun`, in the unit |
| `agents/asks.ts` 202 (`addressedToSql`) | owner/admin names | b | `runAdminRoles(rolesOf(auth))` |
| `agents/asks.ts` 273 (inbox) | `isAdminLevel` | b | the visibility SQL being `undefined` (same predicate) |
| `agents/hitl.ts` 83 (`tenantAdmins`) | `IN ('owner','admin')` | b | `inArray(role, runAdminRoles(matrix))`, same plan |
| `agents/hitl.ts` `domainGrants.role 'admin'` | grant role | v | counted while `admin` is a run-admin role |
| `feedback.ts` 277 | `isAdminLevel` | b | `isTenantRunAdmin` |
| `permissions/domains.ts` 26, 40 `RANK` | rank | d | unchanged (best grant per unit; member → admin only) |
| `permissions/roles.ts` 463 | support | p | unchanged (`checkMatrix`) |
| `kit-config/core.ts` 225 (`OIDC_ROLE_MAP`) | admin/member | v | unchanged |
| `ui/hooks/useNavGuard.ts` 71 | `ADMIN_ROLES` | a | `ability.can('manage', 'TenantMember')` |
| `ui/lib/kit-nav.ts`, `ui/pages/home-sections.ts` guards | `'admin'` | a | `read ActivityEvent`, `manage AiConfig` |
| `ui/lib/member-access.ts` 37–77 | owner, support | c / p | unchanged (mirrors the server; hides only) |
| `ui/lib/activity-words.ts`, `HomeTeam.tsx` | names | d | unchanged |
| `useMayAnswer.ts`, `RunPage.tsx`, `visibility.ts` 163 | `approvers === 'admin'` | v | unchanged (UI `isAdminLevel` is `manage TenantMember`) |
| `knowledge/*` review (`canManage`) | already `manage KnowledgeFact` | a | unchanged (no name was read) |

**Per family, before → after** (each with its pins unchanged):

1. *`isAdminLevel` and role properties* (`2696c0e7`). `RoleProperties` beside the cells:
   `seesAllRows` (owner, admin, support), `platform` (support), `countsAsMember` (owner, admin,
   member). `checkMatrix` refuses a non-boolean and a change to a built-in role's `platform` or
   `countsAsMember`; `seesAllRows` is the app's (support's on by default; only narrowing it is
   possible, since `true` is the most it can be). Every ability remembers its matrix
   (`COMPILED_FROM`, `abilityRoles`), so `seesAllRows(auth)` reads the app's matrix with no new
   parameter. A decision about a UNIT asks `holdsIn(auth, unit, action, subject)`: the CORE matrix
   on the role held there, never the unit grants (they are reported, not refused, so a plugin's
   grant on a core subject must not open a core service).
2. *Authority with the owner backstop* (`6964eae5`). Issue/accept/sign-up/demotion read
   `manage Invitation`; join notifications `organisationAdmins`. Backstops in code, proved under
   a matrix giving admin `manage Tenant` and members the people cells: only an owner assigns,
   removes or invites an owner; the last owner stays (409 `last_owner`, even for support); only an
   owner changes the slug or deletes; the support row is locked (403 `support_role_locked`). An
   admin-issued invitation is revoked on accept once the app takes `manage Invitation` from admin.
3. *Runs* (`f5be650a`). `isRunAdmin` = `seesAllRows` + unconditional `update AgentRun` in the
   unit. `runAdminRoles(matrix)` for the SQL lists; `recipientsFor`, `runAdmins`,
   `notifyApprovers`, `runSendReminders`, `runAudience` take the matrix (the cron and the runtime
   pass `roleMatrixOf(units)`). An assignee still answers (`canAnswerAsk`, field renamed
   `isRunAdmin`).
4. *Knowledge review, feedback, prompt visibility*. Review was already `manage KnowledgeFact`;
   feedback reads `isTenantRunAdmin` + `adminUnitsOf`; prompts `seesAllRows` (family 1).
5. *Truthful matrix*: above, in family 1's commit with its two deltas.

**Properties fixture** (`tests/api/roles-administer-without-reading.test.ts`, no kit file edited,
`withProperties`/`withCells` into kit-core's unit): `seesAllRows` off ALONE hides only the
restricted rows (a `groups` run of a unit the admin holds no grant in, a document shared with a
group they are not in). With the member's own-runs cell too, the admin still lists members,
invites, renames the organisation; lists only their own runs and a member's documents; opens and
cancels nobody else's run (404); sees no other ask; and an `approvers: 'admin'` ask goes to the
owner alone. With `seesAllRows` on and only the own-runs cell, the admin is not a run admin.
Kit admin pages NOT checked with `seesAllRows` off: Settings → Domains (grants and access), AI
and Agent models, Usage, Prompts, MCP, Groups, the Activity page, Home's admin parts, the run
inspector, and every plugin page (analytics dashboards read `ctx.isAdmin`, which turns off with
it, the design's risk 7).

**Mutation table** (`/tmp` runner: one source edit, the named tests, restored):

| Mutation | Caught by |
|---|---|
| double gate: `|| role === 'member'` left beside `holdsIn` in `activity.ts` | kit-only `role-name-comparisons` |
| `seesAllRows` reads the kit's matrix, not the app's | `roles-administer-without-reading` (3) |
| support widened: `checkMatrix`'s support comparison off | config `role-matrix` (2) |
| property check off (support's `platform` dropped) | config `role-matrix` (2) |
| last-owner guard off | `role-rules-backstops` + authority pins (5) |
| only-an-owner-makes-an-owner → `manage TenantMember` | `role-rules-backstops` (4) |
| `rolesThatCan` returns every role | principals + authority pins + fixture (8), after adding a bystander member to the accept pins (expected values unchanged) |
| rank in authority: issuer rank ≥ 2 may issue | `role-rules-backstops` (1) |
| issuer rule back to owner/admin names | `role-rules-backstops` (1) |
| `isRunAdmin`: an admin of unit A administers every unit | reads pins (1) |
| `adminUnitsOf` ignores the unit | reads pins (4) |
| run admin = `seesAllRows` alone | fixture (2), after adding the own-runs-cell-only case |
| assignee cannot answer | principals pins (1) |

**SQL and EXPLAIN** (the hot derived list, `tenantAdmins` / join notifications). Before:
`select user_id from tenant_users where tenant_id = $1 and role IN ('owner', 'admin')`. After:
`… and role in ($2, $3)` with `runAdminRoles(matrix)` = `['owner', 'admin']`. Both plan as
`Index Scan using tenant_users_tenant_role_idx … Index Cond: ((tenant_id = …) AND (role = ANY
('{owner,admin}'::text[])))` (prepared 0.021 ms, literal 0.008 ms on the demo seed). The run
lists' SQL (`visibleRunsSql`) is unchanged in shape.

**The guard scan** (`tests/kit-only/role-name-comparisons.test.ts`, the `instance-checks`
pattern): every remaining comparison (`=== 'x'`, `IN ('x'`, `includes('x'`, `eq(col, 'x'`,
`x: <n>`) is listed as `file: role` → count, fate and reason; 30 entries (owner backstops 6,
platform 5, display/ordering 12, not-a-role 7). Its own fixture proves each shape is found and
comments are not. Limit: in an `IN` list only the first name matches (the line still fails).

**What stays code.** `isOwnerLevel` and the owner backstops above; the platform's support row
(minting, listing, ending, the IdP never touching it, `checkMatrix`'s platform subjects); rank for
"accept never lowers" and the best grant per unit; display words and counts; a run's NUDGE
audience (`nudgeSubject` → `runAudience(db, run, kitRoles)`): its 13 callers hold no unit list,
so under an app matrix that removes admin's run powers an admin could still receive a bare
`entity.changed` naming a run's subject (no data; the client re-queries through visibility).

**Public API.** Plugin API only grew: `seesAllRows` added to `@/plugins/api` (and the
`kit-sdk/auth` entry); `isAdminLevel` deprecated there with `@deprecated Use seesAllRows…`.
Ledger: added `holdsIn`, `roleIn`, `rolePropertiesOf`, `rolesOf`, `seesAllRows`,
`RoleProperties`, `abilityRoles`, `roleMatrixIfAny`, `organisationAdmins`, `roleHolds`,
`roleProperties`, `rolesThatCan`, `rolesWith`, `withProperties`, `requestRoles`; changed
`RoleView`, `RoleDefinition`, `ActivityReadScope`, `hasPendingInvitation`, `acceptInvitation`,
`issuerMayIssue`, `roleMayIssue`, `rolesNotIssuableBy`, `mayConnect`, `ACTIVITY_GUARD`;
deprecated `isAdminLevel` (three entries); removed none. Example plugin hashes unchanged.

**Live run, base and branch side by side** (`pgvector/pgvector:pg17` on :47431/:47432,
`seed --demo`, `wrangler-dev.mjs` on :47441/:47442, `DEV_WORKERS_AI=off`): owner, admin, two
members (one a unit admin of `example-hr` through a group), support, a global admin with and one
without a membership; 303 probes (28 GETs and four run reads per account, a write each, feedback
on two runs' traces, the assigned ask answered by a non-assignee then the assignee, a unit admin
answering and cancelling in their unit, invitations at each role by each account, 18 role changes
and removals in every direction). Statuses identical in all 303. Bodies identical except: the
member sessions' `permissions` (exactly −`read ActivityEvent`, −`read ApiKey`); noise only —
random key material, the server's port in MCP URLs, an equal-timestamp tie order (same row sets),
and a 50 % rollout bucket of the platform admin's personal workspace (a random tenant id). Headless
Chrome as member, admin and owner: nav, settings tabs, the People roster's selects and buttons and
Home's sections identical on both.

**Stale in the design.** "`seesAllRows` off hides restricted rows" is right but not "lists only
own runs": run ownership is the `AgentRun` cell, so administer-without-reading needs both (the
fixture shows it). Admin's `Tenant` cell is only `read`, so the rename/settings rule could not be
`update Tenant` without changing admin's session; it reads `manage TenantMember`. The design's
"authority conditions" became a matrix check (`manage Invitation`) plus code: no condition can say
"an owner only for owner" without a role field on the subject. Row 22's `rank` and `unitGrantsAs`
are slice 4's. `isRunAdmin` did not stay "code ORed with the matrix": it now reads the matrix.

**For slices 4–6 and step 8 A2a/A2b.** Slice 4: a new role needs its three properties (default
`NO_PROPERTIES`: fails closed), and `rolesThatCan`/`runAdminRoles`/`organisationAdmins` already
include it; `ROLE_RANK` and `RANK` are the two rank users to replace with the registry; the scan
lists what still names a role. A `unitGrantsAs` must keep `holdsIn` reading the core matrix on the
unit role. Thread the matrix to `nudgeSubject`'s callers (`runs.ts`, `runtime.ts`,
`run-reads.ts`) to close the nudge gap. Slice 5: the testkit actors should build abilities through
`buildAbility` so `abilityRoles` finds the matrix (a hand-built ability falls back to `kitRoles`
in `rolesOf`). Slice 6: CONCEPTS §1/§2 and `permissions/CLAUDE.md` describe properties already.
Step 8 A2a/A2b: services that move into packages take `RoleMatrix` explicitly where they read
membership roles in SQL (as `hitl.ts` now does); `requestRoles(c)` (`middleware/units.ts`, public)
is the route's way in.

### Slice 4. Extensible roles (`kit/s12-4-extensible-roles`)

An app adds a tenant role in ONE place, its shared composition, and no kit file is edited:

```ts
// packages/shared/src/units.ts (the app's file)
export const APP_ROLES = defineRoles({
  reviewer: { label: 'Reviewer', rank: 150, like: 'member', tone: 'info' },
})
export const contracts = buildKitContracts(CONTRACT_UNITS, APP_ROLES)
declare module './kit/registry' {
  interface KitRegistry { units: typeof CONTRACT_UNITS; roles: RoleKeyFrom<typeof APP_ROLES> }
}
// apps/web/src/kit.ts: the matrix, then the role's own cells like any role's
const roles = withCells(withAppRoles(kitRoles, contracts.roles), 'reviewer', { AgentRun: [...] })
```

The kit ships `APP_ROLES = defineRoles({})`. It lives in shared, not in `kit.ts` as the design
sketched (`kit.roles.add(...)`): the browser and the CLI need the role set (labels, pickers, request
schemas), and they never see the server's composition. `kit.ts` only adds the declared roles to the
matrix (`withAppRoles`) and changes their cells.

**Registry shape** (`@rocketflare/shared/kit/roles`). An `AddedRole` has a `label`, a `rank`, a
`like` (`'admin' | 'member'`, its starting cells, properties and unit grants), and optional `tone`,
`invite`, `idp`, `countsAsMember`, `seesAllRows` and `unitGrantsAs` (`RoleBase | null`).
`buildRoleContracts` resolves every role, built-in or added, to a full `RoleContract` and returns
`contracts.roles`:
- `keys` (rank order) and `definitions`;
- `roleSchema`, `assignableRoleSchema` and `idpRoleSchema`;
- `joinRole`.

It refuses a built-in name or `globalAdmin`, a malformed key, a rank of 300 or more, an unknown
base, an empty label and a join role nobody may be given. `RegisteredRole` is the app's union
(the kit's four with nothing registered). Typing proofs: `type-tests/kit-fixture/{roles,units,
registry,contracts}.ts` and `kit-alone/contracts.ts`.

**Storage.** No migration. The two columns were already `text`; the drizzle `{ enum }` typing
became `$type<RegisteredRole>()`. `db:generate` reports no change, and the live run's migrations
are byte-identical.

**Inventory: every closed role set on the base, and how it learns an added role.**

| Site (base) | Was | Now |
|---|---|---|
| `tenants.ts` `tenantRoleSchema` / `membershipRoleSchema` on every contract | the kit's three / four | responses: `heldRoleSchema` (lenient: a stored role the app dropped still lists); requests: `*SchemaFor(contracts.roles.assignableRoleSchema)` built per request (`validateFor` + `requestRoleContracts(c)`); the static schemas stay the kit's four |
| `ROLE_LABELS` / `roleLabel` | four labels | `definitions[role].label` via `useRoleLabel` / `RoleBadge` / `roleLabelIn`; deprecated |
| `MEMBERSHIP_ROLES` / `INVITATION_ROLES` column enums | closed TS enums | `$type<RegisteredRole>()`; deprecated |
| `invitations.ts` `ROLE_RANK` (accept never demotes) | literal ranks | `roleRankIn(contracts.roles, …)` |
| `domains.ts` rank (a domain grant raises a member) | literal | registry rank |
| `idp.ts` `idpAppRoleSchema`, `OIDC_ROLE_MAP`, `plugins/api/identity.ts` enum | `admin \| member` | `contracts.roles.idpRoleSchema`; an unregistered target or `owner` refused at config load (golden message built from the enum's options) |
| join role (`services/auth.ts`) | `'member'` | `joinRoleOf` → `contracts.roles.joinRole` |
| `UnknownRoleError` | a stored unknown role threw | an empty ability (`unknownRoleOf`), a warning, a `member.role_unknown` row; deprecated |
| UI `ASSIGNABLE_ROLES`, People, InviteModal, ApproveRequestModal, admin access requests | `tenantRoleSchema.options` | `offeredRoles` / `assignableRolesFor(actor, roles)` from the contracts |
| `HomeTeam` `ROLE_ORDER`, activity words | the kit's three | the contracts' keys; an unknown role yields no word ("a"/"an" chosen) |
| the run nudge (`runAudience` on `kitRoles`) | kit matrix | the app's matrix, threaded through every caller (below) |
| **kept**: `services/admin.ts` `NON_MEMBER_ROLES` (the global console's member count) | `support` excluded | unchanged: a SQL list with no matrix in reach; wrong only for an added role declared `countsAsMember: false` |
| **kept**: the example plugin's `api/sso.ts` role enum | `admin \| member` | the plugin's own shape |
| **kept**: DomainAccess labels; dev-account labels | | domain-grant roles, not membership roles; built-in only |
| CLI | raw key printed, lenient parse | unchanged, already right |

**Every surface, first-class.**
- **Invitations:** offered by whoever holds `manage Invitation`, at any assignable role, and
  accepted; accepting never lowers a membership by rank.
- **Role changes:** to and from the added role.
- **IdP:** `OIDC_ROLE_MAP` maps to it, reconcile writes it, and the session shows it.
- **Access requests:** approved at it.
- **Join role:** app-chosen, through `buildRoleContracts`'s options.
- **Principals:** API keys, MCP and a run's requester compile it like any role.
- **Session and UI:** label, tone, pickers, guards (by ability) and Home's counts.
- **Activity:** `recordActivityAs` words.

All proved in `tests/api/roles-added-role.test.ts` (11 cases) and `tests/ui/roles-added-role.test.tsx`
(6), under a fixture app built from `withAppRoles` + `withCells`, with no kit file edited. The
refusals are `tests/config/added-role-refusals.test.ts` (7), and the rules-to-SQL agreement covers
the added role's generated cells.

**Unknown stored role.** A role the app's matrix lacks (declared once, then removed while rows
still hold it) compiles to an EMPTY ability: no cell, no unit grant, no feature, never another
role's rules. `unknownRoleOf(ability)` names it. `middleware/auth.ts` logs a warning once per
isolate (a capped set) and records a `member.role_unknown` activity row with a null actor; the
code says why. The roster still lists the person, with the stored key as a locked option, and an
owner's PATCH gives them a role that exists. This is proved end to end ('ghost': empty
permissions, 403, one activity row, the owner's repair).

**Units.** A unit's grant for an added role is the unit's own entry when it names the role, else
its `unitGrantsAs` base's (default: `like`), run with `role` set to that base (`grantOf`).
`holdsIn` keeps reading the core matrix on the role held. **Plugin-offered roles: not built** (a
plugin cannot declare a role; only the app does), recorded in CONCEPTS' known gaps.

**The nudge gap, closed.** `nudgeSubject(db, realtime, run, matrix)` and
`runAudience(db, run, matrix)` take the app's matrix. Every caller threads it from the unit list
it already holds:
- `enqueueRun`, `requestCancel` and `requestCancelOne`;
- `expireParkedRun`, `sweepRun` and `cancelIdleRuns`;
- `claimStep` / `finishStep` options, `executeRun`, `settleOnRead`, sweeps;
- a suspension's cancel (`TenantSuspendedContext.units`) and `cancelChildren`.

The audience also counts a role that reads every run without administering it, for a tenant-wide
run, so an added role hears what `canSeeRun` shows it. `cancelRunAs` (public) keeps its signature:
`units` is optional, and without it the matrix is the one the caller's ability was compiled from
(tested).

**No role added: behaviour-frozen.**
- **Suites:** the full gate is green. The roles golden, slice 2 and 3 pins and route-conformance
  tests pass unchanged, apart from the separately merged plugin-indifference fix.
- **Live run** (own `pgvector:pg17` on :47432, `wrangler-dev.mjs` on :47801/:47802,
  `DEV_WORKERS_AI=off`, each side on a freshly migrated, base-seeded database): 168 calls, 0
  differences in status, body or key order.
  - Accounts: owner, admin, member, the global admin and support mode.
  - Calls: session, roster, invitations at every role (bulk too), five accepts, role changes in
    every direction, an access request approved four ways, rejected and refused at `boss` and
    `support`.
  - Signup: `SIGNUP_MODE=open` as a new workspace (multi) and as an auto-join (single).
- **With `reviewer` added** (a second server):
  - invites by owner and admin are 201, by member 403; `boss` is 400;
  - accept, roster and session show reviewer; role changes work both ways, and an approval at
    reviewer works.
  - Headless Chrome: the owner is offered Owner/Admin/Reviewer/Member, the admin
    Admin/Reviewer/Member, the badge reads "Reviewer" (`badge-info`), Home reads "3 reviewers",
    and there are no console errors.

**Mutation table** (each mutated, its test run, reverted; all caught):

| Mutation | Caught by |
|---|---|
| request role contracts from the kit, not the app | api: invitation, accept, roster |
| an added role compiled to its base's ability | api: principals, runs list |
| `like` ignored for unit grants | api: unit grants |
| an added role allowed owner governance | api: backstops; config: refusal |
| rank ignored on accept | api: never demotes |
| an unknown role given member's ability | api: ghost |
| the IdP map accepting an unregistered role | api: IdP |
| the picker offering owner to an admin | ui: two cases |
| the nudge on `kitRoles` | api: nudge (`requestCancel` and `cancelRunAs` without `units`) |

**Ledger and public API.**
- Rows: 71 added (the `kit/roles` module, the `*SchemaFor` builders, `withAppRoles`,
  `roleContractsOf`, `declaredRole`, `KIT_ROLE_CONTRACTS`, `unknownRoleOf`,
  `requestRoleContracts`, `validateFor`, `useRoleLabel`, `activityGroupSentenceIn`, `APP_ROLES`),
  about 182 changed (role-typed contracts and the run functions), 0 removed.
- Deprecated: `ROLE_LABELS`, `roleLabel`, `NON_MEMBER_ROLES`, `MEMBERSHIP_ROLES`,
  `INVITATION_ROLES`, `UnknownRoleError` and `ASSIGNABLE_ROLES`.
- `--registries` needed a fix in `scripts/lib/ledger-hash.mjs`. An app's registration spells the
  union `RoleKeyFrom<…>`, so a union named by an alias in `kit/registry.ts` is now written by that
  alias (`ref:RegisteredRole`) whatever alias the checker kept. Result: 0 rows differ, 0 exempt.
- The plugin API is unchanged (861 members); the example's hashes are refreshed.
- Kit checks: `kit:boundaries` passes (37 of 38 covered; the actor-rule baseline stays at 50),
  `kit:thin-pages` reports 0 of 78, and `design:lint` passes.

**Bundle.** Kit alone: start-up 195.8 kB JS gzip (+0.7 kB of the example plugin) against 196.0.
The two CI canaries took the kit's share of the start-up set to 196 660 bytes, and all seven
plugins to 196 825 (+12.1 kB of plugins), over 196 000. The owner set the ceiling aside for now, so
`startUp.jsGzipBytes` is 197 500 with a note to revisit it before 1.0. Home beyond start-up is
23.9 kB against 24.0. With `reviewer` added, start-up is 196.9 kB. The other bundle checks are
unchanged.

**Plugins.** These were run on the final code in a scratch clone (`/tmp`, deleted; its test
database dropped by exact name). The plugins were installed as `kit.yml`'s plugins job does:
`plugin add … --apply --allow-dirty`, then `db:generate --name plugin-<id>-<version>`.

```
Plugin      analytics@3.17.0 — Analytics
Plugin      web-knowledge@3.17.0 — Web knowledge
Plugin      inbox@3.16.0 — Inbox
Plugin      connectors@3.16.0 — Connectors
Plugin      guide@3.16.0 — User guide
Plugin      sites@0.13.1 — Sites
Plugin      sso@0.11.0 — Single sign-on
```

The sites and sso plugins came from the local commercial checkout. guide needed a second attempt:
the clone cache of the plugins repository lacked the tag's files.

| Run | No role added | `reviewer` added (`APP_ROLES` + `withCells` in the scratch `kit.ts`) |
|---|---|---|
| whole `pnpm test`, two canaries, suite under postgres | evals 50, cli 282, api 2213, rest 6405, driver 20 under neon; 1 timeout (`agent-run-settled` "depth limit", 20 s under load; 3–7 s alone, the same on the base) | — |
| `plugin check` (seven) | 8 check out | 8 check out |
| typecheck | clean | clean but `tests/kit-only/config-type.test.ts:106` (kit-only: pins the kit's `OIDC_ROLE_MAP` literal type) |
| plugins' own tests (api / ui / config) | 875 / 355 / 718; 1 sites timeout (`sites-forms-cli`) | 875 / 355 / 718 |
| web api (seven) | 4204 of 4206; 2 sites cron tests timed out under the full suite, both pass alone (16 s) | 4206 |
| web ui / config / driver | 1467 / 2835 / 20 | 1467 / 2835 / 20 |
| kit-only | 5 fail, all from the five non-canary plugins (their crons in the tomls, `kit-only-mentions` of the sites and sso docs) | the same 5, plus `config-golden` (its OIDC message now names `reviewer`, expected) and one 60 s timeout that passes alone (2 s) |
| `kit:boundaries` | ok | ok |
| `plugin-api-doc` | unchanged, 861 members | unchanged |

An earlier run, at `d9e2eeb8` with `reviewer` added, found kit code and shipped tests that
assumed the kit's four. They are fixed in `a7425b2c`, and the run above is clean after it:
- the seed's membership helper typed to three roles (a typecheck failure in any app adding a role);
- `permissions`, `role-rules-backstops` and `roles-administer-without-reading` typed by the
  registered union (they now name `BuiltInRole` or a loose matrix);
- `dev-accounts`;
- `members-access` and `people` pinning the whole picker, and the home pin's `team.roles` (they
  now pin the kit's four only);
- this slice's own fixture key `reviewer`, which collided with an app that adds `reviewer` (now
  `fixtureReviewer`).

The plugins read an added role without failing, but count or address it in their own way (step 11
findings below).

**Stale in the design.**
- The role is declared in shared (`APP_ROLES`), not with `kit.roles.add`: the browser and the CLI
  need it.
- "Plugin-offered roles in `plugin add` / `plugin check`" was not built.
- The property checks the design gave slice 4 were slice 3's (`checkMatrix` already reported a
  missing property).
- The thirteen nudge callers became one required `roles` parameter on kit-internal run functions.
- "Guards" needed nothing: they read the ability.
- The design's "every schema is identical with no role added" holds for the requests' accepted
  sets. The response schemas became lenient (`heldRoleSchema`), which accepts more but answers the
  same bodies.

**For slices 5–6, the replant and step 11.**
- **Slice 5:** testkit actors should build through `buildAbility`, so `abilityRoles` finds the
  matrix (`cancelRunAs` without `units` and `rolesOf` depend on it). A conformance case per added
  role can reuse the fixture in `roles-added-role.test.ts`.
- **Slice 6:**
  - CONCEPTS §1 ("An app adds roles") and `permissions/CLAUDE.md` ("An app's own roles") are
    written;
  - `rf-how-do-i` "add a role" and `rf-design`'s role question remain;
  - `services/agents/CLAUDE.md` is at 39,966 of 40,000 characters after tightening.
- **Replant:** §18's note (declare the key in `APP_ROLES`, drop the enum edits, no data
  migration).
- **Step 11:** no plugin fails with an added role. A static scan finds spots that ignore one:
  - analytics' `tenant-users` cube has fixed owner, admin and member counts, so an added role is
    only in the total;
  - inbox's knowledge service picks `'owner'` by name;
  - guide's audiences are `['member', 'admin']`, derived from `isAdmin`;
  - the vendored example plugin's `api/sso.ts` has a closed `z.enum(['admin', 'member'])`.

  Kit-only pins that fail with an added role are the kit's own (`config-type`, `config-golden`),
  and a copy never runs them. Kit-only also fails five tests with the five non-canary plugins
  installed (their crons, and their docs naming kit-only scripts), with or without a role.
- **Decisions:**
  - the global console's member count (`NON_MEMBER_ROLES`) for an added role declared
    `countsAsMember: false`;
  - whether a plugin may ever offer a role;
  - the start-up ceiling before 1.0.

### Slice 5. Tests and the test kit (`kit/s12-5-testkit`)

An app that replaces a cell, turns a property off or adds a role edits NO kit test file. What
holds under any matrix is a conformance suite the app runs over its own matrix; what the kit's
default cells say is pinned where the kit expects them.

**Three buckets, by reading every role test, then proved by running the shipped suites under three
non-default matrices.**

| File | Fate |
|---|---|
| `tests/config/permissions.test.ts` `MATRIX` (cell by cell), "support accesses every feature" | **kit-only** → `tests/kit-only/default-matrix.test.ts`, compiled over kit-core's unit alone |
| `tests/config/role-matrix.test.ts` "emits no inverted or field rule, and conditions only on the member's own records", "with no actor, a conditional rule matches nothing" (the member's exact rules) | **kit-only** → `default-matrix.test.ts`; the invariant itself is conformance R6/R8 |
| `tests/config/permissions.test.ts` rest (global admin, feature injection, effective role, pack round trip) | **stays**, iterating the app's registered roles (`kit.contracts.roles.keys`), feature access by `platform` |
| `tests/config/role-matrix.test.ts` rest (`checkMatrix` refusals, properties, the compile's global admin, where the matrix lives, a narrowed fixture app, unit-grant confinement, typing) | **stays**: each builds its own matrix from `kitRoles`; the fixture comparisons read `kitDefaultUnits()` (the kit's cells + the app's roles), not the app's matrix |
| `tests/api/roles-surfaces.test.ts` | **conformance-shaped, stays**: iterates every registered role (was the kit's four) |
| `tests/api/rules-sql-agreement.test.ts`, `role-rules-backstops.test.ts`, `added-role-refusals`, `roles-added-role` (api + ui) | **stay**: they build their own matrices |
| 51 DB-backed files whose expectations are the kit's cells (access-visibility, agent-hitl, agent-interrupt-routes, agent-models, agent-run-{access,domains,routes,rules,settled,subject}, agent-runs{,-non-exclusive}, agent-stats, agui-projection, ai-config{,-rules}, ai-prompt-models-rules, ai-reads-rules, ai-routes-guards, document-{reembed,upload}, domain-{access,grants}, domains-untouched, feedback, ingest-retrieval, knowledge-{document-rules,facts-visibility,promote,structure}, members, owner-of-record-pins, plugin-events, prompt-visibility-rules, role-rules-{authority,principals,reads}, roles-chat-only-member, roles-fixture-app, roster-readiness-pins, route-conformance, run-access-pins, run-requester, security/{agent-run-exclusive-slot,knowledge-visibility-readers}, testkit, example-sales; ui documents-page, people, members-access, permission-gates) | **pinned**: `withKitDefaultRoles()` at the top. A deviation from the design's "kit-only": the kit-only project has no database, so a DB-backed test of the kit's cells cannot move there; pinned, it is a kit test the app runs unchanged. In Phase B these are the packages' own tests |
| new: `@testkit/conformance/roles` | **conformance**, run over the app (`roles-conformance.test.ts`) and over four matrices (`roles-conformance-matrices.test.ts`) |

**The suite** (`tests/kit/conformance/roles.ts`, `conformance('roles', …)`): R1 the matrix passed
`checkMatrix`; R2 contracts and matrix name the same roles, labelled, platform roles not
assignable, nobody IdP-assigned `owner`; R3 owner manages `Tenant`, `TenantMember`, `Invitation`
unconditionally; R4 no tenant role reaches a platform subject, the platform role only `access`; R5
a platform role answers nothing the kit's does not; R6 no inverted rule on a core subject; R7 a
condition never widens its cell; R8 with no person (none, or a system actor) a rule naming the
person matches nothing — compared with the same cells minus those rules; R9 an unknown role gets
nothing and is named; R10 the global admin manages all; R11 packed rules answer as the server, on
every shaped record; R12 another tenant's record is refused first; R13 a field rule reads only its
fields. Over the database: D1 SQL equals instance on generated runs, documents and files for every
role, with and without the platform flag; D2 no role but owner makes, unmakes, removes or invites
an owner, and the last owner stays; D3 every role reads only its own roster. Every expectation is
derived from the matrix handed in; the four matrices: the kit's, a chat-only member, admins who
administer without reading (`seesAllRows: false` + the member's run cell), an added role.

**The zero-edits proof.** A scratch clone per matrix (`src/kit.ts` and `APP_ROLES` edited as an
app would, `pnpm web roles:table` regenerated), then the shipped suites only (`api ui config
driver`, never `kit-only`). Before the pins: chat-only 82 failures in 28 files, admins-without-
reading 96 in 28, added role 0. Each was resolved by moving the test to its bucket (above), never
by loosening it. Two more found on the pinned branch: `prompt-visibility-rules` compiled its
abilities at collection, before the file's pin (they compile when read now); and the two example
domains' tests reached `tests/helpers` directly (the unit boundary check refuses it: they use
`@testkit/integration`, and example-hr asks the app for the other domain). Final run, on the branch
head, the shipped suites under `postgres` (api, ui, config, driver): chat-only 6543 passed, 0
failed (491 files); admins-without-reading 6543 passed, 0 failed; added role 6546 passed, 0 failed
(6 skipped in each, the kit's own skips). Typecheck: clean for the first two; with the added role
only `tests/kit-only/config-type.test.ts` fails, a kit-only file a copy never has.

**Test kit actors** (published signatures only widen):

| Maker | Before | Now |
|---|---|---|
| `makeRequestCtx` | ability without an actor (a conditional rule matched nothing); `isAdmin`/`isOwner` by role name; `role: MembershipRole` | ability through `buildAbility` WITH the person (`session`, or `apiKey` with `apiKeyId`); `isAdmin`/`isUnitAdmin` = `seesAllRows`, `isOwner` = `isOwnerLevel`; `role: RegisteredRole` |
| `makeToolCtx`, `makeAgentToolContext` | `actor` only when given; `can` only when given | `actor` always: the requester (`runRequester`) when `userId` is set, else the unit's system actor; `role` (any registered role) answers `can` from the app's matrix; `unit` |
| `makeJobCtx`, `makeCronCtx`, `makeEmailCtx`, `makeWorkflowCtx` | kit-core's system actor | the same by default; `unit` names another |
| `linkUserToTenant`, `createTestTenantWithUser`, `rulesFor` | `MembershipRole` | `RegisteredRole` (the same type; named for what it is) |
| `@testkit/integration` | — | `withKitDefaultRoles`, `withRoleMatrix`, `appRoleMatrix`, `kitDefaultRoleMatrix` |

One answer moves with no option: a member's `makeRequestCtx` now answers `true` on their own run
(it answered `false`, the actor missing). No published plugin's test depends on it (the seven-plugin
run). `asRole` was not added: `role` is one option on every maker already.

**The roles table.** `rolesTable(matrix)` (`src/permissions/roles-table.ts`, public kit-core
module `permissions/roles-table`); `apps/web/scripts/roles-table.ts` (an app file, shell) writes
`docs/roles-table.md` (`pnpm web roles:table`, `--check`); `tests/config/roles-table.test.ts`
fails when the committed table is not `rolesTable(kit.roles)`, and renders a fixture matrix's
conditions, field rules, properties and an added role.

**`units:hooks`** (`tests/kit/conformance/units-hooks.ts`): U0 kit units first; U1
`onTenantCreated` after the commit, list order, a throw swallowed; U2 `onTenantSuspended` after
the status write, before the status hooks, a throw fails the suspension (status stays), not on
reactivation; U3 `onTenantStatusChanged` both ways, a throw logged; U4 `onMembershipEnded` inside
the removal's transaction, a throw rolls it back; U5 `onTenantDeleted` in order, a throw logged and
the next runs; U6 `onUnitToggled` only the toggled governed unit. Driven through
`createTenantForUser`, `setTenantSuspended`, `removeMember`, `runTenantDeletedHooks`,
`runUnitToggledHooks` with recording fixture units after the app's. Stated, not driven:
`onJobDropped` (the job's own unit, before the ack; covered by the jobs consumer tests) and the
seed hooks. Conformance: 39 of 39.

**Mutations.** Each run in a scratch clone over the four matrices plus this app (80 cases):

| # | Broken | Caught by |
|---|---|---|
| M1 | compile drops a condition (a conditional rule widened to every record) | R8 (5 of 5 implementations) |
| M2 | compile drops a field rule | R13 (the chat-only member, the one matrix with a field rule) |
| M3 | compile adds an inverted rule on a core subject | R6 (5 of 5) |
| M4 | an unknown role compiles as member | R9 |
| M5 | the global admin loses `manage all` | R10 |
| M6 | `tenantInstance` no longer refuses another tenant | R12 |
| M7 | `rulesToSql` ignores the rules | D1 |
| M8 | the owner backstop on removal is gone | D2 |
| M9 | packed rules drop their conditions | R11 |
| M10 | no actor resolves a condition as matching everything (fail open) | R8 |
| H1 | `onTenantCreated` without its try/catch | U1 |
| H2 | `onTenantDeleted` in reverse order | U5 |
| H3 | an `onMembershipEnded` throw swallowed (no rollback) | U4 |
| H4 | `onUnitToggled` runs every unit | U6 |
| H5 | an `onTenantSuspended` throw swallowed | U2 |

Invalid matrices: all seven refused by `checkMatrix` at start (7 of 7); with its throw removed,
the suite catches each: B1 owner reads invitations only → R3; B2 member manages users → R4; B3
support gains MCP settings → R5; B4 admin made a platform role → R2; B5 an undeclared role → R2;
B6 support manages all → R4, R5; B7 owner manages invitations only when they sent them → R3.

**Leftovers.** The admin console's member count leaves out the roles the matrix marks
`countsAsMember: false` (read from the matrix the console's ability was compiled from); a stored
role the matrix lacks still counts. `agent-run-settled` "depth limit": 817 ms alone (1.8 s in the
full run); no test in `api ui config` is over 3.5 s in a full verbose run, so none was split.

**A copy without the examples.** A clone renamed by `scripts/rename.mjs`, both example domains
removed by `docs/ADAPTING.md` §2 to the letter (the seven trees, the lines in the five `app*.ts`
lists, the two surfaces), `unit-doors`, `lint:fix`, `db:generate` (`0049_remove-example-domains`:
the two tables and their policies dropped): `pnpm gate` passes. Doing it found three defects, each
fixed: the emptied `app-schema.ts` is not a module (it keeps `export {}`, now in the steps); the
emptied lists fail the formatter (`pnpm lint:fix`, now in the steps); and
`inventory-public-functions.test.ts` failed typecheck on the empty generated list (typed now).
The tests that named the examples were fixed earlier on this branch (`6e51df43`).

**The plugins.** The seven, unmodified, installed as kit.yml installs them: `plugin check` (8 check
out), typecheck, every plugin's api, ui and config tests, `driver` and `kit:boundaries` pass;
with the two CI canaries (analytics 3.17.0, web-knowledge 3.17.0) the whole web suite passes: 6420 + 2308
+ 20 tests (433 + 195 + 3 files, kit-only included) under `postgres`, then `driver` under `neon`.

**Stale in the design.**
- "Default matrix → kit-only": a DB-backed test cannot move to the DB-less kit-only project; it is
  pinned per file instead (`withKitDefaultRoles`).
- The route conformance suites encode the kit's member ("a member reads the AI settings"): the
  run file is pinned. They should take the matrix and derive, like the roles suite (slice 6 /
  Phase B).
- `{ matrix: kitRoles }` per maker became a per-file pin (`withRoleMatrix`), because the request
  path reads kit-core's unit, not a maker option.
- `registeredRoles()` is `kit.contracts.roles.keys`; no new helper.

**For slice 6 and the replant.**
- A copy that edited kit role tests: the porting note says which edits disappear (the kit's files
  now pin the kit's cells themselves).
- A copy regenerates `docs/roles-table.md` after the upgrade (its own matrix).
- `NON_MEMBER_ROLES` is still exported (deprecated); nothing in the kit reads it.
- The route suites' member assumption (above).

### Slice 6. The docs (`kit/s12-6-docs`)

Docs only; no behaviour changed. Two code comments were corrected (the `roles.ts` header still said
no role beyond the four may exist; `packages/shared/src/permissions.ts` still placed the matrix in
`abilities.ts`), and `dev-account-label.ts`'s comment no longer promises renamed labels.

**Where the guide lives.** `docs/ROLES.md`, its own file, linked from CONCEPTS §1, ADAPTING §3 and
§3b, `permissions/CLAUDE.md`, `plugins/CLAUDE.md`, SETUP 2.3c, README, `rf-how-do-i`, `rf-design`
and `rf-upgrade`. Not CONCEPTS: it states rules and points at detail, and §1 is already the longest
bullet list in the file. Not ADAPTING: it is the rename-and-first-features walk, and a role change
is neither. The guide is a how-to with a reference table of refusals, the same kind of document as
`docs/RLS.md` and `docs/EVALS.md`, and it sits beside `docs/roles-table.md`, which it explains.

**How each example was checked.** Every snippet was pasted into the app's own files in this
worktree (`APP_ROLES` with `reviewer` and a below-member `auditor` with `invite: false` and
`unitGrantsAs: null`, the `joinRole` option, and in `src/kit.ts` the member's agent-list and
own-runs conditions, the roster field rule, the auditor's cells and `withProperties(admin,
seesAllRows: false)`): `pnpm typecheck` clean but the known kit-only `config-type` pin; the roles
conformance suite (16 cases) passed over that matrix; `pnpm web roles:table --check` exited 2, as
the guide says. A scratch config test ran each snippet through `checkMatrix` (accepted) and 21
invalid matrices and 5 invalid declarations, whose messages the refusal tables quote. All reverted.

**The slice 1–5 notes, ticked.**

| Note (slice) | Done |
|---|---|
| CONCEPTS section on permissions end to end; reverse "no conditions" (design row 6) | §1 already said conditions exist (slices 2–4); now points at the guide, and its stale "drops or adds a role" and "cannot condition a cell" corrected |
| `rf-how-do-i` "narrow a role / add a role" (design; slices 4, 5) | a hand-off section, the trigger words in the description, the subject trap and plan template corrected |
| `rf-design` asks about roles (design; slice 4) | `shape.md` §2 asks the role question with the three tools and the non-negotiables; `design.json` `roles` gains `new`, `key`, `like`, `differs` |
| The replant step (design; slices 4, 5) | §18 "Roles" rewritten: every kind of hand edit and where it goes |
| Slice 2: "slice 6 owns the CONCEPTS section" | the guide, and §1 points at it |
| Slice 3: CONCEPTS §1/§2 and `permissions/CLAUDE.md` describe properties | checked; the CLAUDE.md matrix table lacked `McpSettings` (added) |
| Slice 4: `services/agents/CLAUDE.md` at 39,966 characters | not touched |
| Slice 4: step 11's four places that ignore an added role | Known gaps in the guide and CONCEPTS §1, plugins described by behaviour, not named |
| Slice 4: decisions (`NON_MEMBER_ROLES` count; plugin-offered roles; start-up ceiling) | the first was settled by slice 5 and the name removed by N-REST; the other two listed in §22 as open |
| Slice 5: a copy that edited kit role tests — say which edits disappear | `roles-tests-testkit.md` holds it; the three other fragments that told a copy to edit or re-record pins now point there |
| Slice 5: a copy regenerates `docs/roles-table.md` after an upgrade | in the fragment, and in `rf-upgrade` §5 (what a failing table test means after an upgrade) |
| Slice 5: `NON_MEMBER_ROLES` still exported | stale: N-REST removed it; `extensible-roles.md` says deprecated-then-removed |
| Slice 5: the route suites' member assumption | a known gap in CONCEPTS §1 and the guide |

**Corrected elsewhere.** CONCEPTS §1 (roles bullet, OIDC map, known gaps), §7 (role labels, CLI
gap), §9 (who an `approvers: 'admin'` ask reaches); ADAPTING §3 (the CASL row, a role row, step 3
"add the subject in `abilities.ts`", §3b "set `ROLE_LABELS`"); SETUP 2.3c and the `OIDC_ROLE_MAP`
comments (both tomls, their kit-only snapshots, `.dev.vars.example`); README; root `CLAUDE.md`
(architecture line); `permissions/CLAUDE.md` (vocabulary path, "a role added" refused, McpSettings);
`ui/CLAUDE.md` (`ROLE_LABELS` unexported, the UI's `isAdminLevel`); `plugins/CLAUDE.md` (grants for
added roles, `isAdmin` is `seesAllRows`); `.claude/rules/testing.md` (`permissions.test.ts` no
longer holds the matrix); `rf-traces` (403 is "holds no `read Trace`"); `example-orders.md`.

**Porting fragments.** Contradictions a copy would have read in one release, each fixed in place:
`roles-matrix-as-data` said a role added or a condition stays a recorded edit and `checkMatrix`
refuses an added role, and that `permissions.test.ts` should be edited to the copy's matrix;
`roles-conditions` said its pins fail on purpose for a differing matrix; `roles-rules-read-the-matrix`
said to re-record the role pins with `ROLE_PINS_WRITE=1`; `extensible-roles` listed four names as
deprecated that the same release removes, and gave the rank as "between 100 and 300" (a role below
member is allowed); `roles-tests-testkit` counted 50 pinned files (51); `core-narrowed` named
`isUnknownRoleAbility`, which does not exist (`unknownRoleOf`).

**Findings for the owner.**
- Built-in role labels and tones cannot be changed by an app: `BUILT_IN_ROLE_CONTRACTS` is fixed,
  `defineRoles` refuses a built-in key, `buildRoleContracts` takes only `joinRole`. ADAPTING used
  to tell a copy to set `ROLE_LABELS`, now unexported. A copy that renamed `admin` keeps a patch.
  A `labels` option on `buildKitContracts` would close it.
- The login page's dev-account buttons read the deprecated `roleLabel`.
- A kit release that adds a core subject reaches a narrowed or added role (`withCells` merges over
  the kit's cells): the fail-closed rule is unbuilt, and only the roles table's diff shows it.
- `AddedRole.rank`'s comment says "above member's 100"; the code allows any rank below 300 (the
  design wanted a role below member).
