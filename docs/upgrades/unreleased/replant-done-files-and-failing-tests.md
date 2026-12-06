---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`done` accepts four closes it refused or misled on, and names every failing test file.

- An edit-scaffold, test, guidance or import item whose change landed in another file was refused with "none of this item's paths changed". A kit package is one such file. A path the decision names in `"files"` now counts as the item's own.
- `--rung obsolete` refused any change. It now accepts a decision that only deletes the app's own copies of kit tests that 1.0's tests cover.
- An item naming the 0.x plugin tree's `CLAUDE.md` or `README.md`, such as a `guidance-size` item, now names `packages/plugin-<id>/README.md` after `plugin convert`. Convert folds those files into that README. An item naming any other file convert moved names it at its new place.
- When the kit tests fail, `done` and `done --batch` print every failing test file before the output's tail. The tail alone lost them.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
