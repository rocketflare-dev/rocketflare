---
breaking: true
migrations: []
areas: [tests, tools, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-tools/./gate/test-tiers#TestTiers
    change: breaking
  - row: kit-tools/./gate/test-tiers#sealedOverride
    change: compatible
---

## What changed

An app's gate runs no kit package's tests, whatever the app edited or records in `ownership`; `TEST_KIT_PACKAGES=<id>[,<id>…]|all pnpm test` runs them on request.

- `testTiers` reads no `ownership`: in an app `collected` is what `TEST_KIT_PACKAGES` asks for, none by default. The kit repository still runs every package's.
- `TEST_SEALED_PACKAGES` is the variable's old name: still read when `TEST_KIT_PACKAGES` is unset, and the printed line says so.
- `TestTiers` loses `owned` and `sealed` and gains `variable` (the name the request was read from). New `KIT_TESTS_ENV`; `SEALED_TESTS_ENV`, `TESTED_MODES` and `ownedPackages` are deprecated.
- The written forms follow the repository, not `ownership`: an app's tsconfig `include`s name no package tests, and its `biome.json` skips every kit and installed plugin package, edited or not.
- `pnpm gate --list --json` `packageTests.override` is `TEST_KIT_PACKAGES`.

## How to apply

- Run `node packages/kit-tools/bin/test-tiers.mjs --write` and commit what it changes (an app that patched or ejected a package loses that package's test includes and gains its Biome skip).
- Replace `TEST_SEALED_PACKAGES` with `TEST_KIT_PACKAGES` in the app's own scripts and CI.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/test-tiers.test.ts apps/web/tests/config/test-tiers.test.ts` passes.
- `pnpm gate --list` prints `package tests: not collected`.
