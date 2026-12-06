---
breaking: false
migrations: []
areas: [plugins, permissions]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin package may export `./build` for Node-only build tooling, and kit-sdk's `rolesThatCan`
gives a plugin the roles that may do an action on any subject, its own included.

- `PLUGIN_SUBPATHS` and `PLUGIN_PACKAGE_EXPORTS` add `./build` (`src/build.ts`): a Vite config
  factory or a build-time check that a scaffold config file imports, never the Worker or the UI.
- `@rocketflare/kit-sdk/access` exports `rolesThatCan(ctx, action, subject, { platform? })`: the
  matrix's cells and every unit's `grants`, compiled per role, in the matrix's order. A plugin
  derives a SQL role list from it instead of naming roles.

## How to apply

- Nothing to do. A plugin that names roles in a SQL list (`inArray(tenantUsers.role, ['owner',
  'admin'])`) can take the list from `rolesThatCan(ctx, 'manage', '<Subject>')`.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-sdk pnpm test config packages/kit-sdk/tests/config/roles-that-can.test.ts` passes.
- `pnpm gate` passes.
