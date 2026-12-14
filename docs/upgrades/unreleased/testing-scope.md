---
breaking: false
migrations: []
areas: [config, docs, api, tests, tooling]
touches_surfaces: [feature-chat, feature-knowledge, feature-agents]
requires_surfaces: []
manual: false
order: 1
exports:
  - row: kit-testkit/./fixtures/test-app#loadTestApp
    change: compatible
  - row: kit-testkit/./fixtures/test-app#provideTestApp
    change: compatible
  - row: kit-testkit/./fixtures/test-app#testApp
    change: compatible
  - row: kit-testkit/./setup/isolation#testDirs
    change: compatible
  - row: kit-tools/./gate/test-tiers#TYPECHECK_PROGRAMS
    change: compatible
  - row: kit-tools/./gate/test-tiers#TestTiers
    change: compatible
  - row: kit-tools/./gate/test-tiers#typecheckIncludes
    change: compatible
  - row: kit-testkit/./conformance/routes/host#RouteHost
    change: compatible
  - row: kit-tools/./gate/test-db#applyCheckoutDatabase
    change: compatible
  - row: kit-tools/./gate/test-db#checkoutDatabaseName
    change: compatible
---

## What changed

The kit now tests the kit: harm checks run in every app from the test kit, with exemptions in `apps/web/src/kit-checks.ts`; a check of the kit's choices only warns; kit scaffold and package tests leave the app's gate.

- **Kit checks (the always tier)** live in `packages/kit-testkit/checks/{api,config,driver}/` and run in every app's `pnpm test` with no file of the app's: the driver conformance suite, 23 config checks, the api harm suites (RLS coverage, roles, routes, schema invariants, agent recordings, middleware once, api prefixes), and the theme checks (`contrast`, `kit-tokens`). `pnpm test` adds any the app's `vitest.config.ts` leaves out, with a `⚠ [kit-check] always-tier` line.
- **Harm fails, opinion warns.** In an app a check of how the kit chose to build things (imports between the app's domains, `packages/shared`'s imports, React's single copy, naming conventions, a naive `timestamp` or non-uuid `id` on the app's own tables, a theme pair below its contrast floor) prints `⚠ [kit-check] <id>: …` instead of failing. One switch decides kit or app: `isKitRepository` and `checkSeverity` in `packages/kit-tools/src/repository/kit-repository.mjs`.
- **`apps/web/src/kit-checks.ts`** (`defineKitChecks`) holds the app's inputs, each `{ '<what>': '<why>' }`: `unscopedAllowlist`, `nodeApiExempt`, `jobPayloadAllowlist`, `instanceCheckGates`, `sharedImports`, `wranglerParity`, `routeWaivers`, `agentRecordings`. `tests/test-app.ts` hands it in as `checks`. An entry nothing uses fails.
- **The kit's scaffold tests leave the app**: every page test under `apps/web/tests/ui/` (the examples' stay), eight config tests, the platform suites, and the kit's own api tests. A fresh copy's tests are the examples', the harness and the app's own.
- **Kit package tests run over a fixture app** (`packages/kit-testkit/kit-app/`, its own database `<test db>_kit`, typechecked by `apps/web/tsconfig.kit-app.json`), never in the app's gate: `pnpm test --kit <folder>[,…]|all` runs them on request, and the gate's line names each package the app edited. The guard no longer refuses an edit to a kit package file.
- **The upgrade to this release** removes each moved test the app left as shipped, carries a kept copy's exemptions into `kit-checks.ts` (`// carried from <file>`, item `kit-checks-moved`, or `kit-checks-by-hand`), says where each moved test went, and lists a `package-tests` item per edited package it merged.
- The route check follows the app's early-access cohort, so `route:documents D11` and `route:knowledge N1` pass where `aheadOfRollout` names `owner`. Scan-heavy checks take a time limit that grows with the app. `pnpm gate --changed` lints with the root `lint` script's flags. The driver suite's neon pass runs only where the app runs both drivers.

## How to apply

- Take the kit packages (`packages/kit-tools`, `packages/kit-testkit`): the upgrade does. <!-- applies: info -->
- Read the report's "Exemptions moved to kit-checks.ts" first: check each carried entry in `apps/web/src/kit-checks.ts`, and move any `kit-checks-by-hand` item's entries by hand under the key it names. <!-- applies: edited apps/web/tests/ -->
- For each kept copy of a moved test ("Files the release removed that the app changed"), move your own cases to a test under `apps/web/tests/`, then delete the copy. <!-- applies: edited apps/web/tests/ -->
- If the app edits a kit package, run `pnpm test --kit <folder>` once for each the gate's line names, and pin what the edit changed in the app's own tests: the gate no longer runs the package's tests. <!-- applies: info -->
- `kit:upgrade` removes `apps/web/tests/driver/`, `apps/web/tests/config/driver-conformance.test.ts` and the ten `apps/web/tests/config/platform-*-conformance.test.ts` where the app left them as shipped. A kept copy (the app edited it) runs beside the kit check, and a kept `driver-conformance.test.ts` no longer finds `../driver/implementation`: move any case of your own to a file of your own, then delete the copy. <!-- applies: edited apps/web/tests/driver/ -->
- Your `tests/driver/CLAUDE.md` is yours and stays; delete it with the folder unless you keep driver tests of your own there (the `driver` project still collects `apps/web/tests/driver/`). <!-- applies: info -->
- If `tests/test-app.ts` is edited scaffold, add `checks: async () => (await import('@/kit-checks')).default,` to the object its loader returns (until then the test kit warns that it reads no inputs). <!-- applies: edited apps/web/tests/test-app.ts -->
- If `src/kit.ts` builds a platform other than `cloudflarePlatform`, add `platform: async () => ({ jobs: …, storage: …, … })` to the object `tests/test-app.ts`'s loader returns: one implementation per suite (`packages/kit-testkit/src/conformance/platform/<suite>.ts` says what one is), or `null` for a capability your platform does not offer. A suite it names nothing for fails. <!-- applies: grep apps/web/src/kit.ts ^\s*platform:(?![\s\S]{0,160}cloudflarePlatform\() -->
- Run `node packages/kit-tools/bin/test-tiers.mjs --write` if `pnpm gate` reports the tsconfig include as stale. <!-- applies: info -->
- If your app deploys on `postgres` in both tomls, expect the `driver @ neon` pass to be skipped with a warning; set a toml's `DATABASE_DRIVER` to `neon` and it runs and fails again. <!-- applies: info -->
- `kit:upgrade` removes the 23 files where the app left them as shipped. A kept copy (the app edited it) runs beside the kit check: move what you changed into `kit-checks.ts` or a test of your own, then delete the copy. <!-- applies: edited apps/web/tests/config/ -->
- If you edited `job-payloads.test.ts`'s `APP_ALLOWLIST`, `unscoped-allowlist.test.ts`'s allow-list, `instance-checks.test.ts`'s `GATES`, `node-apis.test.ts`'s exemptions, `shared-imports.test.ts`'s allowed packages or `wrangler-parity.test.ts`'s differing keys, carry each entry to the matching `kit-checks.ts` key with its reason. <!-- applies: edited apps/web/tests/config/ -->
- `kit:upgrade` removes each moved file where the app left it as shipped. A kept copy (the app edited it) still runs beside the kit check, and it is not frozen: it calls the release's shared suites with its old setup, so it can fail where the kit check passes (the route suites now follow the app's early-access cohort). Move what is yours (exemptions to `kit-checks.ts`, your own cases to an app test), then delete it. <!-- applies: edited apps/web/tests/api/ -->
- A waiver in your `tests/api/route-conformance.test.ts` (`waive: { … }`) moves to `routeWaivers` in `apps/web/src/kit-checks.ts`, keys and reasons unchanged. Until it moves, the route kit check runs without it and fails on the case you waived. <!-- applies: grep apps/web/tests/api/route-conformance.test.ts waive:\s*\{\s*['"`] -->
- Cases you added to `tests/api/health.test.ts` move to a file of your own under `tests/api/`. <!-- applies: edited apps/web/tests/api/health.test.ts -->
- Recordings kept outside `tests/agent-recordings/`: name the folders in `agentRecordings`. <!-- applies: edited apps/web/tests/api/agent-recordings.test.ts -->
- An app table with a naive `timestamp` or a text `id` now warns rather than fails; a tenant foreign key without `ON DELETE CASCADE` still fails. <!-- applies: info -->
- `kit:upgrade` deletes each of the kit's scaffold tests where the app left it as shipped. <!-- applies: info -->
- A copy the app edited is kept and reported with the kit's diff. From then on it is the app's own test: keep it if it tests a page the app changed and fix it as the page changes, or delete it. <!-- applies: edited apps/web/tests/ui/ -->
- To test a kit page you changed, write your own test under `apps/web/tests/ui/`. The kit's test of that page in the release you came from is a starting point to copy; `/rf-how-do-i` finds it. <!-- applies: edited apps/web/src/ui/pages/ -->
- Exemptions or cases you added to a kept `contrast.test.ts` go in a test of your own. The kit check now runs without them. <!-- applies: edited apps/web/tests/ui/contrast.test.ts -->
- Exemptions or cases you added to a kept `kit-tokens.test.ts` go in a test of your own. The kit check now runs without them. <!-- applies: edited apps/web/tests/ui/kit-tokens.test.ts -->
- The config tests that scan every source file are kit checks in this release (`packages/kit-testkit/checks/config/`, `theme-names` as `theme-agreement`), which take the time limit themselves; a copy the app edited is kept and reported with where it went: move what is the app's, then delete it rather than take the kit's diff. <!-- applies: edited apps/web/tests/config/ -->
- If the app changed its root `lint` script to something other than `biome check . <flags>`, expect `pnpm gate --changed` to run it whole rather than over the changed files. <!-- applies: grep package.json "lint":\s*"(?!biome check \.) -->
- Nothing to do unless the app's own code imports `isKitManifest` from `packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs` or `isKitRepository` from `packages/kit-tools/src/upgrade/release-manifest.mjs`: import `isKitRepository` from `packages/kit-tools/src/repository/kit-repository.mjs` instead. <!-- applies: grep **/*.*s \bisKitManifest\b|release-manifest\.mjs -->
- Where the run prints `⚠ [kit-check] always-tier`, take the kit's include for the project it names: `testDirs(import.meta.dirname, '<kind>')` (`@rocketflare/kit-testkit/setup/isolation`), as the kit's `apps/web/vitest.config.ts` does. The checks run meanwhile. <!-- applies: edited apps/web/vitest.config.ts -->
- Run web tests through `pnpm test <suite>`; a bare `vitest --project driver` reads only the app's config. <!-- applies: info -->
- An app that waived `route:documents D11` or `route:knowledge N1` in `routeWaivers` (`apps/web/src/kit-checks.ts`) because its cohort holds owners: delete the two entries and their replacement tests if they only stood in for these cases: the check now asserts the cohort's answer, which a waiver skips. <!-- applies: grep apps/web/**/*.ts route:(documents D11|knowledge N1) -->
- Take the kit packages and the new `apps/web/tsconfig.kit-app.json` as the release has them; `apps/web/vitest.config.ts` and the app's own tests need no change. It is the fixture app's own program: the fixture is typechecked there, under its own type registry, never in the app's programs, so the app's units, roles, prompts, bindings and removed examples cannot fail it. <!-- applies: info -->
- kit-cli's tests no longer run your app's CLI entry as a process. <!-- applies: info -->
- Keep `packages/kit-testkit/kit-app/` and `@kit-app/…` out of `apps/web/tsconfig.json` and `apps/cli/tsconfig.json`: in the app's program the fixture's registrations would meet the app's. Then run `node packages/kit-tools/bin/test-tiers.mjs --write`, which writes each typecheck program's package-test entries. <!-- applies: grep apps/*/tsconfig.json kit-testkit/kit-app|@kit-app -->
- In a test of the app's own plugin package that calls `withAppRoleMatrix()`, nothing changes; it still runs the file under the app's matrix. <!-- applies: grep packages/plugin-*/tests/** withAppRoleMatrix -->
- In each test of the app's that imports a kit-tools test file or fixture (`packages/kit-tools/tests/…`), import the module under test from the package instead, or copy the fixture into the app's own tests: kit-tools' tests moved or split. <!-- applies: grep apps/**/*.*s (from\s+|import\s*\(\s*|require\s*\(\s*|vi\.mock\(\s*)['"][^'"\n]*packages/kit-tools/tests/ -->
- Run a package's tests with `pnpm test --kit <id>`, as before: a moved package's run over the fixture app shows as "packages over the fixture app" in the output, and does not depend on what your app composes. <!-- applies: info -->

## Conflicts to expect

- `apps/web/tests/test-app.ts`, where the app edited it → gains a `checks` line → add it by hand.
- An edited scaffold test the release moved or removed → kept and reported with the kit's diff, never merged → move what is the app's, then delete it.

## Verify

- `pnpm gate --list` prints a `kit checks: always (packages/kit-testkit/checks: api 7, config 26, driver 3)` line.
- `pnpm test api config ui driver` passes; any `⚠ [kit-check]` line names an opinion about the app's own code, not a failure.
- `pnpm test` prints `package tests: not collected — …`, naming each edited package with `pnpm test --kit <folder>`.
- `pnpm test --kit kit-mcp` passes, its steps labelled "packages over the fixture app".
- `pnpm gate` passes.
