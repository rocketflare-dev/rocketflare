---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin convert` also moves a mount name the engine re-exports straight from its mount
(`export { CONNECTORS_CALENDAR_GUARD } from './routes'` in `ui/index.ts`) into the assembly, which
imports and exports it (or defines it, when the mount is folded in). Before, the statement stayed in
the engine, naming a file that had moved out of the package, and no item said so: the package's
typecheck was the first to fail. A renamed re-export (`export { A as B } from './routes'`) leaves
the half, with an `assembly` item.

## How to apply

- Nothing to do in an app.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-convert.test.ts` passes.
