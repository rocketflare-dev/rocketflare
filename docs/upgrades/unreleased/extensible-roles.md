---
breaking: false
migrations: []
areas: [shared, api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An app may add its own tenant roles beside owner, admin, member and support by declaring each once in `APP_ROLES`, and every kit surface reads it from there, with no kit file edited and no migration.

- `@rocketflare/shared/kit/roles` (new): `defineRoles`, `buildRoleContracts`, `RoleContracts`, `AddedRole` (`label`, `rank`, `like: 'admin' | 'member'`, optional `tone`, `invite`, `idp`, `countsAsMember`, `seesAllRows`, `unitGrantsAs`), `roleIn` / `roleLabelIn` / `roleRankIn`, `heldRoleSchema`, `BUILT_IN_ROLE_CONTRACTS`. `buildKitContracts(units, roles?)` carries them as `contracts.roles`; `KitRegistry` gains a `roles` key and `RegisteredRole` is the app's union (the kit's four with nothing registered).
- `packages/shared/src/units.ts` declares `export const APP_ROLES = defineRoles({})`, passes it to `buildKitContracts` and registers `roles: RoleKeyFrom<typeof APP_ROLES>`.
- Server: `withAppRoles(kitRoles, contracts.roles)` in `src/kit.ts` adds each role to the matrix as a copy of its base (then `withCells` like any role). `checkMatrix` also refuses an undeclared role, a declared one missing, an added role marked `platform` and an added role on `Tenant` beyond `read`. `roleContractsOf(matrix)`, `declaredRole`, `requestRoleContracts(c)`, `validateFor`.
- Requests validate roles against the app's set (`inviteMemberRequestSchemaFor`, `bulkInviteRequestSchemaFor`, `updateMemberRoleRequestSchemaFor`, `approveAccessRequestSchemaFor`, `decideAccessRequestSchemaFor`); responses read a held role leniently. The static schemas still accept exactly the kit's four.
- Accepting an invitation compares registry ranks; `OIDC_ROLE_MAP` maps to the app's IdP roles (an unregistered one or `owner` is refused at config load); the single-tenant join role is `contracts.roles.joinRole`; a unit's grants reach an added role through `unitGrantsAs` unless the unit names it.
- A run's subject nudge reads the app's matrix (`nudgeSubject(db, realtime, run, matrix)`), and its audience includes a role that reads every run. Kit-internal run functions take the matrix (`requestCancel`, `expireParkedRun`, `sweepRun`, `cancelIdleRuns`, `claimStep` / `finishStep` options, `cancelChildren`); `cancelRunAs` takes optional `units`.
- A stored role the app does not declare now compiles to an empty ability (was `UnknownRoleError`), is logged once and recorded as a `member.role_unknown` activity row, and stays editable in People.
- UI: `RoleBadge`, the new `useRoleLabel`, People's select, the invite and approve modals, Home's team counts and the activity words read `useContracts().roles`.
- `apps/web/vite.config.ts`: the start-up ceiling is 197 500 gzip bytes (was 196 000; a host with the published plugins measured 196 825), to be revisited before 1.0.
- `packages/kit-tools/src/seed/seed.ts`: the seeded membership takes any of the app's roles.
- Deprecated: `roleLabel` (shared `tenants`; `ROLE_LABELS` is no longer exported) and `ASSIGNABLE_ROLES` (UI). `NON_MEMBER_ROLES`, `MEMBERSHIP_ROLES`, `INVITATION_ROLES` and `UnknownRoleError` were deprecated here and are removed in the same release (the narrowing notes name each replacement).

## How to apply

- Take the kit's files named above: `packages/shared/src/kit/{roles,contracts,registry}.ts`, the shared request builders (`tenants.ts`, `access-requests.ts`, `auth.ts`, `admin.ts`, `home.ts`, `idp.ts`, `routes/*`), `apps/web/src/permissions/*`, `src/api/middleware/{auth,units}.ts`, the member, invitation and admin routes and services, `src/api/services/agents/*`, `packages/kit-core/src/config.ts`, and the UI files.
- In `packages/shared/src/units.ts` (the app's file) add `APP_ROLES = defineRoles({})`, pass it as `buildKitContracts`'s second argument and add `roles: RoleKeyFrom<typeof APP_ROLES>` to the `KitRegistry` augmentation. In `src/kit.ts` build the matrix as `withAppRoles(<your matrix>, contracts.roles)`.
- A copy that hand-added a role by editing the role enums: declare the same key in `APP_ROLES` (with a `like` base and a rank below owner's 300: member is 100, admin 200), drop the enum edits and give its cells with `withCells`. Stored rows keep working: roles are text, no data migration.
- A copy's own code calling the kit-internal run functions named above: pass the matrix (`roleMatrixOf(units)` or `kit.roles`).
- A copy's own role picker or label: read `useContracts().roles` (`useRoleLabel`, `RoleBadge`) instead of `ROLE_LABELS`. A copy that relabelled a built-in role in `ROLE_LABELS` ("Manager" for `admin`) has no setting for it yet: keep it as a recorded local edit of `BUILT_IN_ROLE_CONTRACTS` in `packages/shared/src/kit/roles.ts` (`docs/ROLES.md`, Known gaps).

## Conflicts to expect

- `packages/shared/src/units.ts` and `apps/web/src/kit.ts` → the app's own files gain the lines above → keep the copy's units and matrix, add the role lines.
- `packages/kit-core/src/permissions/internal/abilities.ts` → an unknown stored role no longer throws → take the kit's lines.
- `apps/web/src/ui/pages/settings/People.tsx`, `InviteModal.tsx` → pickers read the contracts → take the kit's lines, re-apply the copy's own layout.

## Verify

- `pnpm test api packages/kit-core/tests/api/roles-added-role.test.ts` passes (a fixture app's `reviewer` on every surface).
- `pnpm test ui apps/web/tests/ui/roles-added-role.test.tsx` and `pnpm test config packages/kit-core/tests/config/added-role-refusals.test.ts` pass.
- `pnpm db:generate` reports no change.
- `pnpm gate` passes.
