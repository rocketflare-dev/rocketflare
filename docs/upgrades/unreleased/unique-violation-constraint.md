---
breaking: false
migrations: []
areas: [api, db, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./db/client#isUniqueViolation
    change: compatible
---

## What changed

`isUniqueViolation(err, constraint?)` takes an optional constraint name and is then true only for a unique violation of that constraint, under both drivers.

- The name is read from the error's `cause` chain: postgres.js's `constraint_name`, Neon's (and its pool's) `constraint`. Without `constraint` it answers as before.
- The driver conformance suite (`@testkit/conformance` database, `tests/driver/`) proves it under `postgres` and `neon`, in and out of a transaction.
- `apps/web/tests/config/driver-results.test.ts` now refuses `err.constraint_name` read by hand.
- The same function is re-exported unchanged from `@rocketflare/kit-core/http/errors`, `@rocketflare/kit-sdk/db` and `@/plugins/api`.

## How to apply

- Nothing is required. Code that tested `isUniqueViolation(err)` and then compared `err.constraint_name` (or `err.cause.constraint`) by hand should call `isUniqueViolation(err, '<constraint>')`: the driver-results guard now fails a `constraint_name` read.

## Conflicts to expect

- `apps/web/tests/config/driver-results.test.ts`, where an app changed it: keep both.

## Verify

- `pnpm test driver` passes, and `GATE_SUITE_DRIVER=neon pnpm test driver` passes.
- `pnpm test config apps/web/tests/config/driver-results.test.ts` passes.
- `pnpm gate` passes.
