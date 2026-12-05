---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin convert` turns a UI or server half around when its engine also re-exports a name it
imports from its mount (`export { ISSUE_REPORTS_GUARD }` in `ui/index.ts`): the statement leaves the
engine and the assembly exports the name instead (a folded-in `ui/routes.ts` already does). It still
leaves the half, with an `assembly` item, when another file of the plugin imports that name from the
engine, or when the statement mixes the mount's names with the engine's own.

## How to apply

- Nothing to do in an app.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-convert.test.ts` passes.
