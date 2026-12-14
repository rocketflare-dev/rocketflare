---
breaking: false
migrations: []
areas: [tooling, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-tools/./gate/test-tiers#testTiers
    change: compatible
---

## What changed

`pnpm test` in an app no longer hashes every kit package file each time vitest evaluates its config, cutting about 17 s from each web step's startup; the run ends with each step's startup, setup and test time.

- `testDirs`, `kitPackageIds` and `collectAlwaysTier` (kit-testkit's `setup/isolation`) read the tiers with kit-tools' new `testTiers(root, { edits: false })`, which skips `kit:verify`'s edit report: what a run collects never depended on it, and vitest evaluates the config once per project, so an app paid for the hash about thirty times a step. The same files are collected.
- `pnpm test` (and the gate's test step) ends a full run with `· step times`: each step's total, split into `startup` (vitest and its config), `setup` (global setup, workers, first imports) and `files`.

## How to apply

- Nothing to do: the change is in kit package files, which the upgrade merges. <!-- applies: info -->
- Where the app's own vitest config or test helper calls `testTiers` only to find test folders, pass `{ edits: false }`. <!-- applies: grep apps/web/** testTiers\( -->

## Conflicts to expect

None.

## Verify

- `pnpm test` ends with `· step times`, and each web step's `startup` is a second or two.
- `pnpm gate` passes.
