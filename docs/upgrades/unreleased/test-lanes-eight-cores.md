---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm test` no longer runs its steps side by side where that leaves cores idle: on 8 cores with the kit packages' tests in the run (four lanes of one worker each), the steps run in turn. The kit's own test step on an 8-core CI machine took 206 to 213 s side by side and 151 to 162 s in turn. An app's two lanes stay side by side there, and larger machines are unchanged.

## How to apply

Nothing by hand.

## Conflicts to expect

None.

## Verify

- `pnpm test` passes, and prints `steps side by side` on 8 cores in an app.
