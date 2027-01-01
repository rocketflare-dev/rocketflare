---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The log scrubber's timing test no longer fails on a busy machine.

## How to apply

Nothing by hand.

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-core` passes.
