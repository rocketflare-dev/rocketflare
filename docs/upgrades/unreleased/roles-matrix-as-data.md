---
breaking: true
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The tenant role matrix is app data: `kitRoles` holds it as cells, the app passes `kit.roles` in `src/kit.ts`, and a copy that edited `permissions/abilities.ts` now writes that edit as replaced cells there.

- New `packages/kit-core/src/permissions/roles.ts`: `kitRoles` (one cell per role × core subject: the actions held, frozen), `withCells(matrix, role, cells)` (replace a role's cells; `[]` takes a subject away), `compileRole`, and `checkMatrix`, which throws `RoleMatrixInvariantError` naming every violation: a built-in role missing or one the app did not declare (roles are added through `APP_ROLES`: the extensible-roles note), `owner` without `manage` on `Tenant`, `TenantMember` or `Invitation`, any role on `User`, `AccessRequest`, `FeatureFlag` or `all` (support's `access all` aside), `support` changed beyond removing a cell, a cell on a non-core subject, an unknown action.
- `abilities.ts` loses `rolePermissions`, `ADMIN_MANAGED` and `MEMBER_READABLE`. `buildAbility(ctx, units)` keeps its signature: it compiles the matrix kit-core's unit carries (`roleMatrixOf(units)`; a list without it, a matrix on any other unit, or one that skipped `checkMatrix` throws `RoleMatrixMissingError`), one `can` per cell and never a `cannot`, then each unit's `grants`, then features. The global admin's `manage all` is code, never the matrix. A stored role the matrix lacks gets an empty ability (the extensible-roles note; it threw a `TypeError` before).
- `packages/kit-core/src/unit.ts`: `kitCoreUnit` becomes `createKitCoreUnit(roles)`, which runs `checkMatrix`, so a refused matrix fails the isolate at start. `src/kit.ts` declares the matrix (`const roles = withAppRoles(kitRoles, contracts.roles)` once roles are extensible), builds kit-core's unit from it and exposes it as `kit.roles`. `CoreUnit` gains an optional `roles`.
- Every caller that builds an ability (the cookie session, an API key, an MCP token, an agent run's requester, a plugin's `memberCan`) already passes the unit list, so each compiles the app's matrix with no new parameter. The browser only unpacks the rules it is sent.
- The compiled rules are grouped and ordered by cell, so `/auth/session.permissions` lists more, shorter rules; every check answers as before (no rule is inverted, conditional or field-limited).
- New `packages/kit-core/src/permissions/unit-grants.ts`: `unitGrantScope` lists each subject a unit's `grants` name that the unit does not declare; `createApp` logs each as `[roles] unit "<id>" grants …` once per app built. Such a rule still runs.
- `@rocketflare/shared/kit/registry` adds `RegisteredRole` (the four built-in roles until an app registers more).

## How to apply

- Take the kit's `apps/web/src/permissions/{roles,unit-grants,abilities,index}.ts`, `apps/web/src/api/{kit-unit,units,index}.ts`, `packages/shared/src/kit/registry.ts` and the `roles` lines of `apps/web/src/kit.ts`.
- If the copy edited `rolePermissions`, `ADMIN_MANAGED` or `MEMBER_READABLE` in `abilities.ts`, take the kit's `abilities.ts` whole and write the edit as cells in `src/kit.ts`: `const roles = withCells(kitRoles, 'member', { ApiKey: [], Invitation: [] })` for reads taken away, `{ Document: ['read'] }` for a member who adds no documents. Chain `withCells` once per role. A `cannot` the copy appended becomes the cell without that action.
- A copy that wrote its own nouns into the core matrix moves them into its domain's `grants` (a cell on a non-core subject is refused). A role the copy added is declared in `APP_ROLES` (the extensible-roles note), and a CASL condition it wrote becomes a conditional cell (the roles-conditions note): neither stays a local edit. `docs/ROLES.md` is the whole path.
- Where a copy's own test builds an ability over a unit list of its own, include kit-core's unit (`kit.units.find(u => u.id === KIT_UNIT_IDS.core)`).
- Read the `[roles]` lines the app logs at start: each names a unit granting outside its own subjects, which a later release refuses.

## Conflicts to expect

- `packages/kit-core/src/permissions/internal/abilities.ts` → the matrix literal is gone → take the kit's file; the copy's matrix edits become `kit.roles` cells.
- `apps/web/src/kit.ts` → `kitUnits` builds kit-core's unit from `roles`, and `kit` gains `roles` → keep the copy's units and other fields, take the kit's lines.
- A test that compared `packRules(...)` output literally → the rules are grouped by cell now → compare what the ability answers, or the rules as `action subject` pairs.

## Verify

- `pnpm test config packages/kit-core/tests/config/role-matrix.test.ts packages/kit-core/tests/config/permissions.test.ts` passes. Neither pins the kit's cells any more: a copy that edited either to match its matrix takes the kit's version (the roles-tests-testkit note).
- `pnpm test api packages/kit-core/tests/api/roles-surfaces.test.ts packages/kit-core/tests/api/roles-fixture-app.test.ts` passes.
- `pnpm gate` passes.
