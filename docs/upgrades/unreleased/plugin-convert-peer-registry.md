---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The registry file `pnpm plugin convert` writes for a package (`src/registry.test-d.ts`, what the
package's own typecheck compiles against) also registers the plugin packages it depends on: their
contract units before its own in `units`, their tables beside its own in `schema`. A provider
plugin's typecheck compiles the plugin it extends from source, and that plugin's job types and
tables are closed unions only under a registry that names them: without it, `m365`'s typecheck
failed inside `connectors` (`'connectors.sync'` is not a job type).

## How to apply

- Nothing to do in an app. A plugin package converted earlier that imports another plugin package
  adds the same lines to its `src/registry.test-d.ts` by hand.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-convert.test.ts` passes.
