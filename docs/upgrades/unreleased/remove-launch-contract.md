---
breaking: false
migrations: []
areas: [scripts, ci, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The kit no longer carries the Launch kit contract: `launch.kit.json`, its conformance checker and the opt-in "Verified by Launch?" CI step are gone, and nothing replaces them.

- Deleted `launch.kit.json`, `scripts/kit-check.mjs` (+ `.d.mts`) and `scripts/lib/kit-manifest.mjs` (+ `.d.mts`).
- Deleted `scripts/gate-verified.mjs` and `scripts/lib/gate-verified-lib.mjs` (+ `.d.mts`); `ci.yml`'s `Gate` job always runs the full `pnpm gate` and needs only `contents: read`.
- `packages/kit-tools/bin/rename.mjs` and `scripts/upgrade.mjs` no longer special-case `launch.kit.json` (`renameKitManifest`, `topLevelObjectSpan` and `KIT_MANIFEST_FILE` are gone from `packages/kit-tools/src/setup/internal/rename-lib.mjs`).
- `.rocketflare.json` drops `launch.kit.json` from `manual` and the Launch-only `kit.id`.
- The 0.x upgrader treated a `manual` entry the kit's own manifest dropped between the two releases as no longer manual (`retiredManual`), so a file the kit deleted with its entry was ported as a deletion. The 1.x upgrader has no `manual` class: it deletes a file the release deletes only when the app left it untouched.
- The kept dependency-free readers `packages/kit-tools/src/repository/internal/toml-lite.mjs` and `packages/kit-tools/src/repository/yaml-lite.mjs` only changed their comments.

## How to apply

- A copy on 0.x does not port this: 1.0 is the replant release, and a replanted app has none of these files. By hand, delete `scripts/kit-check.mjs`, `scripts/kit-check.d.mts`, `scripts/lib/kit-manifest.mjs`, `scripts/lib/kit-manifest.d.mts`, `scripts/gate-verified.mjs`, `scripts/lib/gate-verified-lib.mjs`, `scripts/lib/gate-verified-lib.d.mts` and `launch.kit.json` with `git rm`.
- In `.rocketflare.json`, remove `"launch.kit.json"` from the `manual` list and remove the `"id"` key from the `kit` block; nothing reads either any more.
- In `.github/workflows/ci.yml` (yours to edit, so the upgrade does not patch it), delete the `Verified by Launch?` step, remove the `if: steps.verified.outputs.verified != 'true'` condition from the pre-pull step and from the final `pnpm gate` step, delete the `pnpm gate build (the rest passed in Launch on this tree)` step, and reduce the `Gate` job's `permissions` to `contents: read`.
- In `.github/workflows/deploy.yml`, reduce the `ci` job's `permissions` to `contents: read`, to match `ci.yml`.
- Delete the repository variable `LAUNCH_GATE_APP_ID` if it was ever set (`gh variable delete LAUNCH_GATE_APP_ID`); nothing reads it.
- Nothing replaces the contract: if the copy's own scripts, docs or CI named `launch.kit.json`, `kit-check.mjs` or `gate-verified.mjs`, delete those references.

## Conflicts to expect

- `.github/workflows/ci.yml` → the attestation step and its conditions are gone → apply the `ci.yml` step above by hand, keeping any steps the copy added.
- `packages/kit-tools/src/setup/internal/rename-lib.mjs` → the Launch manifest section was removed → take the kit's file (it is in the sealed kit-tools package from 1.0).

## Verify

- `ls launch.kit.json scripts/kit-check.mjs scripts/gate-verified.mjs 2>/dev/null` prints nothing.
- `git grep -n -e launch.kit.json -e kit-check.mjs -e gate-verified -e LAUNCH_GATE_APP_ID` prints nothing outside `docs/upgrades/` and `CHANGELOG.md`.
- `pnpm gate` passes.
