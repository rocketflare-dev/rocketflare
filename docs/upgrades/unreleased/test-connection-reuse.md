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

- Keep the `beforeAll` that calls `lendClientsForTests(true)` in `packages/kit-testkit/src/setup/api-setup.ts`: without it each request opens its own connection, as before.
  <!-- applies: edited packages/kit-testkit/src/setup/api-setup.ts; done: packages/kit-testkit/src/setup/api-setup.ts lendClientsForTests\(true\) -->

## Conflicts to expect

- `packages/kit-core/src/db/client.ts` → `createDatabase` borrows a shared client when lending is on → keep both.
- `packages/kit-testkit/src/setup/api-setup.ts` → a `beforeAll` turns lending on → keep both.

## Verify

- `pnpm gate` passes.
