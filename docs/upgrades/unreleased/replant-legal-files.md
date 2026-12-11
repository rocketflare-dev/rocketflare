---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A replant carries an app's own `LICENSE` and `SECURITY.md` instead of replacing them with the kit's, and keeps the kit's MIT notice in `LICENSES/kit-MIT.txt` beside an own `LICENSE`.

- `LICENSE` and `SECURITY.md` are no longer kit machinery in the inventory: the copy's edited file is a `release` carry, taken whole.
- Kept as the release has them when the app left the kit's file as it was at the pin.
- One the app deleted is an item: 1.0 plants the kit's, and keeping it is the app's choice.
- With an own `LICENSE`, `LICENSES/kit-MIT.txt` stays; when the tree has none, it is written from the release's `LICENSE`.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-carry-seams.test.ts` passes in the kit repository.
