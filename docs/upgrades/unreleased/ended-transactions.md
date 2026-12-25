---
breaking: false
migrations: []
areas: [db]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A query on an ended transaction is refused.

- Once a `db.transaction` callback has settled, a statement on its `tx`, or on a savepoint opened in it, rejects with
  `EndedTransactionError`, on both drivers. Before, what happened depended on the driver
- It comes from a missing `await`, or from deferred work that uses `tx`

## How to apply

- Find work that uses `tx` after its callback: a promise not awaited inside it, or a `defer` that closes over `tx`. Await
  it inside, or give it the database handle.
  <!-- applies: grep apps/web/src/** \.transaction\( -->

## Conflicts to expect

- `packages/kit-core/src/db/client.ts` → each opener wraps its handle in `fenceTransactions` → take the kit's and re-make
  the app's edit.

## Verify

- `pnpm gate` passes, and no log holds "This transaction has ended".
