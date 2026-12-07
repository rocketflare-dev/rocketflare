---
breaking: false
migrations: []
areas: [plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check` no longer fails a plugin package that depends on another plugin's package and lists it in `requires.plugins` in the object form, `{ "id": "<other>", "minVersion": "X.Y.Z" }`.

- The `package-requires` rule read the list as ids only, so an object entry never matched and the check reported the required plugin as missing. It now reads each entry through `parsePluginRequirement`, as `plugin add` already does.

## How to apply

Take `packages/kit-tools/src/plugins/package/plugin-package.mjs`.

## Conflicts to expect

- `packages/kit-tools/src/plugins/package/plugin-package.mjs` → a copy that edited `packageFindings` → keep its edits and build `required` from `parsePluginRequirement(entry).id`.

## Verify

- `pnpm plugin check <id>` on a plugin whose `requires.plugins` holds `{ "id": "<other>", "minVersion": … }` and whose `package.json` depends on `@…/plugin-<other>` reports no `requires.plugins does not list '<other>'` failure.
