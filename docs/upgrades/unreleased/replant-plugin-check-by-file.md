---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A `plugin-check` item that fails on the typecheck names its files and can close on its own.

- Its path was the whole package (`packages/plugin-<id>/`), and a batch decision on it was refused because no changed file matched that path. The plugins step now runs the package's typecheck again and names the files with errors as the item's paths.
- Errors in a file another open item already holds (a `plugin-convert-left`, a `plugin-rewrite`, a `plugin-edit`) are moved to that item. `next --id` prints them there, and the plugin-check item keeps only the rest. When every error belongs to another item, no plugin-check item is made for it.
- In `done --batch`, a folder among an item's paths covers the files under it, when no decision names the file itself.
- `"files"` is documented for any decision, not only a seam or a move: in `done --help`, `SKILL.md`, `loop.md` and the plugin-check item's text.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
