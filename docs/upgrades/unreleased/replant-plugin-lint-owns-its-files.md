---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A replant's `plugin-lint` item names the files Biome reported, not the package folder, so it no longer owns every package file no other item names.

- The item's path was `packages/plugin-<id>/`, so in `done --batch` it held every changed file of the package that no decision named, and a `"nothing": true` decision for it was refused. Its paths are now the files the plugins step's Biome run names (with every diagnostic, `--max-diagnostics=none`), and a `plugin-lint` item's package folder, from an older state or when Biome named no file, is never a catch-all: a decision claims it only by naming it in its `"files"`.
- `loop.md` says which items can close with `"nothing": true`: one whose path is a folder holds every changed file under it that no decision names.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts apps/web/tests/kit-only/replant-plugins.test.ts` passes.
