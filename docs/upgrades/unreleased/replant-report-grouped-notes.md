---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant report prints a grouped decision's note once, on one row listing every item it closed.

- A decision that closed several items (`"also"`, or a replayed group) is one commit with one note, and the report repeated that note on a row per item (47 times for one large group). "How each item was closed" and "Kit package files this app edits" now give it one row with the ids (and the files) together. An item closed by rule keeps its own row, since its note is its own reason.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
