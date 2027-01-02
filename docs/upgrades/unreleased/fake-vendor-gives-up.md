---
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The test kit's `fakeVendor` ends a call when its caller gives up, as a real `fetch` does, so a late answer no longer writes in the middle of another test.

- A call whose `signal` has ended rejects with the signal's reason, however long the responder takes

## How to apply

- A test that let a `fakeVendor` responder answer after the caller's time limit now sees the call rejected.
  <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
