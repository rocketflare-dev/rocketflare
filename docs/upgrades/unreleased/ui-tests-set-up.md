---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A UI test that needs fixture units can share its worker's loaded app: it renders with a `kitUi` whose `contracts` are built with them, and mocks no barrel. The kit's own tests of the agents pages and of `ui-contracts` do so now.

- `.claude/rules/kit/testing.md` says so for an app's own UI tests

## How to apply

None. A UI test of yours that mocks `@rocketflare/shared/plugins` still works, isolated.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
