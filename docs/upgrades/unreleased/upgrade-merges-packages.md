---
breaking: false
migrations: []
areas: [tools, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`kit:upgrade` and `plugin upgrade` merge a package file the app edited with the release's change; a conflict keeps the app's file and records it in the lock's `held`, merged again from that release next time.

- A kit package file the app has not changed is replaced; one it changed is merged three ways (`git merge-file`), the clean result written.
- A conflict keeps the app's file, writes `held: { "<path>": { "base", "reason" } }` to `.rocketflare.lock.json`, and the merge with its markers to `.upgrade/<version>/diffs/<path>.conflict`.
- A held file is merged from its recorded release at every later upgrade, so each change it missed is offered again; its record goes once it takes a release cleanly.
- A held file whose recorded release cannot be read (a mirror without its tag, a plugin from a local folder) is not merged: the app's file and its record stay as they are, and the report lists a `held-base-missing` item saying how to supply that release. The upgrade refuses when that release's tag moved upstream, as it does for the base and the target.
- An edited package file is merged like any other: a held file or a direct edit elsewhere in the package is never written over.
- The upgrade refuses only when it cannot act safely: a release that fails its checks, a dirty tree, the tree lock held, an unreadable `.rocketflare.json` or lock. An edited package, a conflicted file and a plugin outside the release are items in the report.
- `report.json` gains `items` (held files first, then plugins, then scaffold diffs) and `held`; the plan's `packages` gains `merged`, `held`, `deletedByApp`, `keptRemovedByKit`, `appFileThere`, `heldBaseMissing` and `warnings`.
- The upgrade no longer runs `kit:verify --save` or `pnpm gate`; its last line says how many items are left and that the gate has not run. `--no-gate` is accepted and does nothing.
- `--apply` writes each file beside itself and renames it into place, the lock last.
- `kit:upgrade` removes the `.rocketflare.json` keys no 1.x tool reads (`neverPort`, `manual`) from the app's file.

## How to apply

- Nothing is required. After an upgrade, settle `report.json` `items` in order, write a `reason` for each file in `.rocketflare.lock.json` `held`, then run `pnpm gate` (`/rf-upgrade` step 5).

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/upgrade-merge.test.ts packages/kit-tools/tests/config/upgrade-merge-attacks.test.ts` passes.
- `pnpm gate` passes.
