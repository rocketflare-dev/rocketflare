---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

An app's gate no longer runs an edited kit package's own tests: `pnpm test --kit <folder>` runs them on request, and the upgrade names them, carries a moved test's exemptions into `kit-checks.ts`, and says where each moved test went.

- In an app the gate collects no kit package's tests, an edited one's included. `pnpm test`, `pnpm gate` and `pnpm gate --list` name each edited package with its command. The app's own plugin packages' tests and the kit checks still always run; in the kit repository every package's tests run, as before.
- `kit:verify` says so too: for an edited package it names `pnpm test --kit <folder>` instead of saying the gate runs its tests. And an app on one database driver reads `test target: local compose (the suite under postgres; this app runs one driver, so no neon pass)`.
- New: `pnpm test --kit <folder>[,<folder>…]|all [suite…] [file…]` runs kit packages' own tests over the app. `TEST_KIT_PACKAGES` still works and is the same switch.
- The guard never refuses an edit to a kit package file now: the first one in a session goes through with a note (prefer the public API or the scaffold; run `pnpm test --kit <folder>`, judge each failure, pin the edit in the app's own tests; the upgrade merges it). Steered scaffold is still paused once.
- `kit:upgrade` lists a `package-tests` item for each kit package it merged a release into where the app had edited it; `/rf-upgrade` runs each and walks the failures with the person, never as gate failures.
- `kit:upgrade` onto this release gives every test file the 1.6 releases moved out of an app's scaffold its why (`packages/kit-tools/src/upgrade/moved-tests.mjs`): where it went, and for a copy the app edited, what to do with it.
- Where a kept copy declares the app's own exemptions (job payloads' `APP_ALLOWLIST`, the unscoped allow-list's `APP_UNSCOPED_ALLOWLIST`, the instance checks' `GATES`, the route host's `waive`), the upgrade writes the entries the app added into `apps/web/src/kit-checks.ts` under `jobPayloadAllowlist`, `unscopedAllowlist`, `instanceCheckGates` or `routeWaivers`, marked `// carried from <file>`, and lists the move first (`kit-checks-moved`; one it cannot read is `kit-checks-by-hand`). `report.json` gains `kitChecks: { moved, byHand }`.

## How to apply

- Take the kit packages (`packages/kit-tools`, `packages/kit-testkit`): the upgrade does.
- Read the report's "Exemptions moved to kit-checks.ts" first: check each carried entry in `apps/web/src/kit-checks.ts`, and move any `kit-checks-by-hand` item's entries by hand under the key it names.
- For each kept copy of a moved test ("Files the release removed that the app changed"), move your own cases to a test under `apps/web/tests/`, then delete the copy.
- If the app edits a kit package, run `pnpm test --kit <folder>` once for each the gate's line names, and pin what the edit changed in the app's own tests: the gate no longer runs the package's tests.

## Conflicts to expect

None: the moved files are scaffold the upgrade deletes or keeps, and `kit-checks.ts` is the app's file once it holds carried entries.

## Verify

- `pnpm test` prints `package tests: not collected — …`, naming each edited package with `pnpm test --kit <folder>`.
- `pnpm test --kit <folder>` collects that package's tests.
- `pnpm gate` passes, the kit checks reading the carried `kit-checks.ts` entries.
