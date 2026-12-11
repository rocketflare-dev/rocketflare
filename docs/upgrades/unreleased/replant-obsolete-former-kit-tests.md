---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A replant's obsolete close may now delete the app's copy of a test an earlier kit release had, as it already could for a test the kit had at the pin.

- `done --rung obsolete` deletes only copies of kit tests. A test an old upgrade left behind (the inventory's `own` with `formerKit`) did not count, so it could only go through the `former-kit` item. It now counts; the app's own tests stay out of reach.

## How to apply

- Nothing to do. The change is in the replant's scripts, which run from the kit checkout.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
