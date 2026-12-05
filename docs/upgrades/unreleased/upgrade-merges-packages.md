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
- A saved patch (`patches/<package>.patch`) is no longer re-applied by `kit:upgrade` or `plugin upgrade`: the app's files already hold it, so they are merged like any other edit, and a held file or a direct edit elsewhere in the package is never written over. The patch file is left as it was; it no longer describes the package after an upgrade that changed a patched file.
- The upgrade refuses only when it cannot act safely. An edited package (the `kit:verify` precondition), a patch that no longer applies, a plugin that does not fit the release and a removed package the app owns a piece of are items in the report, not refusals.
- `report.json` gains `items` (held files first, then plugins, then scaffold diffs) and `held`; the plan's `packages` gains `merged`, `held`, `deletedByApp`, `keptRemovedByKit`, `appFileThere`, `heldBaseMissing` and `warnings`, and its "Patches re-applied" section becomes "Patched packages".
- The upgrade no longer runs `kit:verify --save` or `pnpm gate`; its last line says how many items are left and that the gate has not run. `--no-gate` is accepted and does nothing.
- `--apply` writes each file beside itself and renames it into place, the lock last.
- A patched kit-tools whose patch does not apply hands over to the release's upgrader as released instead of refusing.

## How to apply

- Nothing is required. After an upgrade, settle `report.json` `items` in order, write a `reason` for each file in `.rocketflare.lock.json` `held`, then run `pnpm gate` (`/rf-upgrade` step 5).

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/upgrade-merge.test.ts packages/kit-tools/tests/config/upgrade-merge-attacks.test.ts` passes.
- `pnpm gate` passes.
