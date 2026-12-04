---
breaking: false
migrations: []
areas: [api, tests, testkit, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An app that changes its role matrix now edits no kit test: the kit's default cells moved to kit-only or are pinned per file, and a roles conformance suite checks the app's own matrix instead.

- `@testkit/conformance/roles` (new, `describeRoles`): what holds for ANY matrix an app composes — owner governs, no tenant role reaches a platform subject, a platform role only narrows, no inverted rule, a condition never widens its cell, nothing conditional matches without a person, an unknown role gets nothing, the global admin manages all, the session's packed rules answer as the server, a record of another tenant is refused, a field rule reads only its fields; and over the database, SQL and instance checks agree for every role, no role but owner makes or unmakes an owner, the last owner stays, and every role reads only its own roster. `tests/api/roles-conformance.test.ts` runs it over the app; `roles-conformance-matrices.test.ts` over four matrices (the kit's, a chat-only member, admins without `seesAllRows`, an added role).
- `@testkit/conformance/units-hooks` (new, `describeUnitHooks`): when each unit hook runs, with what, inside or after the transaction, what a throw does, in list order with kit units first, driven through the real dispatchers. `tests/api/units-hooks-conformance.test.ts` runs it. Every declared contract now has a suite.
- The default matrix table (`packages/kit-core/tests/config/permissions.test.ts`'s `MATRIX`, the compile's exact rules in `role-matrix.test.ts`) moved to `tests/kit-only/default-matrix.test.ts`. The DB-backed tests whose expectations are the kit's cells call `withKitDefaultRoles()` at the top (51 files), so they answer the same whatever the app's matrix. `roles-surfaces.test.ts` iterates every registered role.
- `@testkit/integration` publishes `withKitDefaultRoles`, `withRoleMatrix`, `appRoleMatrix`, `kitDefaultRoleMatrix`. The fixtures (`linkUserToTenant`, `createTestTenantWithUser`, `rulesFor`) are typed `RegisteredRole`.
- `@testkit/unit`: `makeRequestCtx` compiles its ability WITH its person as the actor (a member's own run now answers `true` where it answered `false`), and reads `isAdmin`/`isOwner`/`isUnitAdmin` from the role's properties; `makeToolCtx` / `makeAgentToolContext` always carry an actor (the requester when `userId` is set, else the unit's system actor) and take `role` (any registered role, answering `can` from the app's matrix); the background builders take `unit`.
- The roles table: `rolesTable(matrix)` (`@/permissions/roles-table`), written by `pnpm web roles:table` to `docs/roles-table.md`; `tests/config/roles-table.test.ts` fails when the committed table is stale.
- The admin console's member count leaves out the roles the app's matrix marks `countsAsMember: false` (was the fixed `NON_MEMBER_ROLES`); `listAdminTenants` / `getAdminTenant` take the matrix as an optional last argument.
- Shipped tests that failed in a copy that deleted the example domains no longer name them (`plugin-hand-built-contexts`, `config/contracts-carrier`, `config/ui-sources`, `ui/ui-entry-load-order`, `example-hr`'s grant test), and the removal steps include `node packages/kit-tools/bin/unit-doors.mjs`, `export {}` in an emptied `app-schema.ts` and `pnpm lint:fix` (`docs/ADAPTING.md` §2); `inventory-public-functions.test.ts` types the generated list, which is empty in an app with no domain.

## How to apply

- Take the kit's test files named above, `apps/web/tests/kit/conformance/{roles,units-hooks}.ts`, `packages/kit-testkit/src/fixtures/roles.ts`, `apps/web/tests/kit/{integration,unit}.ts`, `packages/kit-testkit/src/fixtures/auth.ts`, `apps/web/src/permissions/{roles-table,index}.ts`, `apps/web/src/api/services/{admin,admin-console}.ts`, `apps/web/scripts/roles-table.ts` and the `roles:table` script in `apps/web/package.json`.
- A copy that EDITED kit role tests to match its own matrix (a changed cell in `permissions.test.ts`'s `MATRIX`, an expectation in an api test flipped for its member): take the kit's version of each and drop the edit. The kit's files pin the kit's cells themselves now; the copy's matrix is checked by the conformance suite. The `MATRIX` table is gone from `permissions.test.ts`: a copy has no kit-only tests, so it carries no copy of it.
- Run `pnpm web roles:table` and commit `docs/roles-table.md`: it is the copy's own matrix.
- Take the kit's `docs/ROLES.md`, the one guide to changing what roles can do (cells, conditions, field rules, properties, added roles, every start-up refusal, what to run afterwards), and the role lines of `docs/CONCEPTS.md` §1, `docs/ADAPTING.md` §3 and `SETUP.md` 2.3c.
- A copy's own test that reads `ctx.actor` of a tool context and expected `undefined`, or a member's `can` on their own run from `makeRequestCtx` and expected `false`: it now gets the actor and `true`, as the app does.

## Conflicts to expect

- `packages/kit-core/tests/config/permissions.test.ts`, `role-matrix.test.ts` → the default cells left them → take the kit's.
- An api or ui test the copy edited for its matrix → the kit's adds `withKitDefaultRoles()` → take the kit's and drop the copy's edit.
- `packages/kit-core/src/admin/internal/admin.ts` → the member count's SQL → take the kit's lines.

## Verify

- `pnpm test api apps/web/tests/api/roles-conformance.test.ts apps/web/tests/api/units-hooks-conformance.test.ts` passes.
- `pnpm test config apps/web/tests/config/roles-table.test.ts` passes after `pnpm web roles:table`.
- `pnpm gate` passes.
