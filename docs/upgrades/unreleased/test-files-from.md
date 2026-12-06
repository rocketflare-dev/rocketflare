---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`TEST_FILES_FROM=<file> pnpm test` (and so `… pnpm gate`) runs the full test plan over only the test files a list names, one path or glob a line.

- The other packages run first, then each listed web file in the vitest project that collects it; the test database starts only when a listed file needs it.
- A line that matches no collected test fails the run, naming it, so a stale list never shrinks quietly.
- `pnpm gate` says when its test step was narrowed this way, and `--failed` and `--changed` ignore the variable.

## How to apply

- Nothing: the variable is new and unset by default.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/gate.test.ts` passes (with `TEST_KIT_PACKAGES=kit-tools` in an app).
