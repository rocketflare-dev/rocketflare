---
breaking: false
migrations: []
areas: [plugins, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The Node-API scan leaves a plugin package's build and CLI code alone, and the unit boundary check
no longer reads a plugin package's `skills/` as unit source.

- `apps/web/tests/config/node-apis.test.ts` skips, in a `packages/plugin-*` package, the modules
  only its Node entries reach (`./build`, `./cli` as its `exports` names them), following its
  imports; a module any other entry also reaches is still scanned.
- `@rocketflare/kit-tools/repository/source-roots` exports `PLUGIN_NODE_SUBPATHS`.
- `readUnits` leaves `packages/plugin-<id>/skills/**` out of a plugin's files, so a skill's helper
  script no longer trips the page-slot rule.

## How to apply

- Take the kit's `apps/web/tests/config/node-apis.test.ts` if the app has not edited it; else
  carry over `nodeOnlyPluginFiles` and its use in `scannedFiles`.

## Conflicts to expect

None.

## Verify

- `pnpm test config apps/web/tests/config/node-apis.test.ts` passes.
- `pnpm gate` passes.
