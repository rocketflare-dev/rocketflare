---
breaking: false
migrations: []
areas: [db, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

1.17.0's step about work that outlives its transaction looked only for `db.transaction(…)`, so an app that uses the SDK's `transaction(db, …)` helper was told "not applicable".

- Nothing changes in this release. Since 1.17.0 a statement on `tx` after the callback has settled is refused with `EndedTransactionError`, through the helper too

## How to apply

- In each `transaction(db, async tx => …)`, look for work on `tx` that can outlive the callback: a call with no `await` or `return`, a promise kept in a variable and never awaited, or a `defer` or `waitUntil` that uses `tx`. Await it inside the callback, or give it the database handle and start it after the commit. Where every call on `tx` is awaited or returned, there is nothing to do. <!-- applies: grep apps/web/src/**/*.ts (?<![.\w])transaction(?:<[^()]*>)?\(\s*[\w.]+,\s*(?:async\b|\(?\w+\)?\s*=>|\w+\s*\)) -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes, and no log holds "This transaction has ended"
