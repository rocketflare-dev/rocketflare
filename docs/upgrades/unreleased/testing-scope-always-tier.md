---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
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
---

## What changed

Harm checks now run from the test kit in every app (the always tier, `packages/kit-testkit/checks/`); the driver suite is the first, and the platform suites become kit-only unless the app builds its own platform.

- The driver conformance suite moved from `apps/web/tests/driver/` to `packages/kit-testkit/checks/driver/`, collected by every app's `driver` project with no file of its own.
- `pnpm test` runs the `driver` project under the second driver only where the app runs two (a toml's `DATABASE_DRIVER` and its tests'); an app on one driver skips that pass with a `⚠ [kit-check] driver-seam` line.
- The ten `tests/config/platform-*-conformance.test.ts` and `tests/config/driver-conformance.test.ts` are the kit's own (kit-only). An app whose `src/kit.ts` builds a platform other than `cloudflarePlatform` collects `checks/platform/`, which runs every platform suite over the implementations its `tests/test-app.ts` hands in as `platform`.
- `apps/web/src/kit-checks.ts` (`export default defineKitChecks({})`, `@rocketflare/kit-contracts/checks`) holds the app's inputs to the kit checks; `tests/test-app.ts` hands it in as `checks` (the keys: `testing-scope-config-checks`, `testing-scope-api-checks`).
- `pnpm test`, `pnpm gate` and `pnpm gate --list` print a `kit checks:` line (and `kitChecks` in `--list --json`), and a `⚠` line for each file of a check's code the app edited.
- `apps/web/tsconfig.json` includes `../../packages/kit-testkit/checks/**/*`.

## How to apply

- `kit:upgrade` removes `apps/web/tests/driver/`, `apps/web/tests/config/driver-conformance.test.ts` and the ten `apps/web/tests/config/platform-*-conformance.test.ts` where the app left them as shipped. A kept copy (the app edited it) runs beside the kit check, and a kept `driver-conformance.test.ts` no longer finds `../driver/implementation`: move any case of your own to a file of your own, then delete the copy.
- Your `tests/driver/CLAUDE.md` is yours and stays; delete it with the folder unless you keep driver tests of your own there (the `driver` project still collects `apps/web/tests/driver/`).
- If `tests/test-app.ts` is edited scaffold, add `checks: async () => (await import('@/kit-checks')).default,` to the object its loader returns (until then the test kit warns that it reads no inputs).
- If `src/kit.ts` builds a platform other than `cloudflarePlatform`, add `platform: async () => ({ jobs: …, storage: …, … })` to that object: one implementation per suite (`packages/kit-testkit/src/conformance/platform/<suite>.ts` says what one is), or `null` for a capability your platform does not offer. A suite it names nothing for fails.
- Run `node packages/kit-tools/bin/test-tiers.mjs --write` if `pnpm gate` reports the tsconfig include as stale.
- If your app deploys on `postgres` in both tomls, expect the `driver @ neon` pass to be skipped with a warning; set a toml's `DATABASE_DRIVER` to `neon` and it runs and fails again.

## Conflicts to expect

`apps/web/tests/test-app.ts`, where the app edited it: add the `checks` line by hand.

## Verify

- `pnpm gate --list` prints a `kit checks: always (packages/kit-testkit/checks: api …, config …, driver 3)` line.
- `pnpm test driver` passes.
- `pnpm gate` passes.
