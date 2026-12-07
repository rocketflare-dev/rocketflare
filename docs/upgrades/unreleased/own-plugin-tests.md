---
breaking: false
migrations: []
areas: [plugins, scripts, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An app's own plugin package (one it wrote, or converted with `pnpm plugin convert`) is now the app's code everywhere: its tests run in the app's gate, its code is linted, and `kit:verify` reports it as the app's own.

- `plugin convert --apply` writes the new package a `release.json`, and the classifier read any `release.json` as "installed from a release". A converted plugin was therefore held as a published one: `kit:verify` reported it as unknown (a manifest with no lock row), Biome skipped it, and its tests ran only under `TEST_KIT_PACKAGES`. `classifyPluginFolders` now reads a package with a manifest and no lock row, whose surface in `.rocketflare.json` records it as the app's own (`appOwned`, or `source.repo` `.`), as the app's own. A lock row still makes it installed.
- The test tiers gain `own`: in an app, its own plugin packages, collected by every run and included in the web tsconfig's typecheck. Before, nothing collected them. `pnpm test` names them first in its package-tests line, as collected (`the app's own collected (plugin-<id>)`).
- `plugin convert` in an app writes the new package's tests into the tsconfig includes, as it already did in the kit.

## How to apply

Take `packages/kit-tools/src/upgrade/release-manifest.mjs`, `packages/kit-tools/src/gate/test-tiers.mjs` (and its `.d.mts`) and `packages/kit-tools/src/plugins/convert/plan.mjs`. Then run `node packages/kit-tools/bin/test-tiers.mjs --write`, which adds each own plugin package's tests to `apps/web/tsconfig.json`, and `pnpm gate`. An app without its own plugin package sees no change.

## Conflicts to expect

- `packages/kit-tools/src/gate/test-tiers.mjs` → a copy that edited `testTiers` → keep its edits; add `own` from `classifyPluginFolders(root).appOwned` and put it in `collected`.

## Verify

- `pnpm gate --list` in an app with its own plugin package opens the package-tests line with `package tests: the app's own collected (plugin-<id>)`.
- `pnpm kit:verify` lists that package as the app's own, not as unknown.
