---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-tools/./seed/seed#runSeed
    change: compatible
---

## What changed

An app's own seed entry no longer hands `runSeed` an `exampleAgents` it does not have: the field is optional, and without it the demo records no example agent's run.

- `SeedApp` (the type of `runSeed`'s argument) is exported from `@rocketflare/kit-tools/seed/seed`; its `exampleAgents` is optional.

## How to apply

- Nothing to do. An app that wrote `exampleAgents: {}` in `apps/web/scripts/seed.ts` only to satisfy the type may delete the line.

## Conflicts to expect

None.

## Verify

- `pnpm typecheck` passes.
- `pnpm seed --demo` runs.
