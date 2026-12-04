---
breaking: false
migrations: []
areas: [tests, docs]
touches_surfaces: [example-sales, example-hr]
requires_surfaces: []
manual: false
---

## What changed

A kit package's test runs under the kit's default role cells by rule, and the scaffold's tests stop naming `member` and `admin` where the answer depends on the app's matrix.

- **Package tests, by rule.** Every test collected from `packages/kit-*/tests/` or `packages/plugin-*/tests/` runs with kit-core's unit carrying the kit's default matrix (`kitRoles`, read from kit-core, never the app's `kit.roles`; a role the app adds is copied from its base). The new per-file setup `packages/kit-testkit/src/setup/kit-roles.ts` does it, named last in `setupFiles` of the `ui`, `ui-isolated`, `config`, `config-isolated`, `api`, `api-isolated` and `api-fixtures` projects in `apps/web/vitest.config.ts`. The per-file `withKitDefaultRoles()` lines are gone from 117 package test files. A package test about the app's own composed matrix opts out with `withAppRoleMatrix()` (new; kit-core's `role-matrix` and `permissions` config tests use it). `withRoleMatrix(m)` still wins for its file.
- **Role helpers for an app's tests** (`@rocketflare/kit-testkit/fixtures/roles`, re-exported from `@testkit/integration`): `roleThatCan(action, subject)` (the highest-ranked tenant role holding it), `roleThatCannot` (the lowest-ranked lacking it), `roleWhere(ability => …)`, `roleCan(role, action, subject)` and `tenantRoleKeys()`, each read from the matrix in force. A test that gets null skips with its reason.
- **The scaffold's tests follow the app's matrix.** `tests/api/agent-runs`, `tests/api/inventory-public-functions`, and the UI tests `api-keys`, `documents-page`, `home-documents`, `mcp-settings`, `plugin-route-tiers`, `run-page` and `search-page` act as the role the matrix lets (or does not let) act. Seven app tests keep `withKitDefaultRoles()`, each with its reason: `route-conformance` (the route suites expect the kit's member), the three example-domain tests (written against the kit's cells; removed or adopted with the example), and `people`, `members-access` and `roles-added-role` (tables of the built-in roles' screens over a stubbed server).
- `withKitDefaultRoles()` stays exported for those.

## How to apply

- Take `apps/web/vitest.config.ts`'s `KIT_ROLES_SETUP` line and the seven `setupFiles` entries. A copy that reordered `setupFiles` keeps the kit's file last.
- Take the listed scaffold tests. A copy that edited one keeps its edits and replaces each `role: 'member'` / `'admin'` whose answer depends on a cell with the helper the kit's version uses.
- A copy whose own tests called `withKitDefaultRoles()` to pass under a changed matrix: prefer the helpers; keep the call only where the answer is the kit's cells, with the reason beside it.

## Conflicts to expect

- `apps/web/vitest.config.ts` `setupFiles` → take the kit's lines, keep the app's own entries before `KIT_ROLES_SETUP`.
- A scaffold test the app edited → keep the app's cases, take the helper calls.

## Verify

- `pnpm gate` passes.
- `pnpm test config packages/kit-testkit/tests/config/kit-roles-default.test.ts` passes (the kit's default is in force for a package file, and is a copy, not the app's matrix).
