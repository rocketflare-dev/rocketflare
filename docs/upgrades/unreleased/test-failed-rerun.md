---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm test --failed` and `pnpm gate --failed` re-run only the test files the last full run left failing, and heavy test runs take a machine-wide lock on the shared test servers.

- A full `pnpm test` records each step's failed test files in `.test-results/last-failed.json` (git-ignored); `pnpm test --failed` runs only those, in their own projects and driver, and a step that crashed or never ran whole.
- `pnpm gate --failed` is the gate with its test step as `pnpm test --failed`.
- `pnpm test` takes a lock (a file in the OS temp folder, keyed by the test Postgres port) before a run that starts the test servers or runs a whole suite; a second checkout's run waits and names the holder. `--no-wait` fails instead; `RF_TEST_LOCK=off` skips the lock. The lock file is named `rocketflare-test-servers-<port>.lock` in every app (the rename keeps the name), so the kit's checkouts and an app's on the same test ports share one lock.

## How to apply

- Add `.test-results/` to the root `.gitignore` if the upgrade did not replace it.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/gate.test.ts` passes (with `TEST_KIT_PACKAGES=kit-tools` in an app).
- After a failing `pnpm test`, `pnpm test --failed` runs only the failed files.
