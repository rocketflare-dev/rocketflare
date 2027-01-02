---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

On a machine with eight cores, a full test run that includes the kit packages' tests runs its database suites beside the others and finishes sooner.

- Before, those runs took their suites one after another. `TEST_PARALLEL=off` still does. An app's usual run, without the packages' tests, is as it was

## How to apply

None.

## Conflicts to expect

- `packages/kit-tools/bin/test.mjs`, `packages/kit-tools/src/gate/internal/test-plan.mjs` → how the steps share the cores → take the kit's

## Verify

- `pnpm gate` passes.
