---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The database tests finish sooner: the requests of a test file share one pool of Postgres connections, as they share Hyperdrive's in production.

- Before, each request a test made opened a connection of its own and closed it. The app itself is unchanged: sharing is off unless the test setup turns it on.

## How to apply

Nothing to apply.

## Conflicts to expect

- `packages/kit-core/src/db/client.ts` → `createDatabase` borrows a shared client when lending is on → keep both.
- `packages/kit-testkit/src/setup/api-setup.ts` → a `beforeAll` turns lending on → keep both.

## Verify

- `pnpm gate` passes.
