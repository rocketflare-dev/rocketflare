---
breaking: false
migrations: []
areas: [tests, ci, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm gate` and `pnpm test` write how long each part took, and what failed, as JSON lines that any CI or program can
collect.

- They go to `.test-results/timings.ndjson`, and to the file `RF_TIMINGS_FILE` names when it is set. The format:
  `packages/kit-tools/README.md`, "Timings".
- The commands' output and exit codes are the same. Secret values of the run's environment are replaced in the lines.

- Every test run `pnpm test` starts reports its files and tests, a narrowed one too, through a plugin in the Vitest
  config (`runReport`, `@rocketflare/kit-tools/gate/run-report`), which prints nothing.

## How to apply

- In `apps/cli/vitest.config.ts`, import `runReport` from `@rocketflare/kit-tools/gate/run-report` and add
  `plugins: [runReport()]` to the config, or a failing CLI test has no line of its own in the timings.
  <!-- applies: absent apps/cli/vitest.config.ts runReport\( -->
- In `apps/evals/vitest.unit.config.ts`, import `runReport` from `@rocketflare/kit-tools/gate/run-report` and add
  `plugins: [runReport()]` to the config, or a failing test of the evals has no line of its own in the timings.
  <!-- applies: absent apps/evals/vitest.unit.config.ts runReport\( -->
- To collect the timings in a CI, set `RF_TIMINGS_FILE` to a file in a folder that exists and keep that file when the
  job ends. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes, and `.test-results/timings.ndjson` ends with a line whose `kind` is `gate`.
