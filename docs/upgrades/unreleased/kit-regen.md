---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`plugin-api-doc.mjs` can now be imported without running: it exports `surfaceOutputs(root)`, the two files it writes, and runs only as a command.

- `packages/kit-tools/bin/plugin-api-doc.mjs` exports `surfaceOutputs(root)` and guards its command with `isEntry`; the command, its `--check` and its exit codes are unchanged.

## How to apply

- Nothing to do: `kit:upgrade` takes the file, and an app that runs `node packages/kit-tools/bin/plugin-api-doc.mjs` gets the same files as before.

## Conflicts to expect

None, unless the app edited `packages/kit-tools/bin/plugin-api-doc.mjs`: keep the app's change and the `isEntry` guard.

## Verify

- `node packages/kit-tools/bin/plugin-api-doc.mjs --check` prints that the plugin surface is up to date.
- `pnpm gate` passes.
