---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm gate` runs typecheck beside the tests on a machine with eight cores or more and no terminal, such as a CI runner.

- A type error stops the tests, a failing test lets typecheck finish, and `--keep-going` runs both to their end. The
  output still reads one step after the other. `GATE_PARALLEL=off` runs the steps in turn
- `pnpm test` ends cleanly when it is told to stop (SIGTERM): it frees the lock on the test servers

## How to apply

- `pnpm gate` runs two steps at once on a large runner. Set `GATE_PARALLEL=off` there if memory is short.
  <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
