---
breaking: false
migrations: []
areas: [knowledge, api, database, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A knowledge search by an owner or an admin returns the best passages in a large organisation, as it already did for everyone else.

- The vector index holds the passages of every organisation, and gave about 40 candidates before the organisation was looked at. In an organisation with 30,000 of 100,000 passages, an admin's search got 9 candidates of 50 and 3 of the 10 best; it now gets all of them, for one more round trip.
- Inviting somebody no longer reads every member of the organisation for each address. With 20,000 members the check took 53 ms and takes 2.
- The groups list counts its members without looking each one up. With 60,000 memberships it took 166 ms and takes 9.

## How to apply

- In a vector search of the app's own over `chunks`, or over any table several organisations share, run `set local hnsw.iterative_scan = relaxed_order` first, in the same transaction. <!-- applies: grep apps/web/src/** <=> -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
