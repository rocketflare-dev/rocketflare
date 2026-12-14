---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Every kit tool now asks "is this the kit repository?" through one switch, `isKitRepository` in `packages/kit-tools/src/repository/kit-repository.mjs`, with `checkSeverity` beside it.

- One predicate replaces two (`isKitRepository` in `release-manifest.mjs`, `isKitManifest` in `upgrade-lib.mjs`) and the inline `app == null` reads in the gate, the test tiers, the guard, the update check, the upgrader and the rename. The answer is unchanged: `.rocketflare.json` `app` null is the kit.
- `checkSeverity(kind, root)` is `'fail'` for `harm` and `limit` everywhere, and for `kit-choice` only in the kit repository (`'warn'` in an app). `design:lint`, the contrast check and the UI bundle check ask it; what each does is unchanged.
- The guard's `Stop` no longer holds the turn in an app for a design-lint ban: it says the bans once as a `⚠` warning, as `pnpm design:lint` does. The kit repository still holds once.
- The config tests that scan every source file (`node-apis`, `theme-names`, `shared-imports`, `unscoped-allowlist`, `driver-results`, `instance-checks`, `ui-sources`, `testkit-alias`, and `kit-tokens` in `ui`) take a time limit that grows with the files they read and the latency factor (`scanTimeout` in `@rocketflare/kit-testkit/setup/latency`), instead of the fixed 20 s project limit, so a large app or a slow runner no longer fails them on time.
- `pnpm gate --changed` lints the changed files with the flags of the root `lint` script instead of a fixed `--error-on-warnings`, so it never holds an app to more than its full gate; a `lint` script that is not one `biome check .` with flags runs whole.

## How to apply

- The scan tests named above are kit checks in this release (`packages/kit-testkit/checks/config/`, `theme-names` as `theme-agreement`), which take the time limit themselves; a copy the app edited is kept and reported with where it went (`testing-scope-config-checks`): move what is the app's, then delete it rather than take the kit's diff.
- If the app changed its root `lint` script to something other than `biome check . <flags>`, expect `pnpm gate --changed` to run it whole rather than over the changed files.
- Nothing to do unless the app's own code imports `isKitManifest` from `packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs` or `isKitRepository` from `packages/kit-tools/src/upgrade/release-manifest.mjs`: import `isKitRepository` from `packages/kit-tools/src/repository/kit-repository.mjs` instead.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/kit-repository.test.ts packages/kit-tools/tests/config/kit-guard-lib.test.ts packages/kit-tools/tests/config/gate-changed.test.ts` passes.
- `pnpm gate` passes.
