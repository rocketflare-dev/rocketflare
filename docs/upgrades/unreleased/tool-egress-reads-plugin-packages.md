---
breaking: false
migrations: []
areas: [plugins, tooling, tools]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The gate's static egress read (`unitToolDeclarations`, behind `apps/web/tests/config/tool-egress.test.ts`)
reads a plugin package's `defineTool` calls from its engine, `packages/plugin-<id>/src/`, with the
name constants from its `src/contracts/`, as well as its scaffold in the app. Before, it read only
the tree path `apps/web/src/plugins/<id>/`, so a package plugin whose tools are built only once the
organisation is connected (none under the stub context) failed the gate with
`<id>:egress-unverifiable`, though `pnpm plugin check` read the same package and passed it.

## How to apply

- Nothing to do in an app.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/unit-tool-declarations.test.ts` passes.
