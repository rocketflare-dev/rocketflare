---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A `plugin-edit` item lists the package file it says to re-make the edit on.

- The item's only path was the 0.x tree path, while its text said to re-make the edit on a file in `packages/plugin-<id>/`. A `done --batch` decision on it was refused until `"files"` named that package file.
- The item's paths are now the 0.x path and then the package file, so a batch decision owns the package file without `"files"`. A `plugin-example-edit` item gets its 1.0 home the same way.
- `done` also reads the package file from an older state's item (`detail.home`).
- `loop.md` says so.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-plugins.test.ts` passes.
