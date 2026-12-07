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
- A folder in `"files"` counts only when it is inside the item's own paths or names a package (`packages/<name>/`, or a folder in one). A wider one, such as `apps/`, is refused, and claims no file in a batch: it let any change under it count as the item's own and claim every file no other decision named.
- `--rung obsolete` refused any change. It now accepts a decision that only deletes the app's own copies of kit tests that 1.0's tests cover. A copy of a kit test is a path of a test item about one (`test-reconcile`, `test-with-edit`, `test-decide`, `test-remainder`, `test-deleted-returns`, `test-unknown-home`) or a test file the kit had at the pin (the inventory's record of it is not `own`). Any other file under `tests/`, such as the app's own tests and fixtures, is refused.
- An item naming the 0.x plugin tree's `CLAUDE.md` or `README.md`, such as a `guidance-size` item, now names `packages/plugin-<id>/README.md` after `plugin convert`. Convert folds those files into that README. An item naming any other file convert moved names it at its new place.
- When the kit tests fail, `done` and `done --batch` print every failing test file before the output's tail. The tail alone lost them.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
