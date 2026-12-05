---
breaking: true
migrations: []
areas: [tools, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An app edits a kit package file directly. `pnpm kit:own` and everything it recorded are gone: copy-out, patch, eject, release, the patch files, `.rocketflare.json` `ownership` and `overrides`, and "leaving the kit".

- `pnpm kit:own` is removed, with `packages/kit-tools/bin/own.mjs` and its library. There is nothing to record before an edit: the guard pauses the first edit to a package file once with a note, `pnpm kit:verify` lists the file, and `pnpm kit:upgrade` merges the release's changes into it (a conflict keeps the app's file and holds it in `.rocketflare.lock.json` `held`).
- A patch file under the app's `patches` folder is no longer read or written by any tool. `kit:verify` no longer compares a package with its patch, and the upgrade no longer hands over to a patched kit-tools.
- `.rocketflare.json` `ownership`, `overrides`, `neverPort` and `manual` (and their `$` notes) are no longer read. `kit:upgrade` removes them from an app's file; a reader meeting them ignores them.
- The lock's packages record each package's digest as shipped only: no `patched` digest, for a kit package or a plugin's row.
- `kit:verify --save` is removed: the rename, `kit:upgrade` and `pnpm plugin add|upgrade|remove` write the lock.
- Dependency drift is a line in `kit:verify`'s report, with no record to accept a version: a name pnpm's own `overrides` pins is not reported.
- The guard no longer holds a turn over an ownership record, and no app "leaves the kit": the guard keeps steering and the update check keeps offering releases.
- `pnpm plugin upgrade` merges a plugin package per file as `kit:upgrade` does; `pnpm plugin remove` no longer refuses a patched or ejected package.

## How to apply

- An app with a `patches` folder at its root: its patched files are already edits on disk, which `kit:verify` lists and `kit:upgrade` merges. Delete the folder and commit.
- Nothing else: `kit:upgrade` removes the retired `.rocketflare.json` keys itself. An app that relied on an `overrides` record to accept a dependency version pins it in pnpm's own `overrides` (`pnpm-workspace.yaml`) instead.
- A script or CI step that ran `pnpm kit:own` or `pnpm kit:verify --save` drops that step.

## Conflicts to expect

None: the removed files are kit-tools', and the retired keys are dropped by the upgrade.

## Verify

- `pnpm kit:verify` exits 0 and lists any package file the app edited.
- `.rocketflare.json` holds no `ownership`, `overrides`, `neverPort` or `manual` key after the upgrade.
