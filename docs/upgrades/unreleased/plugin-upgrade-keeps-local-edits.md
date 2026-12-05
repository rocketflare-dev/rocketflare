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

- A file the app changed and the release changed too is **merged three ways** (`git merge-file`: base the installed release's file, ours the app's, theirs the new release's, both releases' in the app's names and formatted as `add` formats). Line endings are set aside (a merged CRLF file is written back as CRLF). A clean merge is written; a conflict keeps the app's file exactly as it is, with the release's change in `<file>.rej` (exit 4, the surface unstamped until `--continue`): no hunk is applied to it, so none can land on a look-alike block elsewhere in the file. Before, every such file was patched and most were rejected whole.
- A file the release adds where the app already has one (tracked or not, or left by an unfinished apply and changed since) is merged against an empty base: a conflict unless identical, the app's file kept. A binary file the app changed, or one it replaced with a symlink, is a conflict, never overwritten or written through. A file the app deleted stays deleted when the release changes it (`--json`: `deletedHere`).
- The anchor `plugin.json` keeps the keys the app changed or added (`appOwned`, say) that the release did not change; a key both changed takes the release's value, and the plan names it (`--json`: `anchor`).
- The plugin's skills under `.claude/skills/<id>/` and its notes under `docs/plugins/<id>/upgrades/` (`unreleased.md` is where an app records its own edits to the plugin) go through the same merge. Before, both were overwritten with the release's bytes. A skill file the release deletes is left in place when the app changed it, and a skill the release stops declaring loses only the files the installed release shipped: the app's own files in that directory stay.
- A file the release stops shipping is removed only when it is unchanged since install AND nothing in the app, as the upgrade leaves it, imports it. One still imported is left and listed with its importers (`--json`: `removedButImported`): imports, re-exports, `require()`, a test's `vi.mock()` and a stylesheet's `@import` count, `'.'` for an `index.ts` too, from tracked files and untracked ones git does not ignore, and a file kept this way is an importer in turn.
- A plugin recorded in both `.rocketflare.json` and the gitignored `.rocketflare.local.json` is stamped in both. Before, only the sidecar was, and the committed record stayed at the old release.
- The plan lists every file the release changed once, by what the upgrade does with it, so the counts add up to the total (`--json`: `counts`, `merged`, `alreadyMerged`, `conflicts`).
- The audit an apply ends with (`add`, `upgrade`, a package plugin's too) is `pnpm plugin check <id>`: another plugin's failures are counted in its scope line and no longer make the command exit 8.
- When `pnpm provision declarations` cannot run after an apply, the warning names exactly which crons, bindings and vars are missing from the two tomls, and why the writer failed; nothing is printed when both tomls already hold them.

## How to apply

- Take the kit's `packages/kit-tools` (it arrives with the kit upgrade). Nothing in the app changes.

## Conflicts to expect

- None: the change is inside the sealed kit-tools package and the kit's docs.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-upgrade-local-edits.test.ts packages/kit-tools/tests/config/plugin-upgrade-attack.test.ts` passes.
