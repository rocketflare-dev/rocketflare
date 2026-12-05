---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin convert` rewrites an import of ANOTHER plugin's tree entry when that plugin is already
a package in the app (converted first): `@/plugins/<other>` becomes
`@rocketflare/plugin-<other>/server` and `@rocketflare/shared/plugins/<other>/index` becomes
`…/contracts`, each only when the package exports that subpath, and the package is added to the
converted plugin's `dependencies` (`workspace:*`). Before, both were left as `outside` items ("does
not resolve"). A provider plugin (`m365`) converts after the plugin it extends (`connectors`) with
nothing left by hand for its imports; its typecheck proves each name is still on the subpath.

## How to apply

- Nothing to do in an app. Converting two plugins where one imports the other: convert the one
  imported first.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-convert.test.ts` passes.
