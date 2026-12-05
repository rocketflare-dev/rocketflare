---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The files and outputs 1.0.0 freezes now carry and check a version: every `pnpm plugin … --json` document opens with `format`, and `plugin`, the bootstrap and the rename refuse a newer `.rocketflare.json`.

- `pnpm plugin add|upgrade|remove|check|list --available --json`, and `plugin upgrade`'s `.upgrade/plugins/…/plan.json`, open with `format: 1` (`PLUGIN_JSON_OUTPUT_FORMAT`). The `rf-plugin` skill reads it first and stops on a number it does not know.
- `pnpm plugin`, `pnpm bootstrap` (its first step) and the rename refuse a `.rocketflare.json` whose `format` is newer than their kit-tools reads, naming it, instead of reading it and writing it back in the old meaning. `readManifest` throws `ManifestFormatError`.
- `.rocketflare.local.json` (the `plugin --local` sidecar) carries `format: 1` when written; absent reads as 1; a newer one is refused the same way.
- `packages/kit-tools/tests/config/fixtures/golden/` holds 1.0.0's example of each frozen file (the lock, a patch and its ownership record, a plugin package's `release.json`, the upgrade's `report.json`, an app's `.rocketflare.json`); `golden-formats.test.ts` fails when today's writer produces a different shape.

## How to apply

- Take `packages/kit-tools` and the `rf-plugin` skill. Nothing in the app changes.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/golden-formats.test.ts packages/kit-tools/tests/config/manifest-lib.test.ts` passes.
- `pnpm plugin list --available --json` prints `"format": 1` first.
