---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin manifest's `entries.server`, `entries.ui`, `entries.contracts` and `entries.cli` may each be one file or a non-empty list of files, and a scaffold file may import the engine through any listed one.

- One UI entry could not serve a light page and a heavy one: a page either loaded a charting library's CSS and module-init through the shared entry, or imported past it and drew `scaffold-imports-engine`.
- Now `"ui": ["…/ui/public.ts", "…/ui/charts.ts"]` gives the heavy half a door of its own. `plugin check` holds each listed file to the entry rule (exists, is engine, re-exports no scaffold file), and a list that is empty or holds anything but file paths fails like any wrongly typed field.
- A manifest whose entries are single strings, as every manifest written so far, is unchanged.

## How to apply

Take `packages/kit-tools/src/plugins/plugin-sort.mjs`.

## Conflicts to expect

None expected: the file is kit tooling a copy does not edit.

## Verify

`pnpm plugin check` accepts a manifest whose `entries.ui` is a list of two files, with no `scaffold-imports-engine` warning for a page importing through the second.
