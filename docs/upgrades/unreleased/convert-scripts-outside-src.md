---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin convert` puts a tree plugin's Node scripts at `packages/plugin-<id>/scripts/`, outside `src/`, so the Worker-code check no longer fails the gate on them.

- A file under the web tree's `scripts/` lands at the package's `scripts/`, its relative imports re-pointed from there; before, it landed under `src/scripts/`, where `node-apis.test.ts` read its `node:fs` as Worker code.
- An import the move cannot re-point (a scaffold file, an app module) is a `script` item naming the script, with the original reason in its detail.

## How to apply

- Nothing to do for a plugin not yet converted. A package converted before this release that holds `src/scripts/` moves the folder to the package's `scripts/` and re-points its relative imports (`../x` becomes `../src/x`).

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/plugin-convert.test.ts` passes.
