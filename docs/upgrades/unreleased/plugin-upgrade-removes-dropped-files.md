---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin upgrade --apply` now removes the files a plugin's new release no longer ships when they are unchanged since install, and lists the ones the app changed instead of deleting them.

- Before, a file the release deleted or moved stayed in place ("deleted in the plugin (left in place)"), so an app upgrading a plugin that moved files kept both the old and the new copy and had to `git rm` the old ones by hand.
- Now the plan lists them under **Removed** (unchanged: the bytes are the installed release's, as `plugin add` wrote them, translated into the app's names and formatted) and **Left in place** (the app changed them). `--apply` deletes the first list and the directories it leaves empty, and reports the second. `--json` carries both as `removed` and `removedButEdited`.
- `appOwned` paths, host files and skills keep their own rules.

## How to apply

Take `scripts/plugin.mjs`.

## Conflicts to expect

None expected: the file is kit tooling a copy does not edit.

## Verify

`pnpm plugin upgrade <id> --to <version>` of a release that moved a file lists the old path under **Removed**, and `--apply` leaves the tree equal to a fresh install of that version.
