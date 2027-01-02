---
breaking: false
migrations: []
areas: [tooling, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm test <suite> <file>` fails when the kit package file it names is not there, where it used to run nothing and pass.

- A kit check can be named by its path: `pnpm test config packages/kit-testkit/checks/config/<file>.test.ts`

## How to apply

None.

## Conflicts to expect

- `packages/kit-tools/src/gate/internal/test-plan.mjs` → `planSuites` → take the kit's

## Verify

- `pnpm test --kit kit-core` passes.
