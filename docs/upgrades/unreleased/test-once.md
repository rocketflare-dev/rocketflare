---
breaking: false
migrations: []
areas: [tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit's tests no longer hold one behaviour at several layers: the API test stays, with the assertions only a lower test had.

- `.claude/rules/kit/testing.md` says so for an app's own tests: once, at the highest layer that shows it

## How to apply

None.

## Conflicts to expect

- A kit package's test file you edited, now smaller or gone → take the kit's, and keep a test of your own change in `apps/web/tests/`

## Verify

- `pnpm gate` passes.
