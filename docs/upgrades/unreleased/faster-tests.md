---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm test` runs its steps side by side on a machine with eight cores or more, and starts the real git on macOS.

- Steps that share a test database still run in turn; the others run beside them, and each prints its output when it ends. After a failure no further step starts, and the ones running finish.
- `pnpm gate --changed` no longer runs a test that starts processes on every change, when the test's first lines say what it covers: `// @covers <glob> <glob>`. The full gate runs every test.
- `TEST_PARALLEL=off` runs the steps in turn, as before. So do a machine with fewer cores, a remote target and a `TEST_MAX_WORKERS` you set.
- On macOS `/usr/bin/git` is a launcher that adds about 10 ms to each call. A test run puts the git behind it first on its PATH.

## How to apply

- A script that reads the output of `pnpm test` line by line as it runs: set `TEST_PARALLEL=off` for it. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
