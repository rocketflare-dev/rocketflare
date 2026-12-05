---
breaking: false
migrations: []
areas: [api, ui, docs]
touches_surfaces: [feature-agents]
requires_surfaces: []
manual: true
---

## What changed

A role check in a service now reads the role matrix or a role property instead of a role name, so a copy that edited one writes it as a matrix cell or property in `kit.roles`.

- A role carries three properties beside its cells (`packages/kit-core/src/permissions/roles.ts`): `seesAllRows` (owner, admin, support), `platform` (support) and `countsAsMember` (owner, admin, member). `withProperties(matrix, role, { seesAllRows: false })` changes one. `checkMatrix` refuses a non-boolean and any change to a built-in role's `platform` or `countsAsMember`; `seesAllRows` is the app's. New helpers: `roleProperties`, `roleHolds`, `rolesThatCan`, `rolesWith`, `organisationAdmins`, `abilityRoles`; in `packages/kit-core/src/http/middleware/internal/permissions.ts`, `seesAllRows(auth, unit?)`, `holdsIn(auth, unit, action, subject)` and `rolesOf(auth)`.
- `isAdminLevel` is deprecated and answers as `seesAllRows`. It stays exported, from `@/plugins/api` too, which now also exports `seesAllRows`.
- The matrix is truthful for a member: the member cells no longer hold `read ApiKey` or `read ActivityEvent`, which every service already refused. A member's session loses those two rules, and the UI no longer offers the screens that answered 403 (the activity link and Home's activity part read `read ActivityEvent`, Home's spend `manage AiConfig`, the `'admin'` nav guard `manage TenantMember`). No request answers differently.
- Moved to the matrix, each answering as before under the kit's matrix: the row-visibility bypass, unit opening and prompt visibility (`seesAllRows`); the activity feed, the audit export and Home's activity (`read ActivityEvent`), Home's spend (`manage AiConfig`), the tenant rename and settings (`manage TenantMember`), each on the tenant role in the core matrix; who may issue an invitation, which accept and sign-up re-check and a demotion revokes (`manage Invitation`, platform roles out, an owner invitation still needs an owner); who is told a member joined (`organisationAdmins`); MCP's "may always connect" (`manage McpSettings`) and its support refusal (`platform`); Home's team counts (`countsAsMember`, `platform`).
- A run's admin (`isRunAdmin` in `packages/kit-agents/src/runs/internal/visibility.ts`) is the role held in the run's unit having `seesAllRows` and an unconditional `update AgentRun`. `runAdminRoles(matrix)` is the same as membership roles, read by `runAdmins`, `recipientsFor`, `notifyApprovers`, `runSendReminders`, `runAudience` and `addressedToSql`, each of which takes the matrix now.
- Signatures that gained the matrix: `roleMayIssue(roles, issuerRole, role)`, `rolesNotIssuableBy(roles, role)`, `issuerMayIssue(roles, issuer, role)`, `hasPendingInvitation(db, roles, email)`, `acceptInvitation`'s `input.roles`, `mayConnect(policy, role, groupIds, roles)`, `recipientsFor(…, ask, matrix)`, `runAdmins(db, run, matrix)`, `notifyApprovers(…, realtime, matrix, options?)`, `runSendReminders(db, agents, matrix, logger)`, `runAudience(db, run, matrix)`. `canAnswerAsk`'s `user.isAdminLevel` is `user.isRunAdmin`.
- What stays a role name is listed with its reason in the new `apps/web/tests/kit-only/role-name-comparisons.test.ts`: the owner backstops (only an owner assigns, removes or invites an owner, changes the slug or deletes; the last owner stays), the platform's support row, display and ordering. `packages/kit-core/tests/api/role-rules-backstops.test.ts` proves the backstops under a matrix granting them away, and `packages/kit-core/tests/api/roles-administer-without-reading.test.ts` an admin with `seesAllRows` off.

## How to apply

- Take the kit's `apps/web/src/permissions/{roles,abilities,index}.ts` and `packages/kit-core/src/http/middleware/internal/permissions.ts`, then the services listed above (`activity.ts`, `agents/{audit,asks,hitl,kit-unit,runtime,subject,sweeps,visibility}.ts`, `ai/home-spend.ts`, `access-sql.ts`, `auth.ts`, `feedback.ts`, `home.ts`, `invitations.ts`, `mcp/{caller,settings}.ts`, `member-ability.ts`, `members.ts`, `prompt-visibility.ts`, `tenant-admin.ts`), `packages/kit-core/src/http/middleware/auth.ts`, `apps/web/src/api/routes/invite.ts`, `apps/web/src/plugins/api/{ai,auth,http,index}.ts` and the UI files `ui/hooks/useNavGuard.ts`, `ui/lib/kit-nav.ts`, `ui/pages/home-sections.ts`.
- Where the copy edited a role check in one of those services (an `isAdminLevel`, a `role === 'admin'`, an `IN ('owner', 'admin')`), write the change as a cell in `kit.roles` (`withCells`) or a property (`withProperties`) instead, and keep the kit's service.
- Where the copy's own code calls `isAdminLevel`, call `seesAllRows` for row visibility, or ask the ability (`can(…)`, or `holdsIn` for a unit) for a power.
- Where the copy's own code calls one of the functions whose signature gained the matrix, pass `roleMatrixOf(units)` (a route's `unitsOf(c)`, a job's or cron's `ctx.units`) or `rolesOf(auth)`.
- Where the copy gave members `read ApiKey` or `read ActivityEvent` on purpose, put the cell back in `kit.roles`; the services still refuse a member both.
- Take the kit's tests `apps/web/tests/api/role-rules-{reads,authority,principals,backstops}.test.ts` with `apps/web/tests/api/__pins__/`, `packages/kit-core/tests/api/roles-administer-without-reading.test.ts`, `packages/kit-testkit/src/internal/pins.ts` and the edited `tests/config/{role-matrix,permissions,mcp}.test.ts` unedited: they pin the kit's cells themselves (the roles-tests-testkit note).

## Conflicts to expect

- `packages/kit-core/src/permissions/roles.ts` → the member cells for `ApiKey` and `ActivityEvent` are empty and every role gained properties → keep the copy's own cells, take the kit's properties and helpers.
- `packages/kit-agents/src/interrupts/internal/hitl.ts` → `tenantAdmins` filters by `runAdminRoles(matrix)` instead of `IN ('owner', 'admin')` → take the kit's.
- `apps/web/tests/api/role-rules-*.test.ts` pins → they run under the kit's default cells (`withKitDefaultRoles()`) whatever the copy's matrix says → take the kit's; never re-record them for the copy's matrix (the roles conformance suite checks that).

## Verify

- `pnpm test api packages/kit-core/tests/api/role-rules-backstops.test.ts packages/kit-core/tests/api/roles-administer-without-reading.test.ts` passes.
- `pnpm test config packages/kit-core/tests/config/role-matrix.test.ts packages/kit-core/tests/config/permissions.test.ts` passes.
- `pnpm gate` passes.
