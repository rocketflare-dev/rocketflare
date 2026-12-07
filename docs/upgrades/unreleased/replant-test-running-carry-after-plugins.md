---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`replant next` serves a carry leftover whose `done` runs tests (a stylesheet's, which runs the theme floors) after the database item and the plugin items that leave a package that does not load.

- `next --all` listed every carry leftover first, so a theme leftover's `done` ran the contrast and kit-token tests while a converted plugin package still failed to load. Those leftovers now sit after the database item and the unloadable plugin items, in a section of their own (`carry-leftover, runs tests`).
- Whether an item's `done` runs tests is one rule for every kind, the paths `done` selects tests by (`pathSelectsTests` in `scripts/replant/item-tests.mjs`).
- `loop.md` says so.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
