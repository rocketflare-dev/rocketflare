---
breaking: false
migrations: []
areas: [scripts, config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`kit:upgrade`, `kit:verify` and the guard now refuse the inputs that used to damage a tree or mislead, and `.rocketflare.json` records `format: 1`.

- `.rocketflare.json` carries `"format": 1`. `kit:verify`, `kit:upgrade` and the guard refuse a file of a newer format, naming it, instead of reading it as this one. An absent `format` reads as 1.
- `kit:upgrade` refuses, before the first write: a release that renames a file by case only, a write to a path the app's `.gitignore` ignores, and a folder it cannot write to. A file that becomes a folder, or a folder that becomes a file, is now taken. A release tag that moved since the mirror fetched it is refused, naming both commits.
- After a gate ran during `--apply`, the undo line says the test database was migrated and git does not undo that.
- `kit:verify` also reports an ignored file inside a kit package (an ignored `src/x.js` beside `src/x.ts` changes what runs).
- The guard knows a package file however its path is spelled: through `..`, a symlink into the package, or a different case on a case-insensitive disk.
- `kit:release` refuses a release that renames a file by case only since the previous tag.

## How to apply

Take the kit's files. `kit:upgrade` writes `"format": 1` into `.rocketflare.json` itself.

## Conflicts to expect

None: every file is under `packages/kit-tools` or `scripts/`, which a copy does not edit.

## Verify

`pnpm kit:verify` reports the tree clean, and `.rocketflare.json` holds `"format": 1`.
