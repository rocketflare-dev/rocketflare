---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin upgrade <id>` on a plugin copied into the app (a tree plugin) never loses the app's edit to it:

- A file the app changed and the release changed too is **merged three ways** (`git merge-file`: base the installed release's file, ours the app's, theirs the new release's, both releases' in the app's names and formatted as `add` formats). A clean merge is written; a conflict keeps the app's file, and the release's hunks that do not fit go to `<file>.rej` (exit 4, the surface unstamped until `--continue`). Before, every such file was patched and most were rejected whole.
- The plugin's skills under `.claude/skills/<id>/` and its notes under `docs/plugins/<id>/upgrades/` (`unreleased.md` is where an app records its own edits to the plugin) go through the same merge. Before, both were overwritten with the release's bytes. A skill file the release deletes is left in place when the app changed it.
- A file the release stops shipping is removed only when it is unchanged since install AND nothing in the app, as the upgrade leaves it, imports it. One still imported is left and listed with its importers (`--json`: `removedButImported`).
- A plugin recorded in both `.rocketflare.json` and the gitignored `.rocketflare.local.json` is stamped in both. Before, only the sidecar was, and the committed record stayed at the old release.
- The plan lists every file the release changed once, by what the upgrade does with it, so the counts add up to the total (`--json`: `counts`, `merged`, `alreadyMerged`, `conflicts`).
- The audit an apply ends with (`add`, `upgrade`, a package plugin's too) is `pnpm plugin check <id>`: another plugin's failures are counted in its scope line and no longer make the command exit 8.
- When `pnpm provision declarations` cannot run after an apply, the warning names exactly which crons, bindings and vars are missing from the two tomls, and why the writer failed; nothing is printed when both tomls already hold them.

## How to apply

- Take the kit's `packages/kit-tools` (it arrives with the kit upgrade). Nothing in the app changes.

## Conflicts to expect

- None: the change is inside the sealed kit-tools package and the kit's docs.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-upgrade-local-edits.test.ts` passes.
