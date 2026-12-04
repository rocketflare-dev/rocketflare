---
breaking: true
migrations: []
areas: [tests, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
replant: true
---

## What changed

An app collects, typechecks and lints a kit package's tests only once it patches or ejects that package; the kit repository still runs every package's.

- New public module `@rocketflare/kit-tools/gate/test-tiers`: `testTiers(root)` answers which packages' tests run, from `.rocketflare.json` `ownership` (modes `patch` and `eject` count, `copy-out` does not; a malformed record is refused with every problem named).
- `testDirs` (the web projects), `apps/cli/vitest.config.ts` and `apps/evals/vitest.unit.config.ts` collect only those packages' tests; `apps/cli` gains the `@rocketflare/kit-tools` devDependency.
- The tsconfig `include`s of `apps/web`, `apps/cli` and `apps/evals` name only those packages' tests, and in an app `biome.json` skips every sealed package (`!packages/kit-…`). The rename writes the app's form; `node packages/kit-tools/bin/test-tiers.mjs --write` rewrites it after a hand edit; `tests/config/test-tiers.test.ts` holds it equal.
- `TEST_SEALED_PACKAGES=<id>[,<id>…]|all` adds sealed packages' tests to one run.
- `pnpm test`, `pnpm gate` and `pnpm gate --list` print one line saying which packages' tests ran; `--list --json` gains `packageTests`.
- `pnpm gate --changed` also runs every test that imports a tooling module (kit-tools' `src/` and `bin/`, the root `scripts/`) that reads files.

## How to apply

A copy on 0.x does not port this: 1.0 is the replant release. Replant onto 1.0; the replanted app gets the app's form of the tsconfigs and `biome.json`.

## Conflicts to expect

None for a replanted copy. An app that added its own `!packages/kit-…` entry to `biome.json` sees it rewritten to the sealed list.

## Verify

- `node packages/kit-tools/bin/test-tiers.mjs` prints that package tests are not collected and exits 0.
- `pnpm gate` passes.
