---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin convert` now re-points text that names a path it moved. It also leaves fewer false self-path items, and a host-crossing item now names the re-export to add.

- **Moved paths in text.** Convert used to rewrite only imports. A comment naming a moved script's 0.x path, or the package README's file map built from the plugin's `CLAUDE.md`, still named `apps/web/src/plugins/<id>/…`. A full path to a moved file, or to a plugin folder whose files all moved by one prefix, is now re-pointed in:
  - the plugin's code;
  - its guidance, folded into the README;
  - the app's files that name the plugin, `apps/evals` included.

  A path relative to the plugin's folder (`ui/index.ts` in a table) is left as written.
- **Self-path items.** `__dirname`, `import.meta.url` and similar are now read with the string literals of their call. Convert leaves no item when the path, counted from the file's new place, names the same target it named before, such as a snapshot beside the test. It leaves an item when the target differs, for example the app's migrations five levels up, or when the path cannot be read.
- **`host-crossing` items.** An app file (an eval suite, a test) importing a module the package does not export now gets the exact `export { … } from '…'` line to add to the package's `src/public.ts`, or `src/testing.ts` for a test or eval. The item also names the `exports` entry when that file is new, and the specifier to import.

## How to apply

- Nothing to do: the next `pnpm plugin convert` does it. A package converted before keeps its text: re-point any 0.x path its README or comments still name.

## Conflicts to expect

- None.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/plugin-convert.test.ts` passes.
