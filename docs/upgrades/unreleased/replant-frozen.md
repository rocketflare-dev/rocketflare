---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A 0.x app replants from kit 1.19.0, whatever the newest release is, and then upgrades from there like any 1.x app.

- The replant's tool is no longer in later releases. `kit:upgrade` in a 0.x app prints the commands, which clone the kit at 1.19.0.
- An app already on 1.x changes nothing, one that was replanted included.

## How to apply

- An app still on 0.x: replant it from a checkout of the kit at 1.19.0 (`docs/REPLANT.md`). <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
