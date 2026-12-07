---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check`'s undeclared-`uses` warning and `pnpm plugin export --check`'s stale-manifest error name the command that fixes them, `pnpm plugin export packages/plugin-<id>`, with the plugin's id.

- `<id>:uses-undeclared` (and the same warning at `add` and `upgrade`) named only `pnpm plugin export`; it now names the package folder, and its fix says an app-owned plugin runs it and commits.
- `plugin export --check` names the folder from the checkout's root whatever directory it was given from, or the folder as given when it is outside the checkout.

## How to apply

- Nothing to do.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/plugin-package-commands.test.ts` passes.
