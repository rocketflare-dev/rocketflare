---
breaking: true
migrations: []
areas: [plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin names the kit releases it supports with a `kit` semver range in `plugin.json` (`">=1.0.0 <2"`), replacing `minKit`, and the per-member hashes are gone: `plugin check` checks a plugin by name and by its own typecheck.

- A plugin outside its range is a warning in `pnpm plugin check`, `add` and `upgrade`, and an item in `pnpm kit:upgrade`'s report; it is never refused. A vendored plugin's range is not checked.
- `plugin check` compares every name a plugin imports with the kit's public ledger (`docs/ledger/`), then runs the plugin package's typecheck.
- `pnpm plugin add|upgrade <repo>@<ref>` reads a branch whose name holds a `/` (`@kit/my-branch`) as the ref; it was read as part of the repository path.
- In the kit repository, `kit:verify` checks a plugin package installed from a release (a `packages/plugin-<id>/` with its own `release.json`) against that manifest instead of reporting it as an unknown package, and `kit:manifest` leaves it out of the kit's `release.json`; an app's verify is unchanged.
- `docs/ledger/` now ships in every app (it left `kitOnly`), so the by-name check runs in an app as it does in the kit. `kit:upgrade` replaces it as untouched scaffold; never edit it.
- Gone: `packages/kit-tools/api.json`, `hashes` and `hashesFrom` in `plugin.json`, `--accept-changed`, `--hashes` and `--no-hashes`, `docs/ledger/plugin-entries.json`, `scaffold.hashes` (`scaffoldHashes` and `withScaffoldHashes` in `plugin-sort.mjs`; a manifest still carrying the key gets the `manifest-key` warning) and `plugin check --source`, which compared them. A manifest that still carries `minKit` or `hashes` is reported, and `pnpm plugin export <id>` rewrites it (`minKit: "X.Y.Z"` becomes `kit: ">=X.Y.Z"`).
- `pnpm kit:upgrade` reports an installed plugin the target release breaks by name (`removed`) or by range (`outside-range`), and `cannot-compare` when the target ships no ledger or the plugin declares no range.
- `.rocketflare.json` `defaultPlugins`: a plugin whose range does not admit the release is a release-check problem; a `minKit` floor is reported with its fix.
- `pnpm plugin` exits 6 only for an unmet requirement (a missing required plugin, or dependents left behind on `remove`).
- `.github/workflows/plugin-ci.yml` proves a plugin package at the oldest and the newest kit release inside the ranges of the plugin and everything it requires, and refuses a tree plugin and a `minKit`-only manifest by name. `scripts/plugin-matrix.mjs` reads plugin packages only.

## How to apply

- For each plugin package the app authors: run `pnpm plugin export <id> --in-place`, then check the `kit` range it wrote.
- Drop `--accept-changed`, `--hashes` and `--no-hashes` from any script that passes them.

## Conflicts to expect

None.

## Verify

- `pnpm plugin check` passes, with no `kit-range` warning for the app's own plugins.
