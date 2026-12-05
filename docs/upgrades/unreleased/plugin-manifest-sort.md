---
breaking: false
migrations: []
areas: [plugins, scripts, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin manifest may now sort its files into engine and scaffold (`scaffold`, `entries`), and `pnpm plugin check` warns when a plugin is unsorted or its scaffold and engine import each other past the declared doors.

- `scaffold { files, tests, mounts { server, ui }, hashes }`: the routes, pages, nav, CLI commands and the tests that drive them, which are copied into the app as an example domain when plugins move into packages. Every other file under `paths` is engine.
- `entries { server, ui, contracts, cli }`: the files the scaffold imports the engine through.
- `scaffold.hashes` is derived: `pnpm plugin export` (and `export <id> --in-place`) writes the SHA-256 of each scaffold file, beside `uses` and `hashes`.
- A key of the wrong type fails like any manifest field. Everything else is a warning under `<id>:shape:<kind>:<file>`: `unsorted` (one per plugin that declares neither key), `manifest-key`, `scaffold-outside-paths`, `scaffold-unmatched`, `mount`, `engine-imports-scaffold`, `scaffold-imports-engine`, `test-sort` and `entry`. The exit code is unchanged.
- `plugin add`, `upgrade` and `remove` still read `paths` alone. An older kit ignores both keys, so a plugin that declares them still installs there.
- The shape check's thin-pages rule now takes the file that lazily loads a page as its route table, so a page loaded from a UI mount (`ui/routes.ts`) is no longer reported as a reused `widget`; `tests/config/plugins.test.ts` holds a manifest's `scaffold.mounts.ui` to the UI entry's import allowlist.
- The rules are in a new shipped library, `packages/kit-tools/src/plugins/plugin-sort.mjs` (with its `.d.mts`); `pluginManifestProblems` in `packages/kit-tools/src/plugins/internal/plugin-lib.mjs` calls it.

## How to apply

Take `packages/kit-tools/src/plugins/plugin-sort.mjs`, `packages/kit-tools/src/plugins/plugin-sort.d.mts`, and the changes to `packages/kit-tools/bin/plugin.mjs` (`checkSort`, `currentScaffoldHashes`, the two `export` writes) `packages/kit-tools/src/plugins/internal/plugin-lib.mjs` (the `sortManifestProblems` import and call), `packages/kit-tools/src/plugins/plugin-shape.mjs` (the `loaders` map) and `apps/web/tests/config/plugins.test.ts` (the `mounts` added to the UI entries). Then run `pnpm plugin check`: every installed plugin that declares neither key gets one `unsorted` warning. Sort a plugin you own by the pattern in `apps/web/src/plugins/example-feature/plugin.json`, then run `pnpm plugin export <id> --in-place` to record its scaffold hashes.

## Conflicts to expect

A copy that edited `packages/kit-tools/bin/plugin.mjs` near `checkShape` or `exportInPlace` merges by hand: keep its edit and add the `checkSort(s, anchor, { add })` call after `checkShape`, and the `withScaffoldHashes` wrap around the manifest each `export` writes.

## Verify

`pnpm plugin check` exits 0 and lists one `<id>:shape:unsorted:<manifest>` warning per unsorted plugin, and none for `example-feature`. `pnpm plugin export example-feature --in-place` leaves `plugin.json` unchanged.
