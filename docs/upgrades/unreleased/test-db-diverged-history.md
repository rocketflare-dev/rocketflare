---
breaking: false
migrations: []
areas: [testkit, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The test setup now recognises a per-checkout test database whose migrations came from another journal, and recreates it.

- The test database is named from a hash of the checkout's path. A checkout removed and made again at the same path (a worktree planted again, a replant rerun) reused the earlier checkout's database. drizzle then applied the next migration again and the suite stopped with "type … already exists".
- `ensureTestDatabase` now compares the applied migrations with the checkout's journal (`historyDiverges`, kit-internal, in `packages/kit-tools/src/gate/internal/test-db-history.mjs`). If they are not a prefix of it and the database carries this checkout's `rocketflare-test-checkout:` label, it drops the database and creates it again. If the database has no such label, it is left alone and the error names the `DROP DATABASE` to run.
- An "already exists" failure during test setup no longer suggests checking that the database is up. It says the migration history differs, and names the drop.

## How to apply

- Nothing to do. The change is in `packages/kit-testkit` and `packages/kit-tools`, which the upgrade replaces.

## Conflicts to expect

- If the app edited `packages/kit-testkit/src/fixtures/db.ts` (`ensureTestDatabase`) or `packages/kit-testkit/src/startup-error.ts`, keep its edit and take the new existence check and hint around it.

## Verify

- `pnpm test` passes.
- To see the recovery, lower the newest `created_at` in this checkout's test database's `drizzle.__drizzle_migrations` by one, then run `pnpm test api` on any api file. The run prints "dropping and creating it again", then passes.
