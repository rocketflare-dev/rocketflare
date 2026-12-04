---
breaking: false
migrations: []
areas: [database, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`db-roles.ts`, the role step of `pnpm db:migrate` and of test setup, no longer fails when two runs reach one Postgres server at once with `tuple concurrently updated` or `deadlock detected`.

- The app role is server-wide, so its `pg_authid` and `pg_db_role_setting` rows are shared by every database and every checkout; two transactions writing them conflicted (XX000) or deadlocked (40P01, opposite write orders). Rationale: `docs/CONCEPTS.md` §4, Migrations.
- Each role-wide write is skipped when the catalog already holds the value: the three `ALTER ROLE … SET`s check `pg_db_role_setting`, `NOSUPERUSER NOBYPASSRLS NOREPLICATION` runs only when one is on, and `LOGIN PASSWORD` only when `APP_DATABASE_URL` cannot already log in.
- The transaction is retried (8 tries, jittered) on 40P01, 40001, 55P03, 23505 and XX000 "tuple concurrently updated"; `CREATE ROLE` also absorbs `unique_violation` from a concurrent create.
- `applyDbRoles` takes an optional `role` (tests only, a throwaway role name). Output lines are unchanged.
- New `packages/kit-tools/tests/api/db-roles-concurrency.test.ts` races eight runs over two scratch databases under both drivers.

## How to apply

- Take the kit's `packages/kit-tools/src/database/db-roles.ts` whole. If the copy edited its statement list (another `ALTER ROLE … SET`, another attribute), re-add each such statement in the kit's conditional form: a `DO` block that writes only when `pg_roles` / `pg_db_role_setting` shows the value differs, as the kit's `roleSetting` helper does.
- Take the kit's `packages/kit-tools/tests/api/db-roles-concurrency.test.ts` unchanged; it needs the copy's `packages/kit-testkit/src/internal/ws-pg-relay.ts` and `packages/kit-testkit/src/internal/db-safety.ts`, which the kit has shipped since the neon driver.
- In `docs/CONCEPTS.md` §4 and `docs/RLS.md`, take the kit's sentences about running the role step concurrently, if the copy keeps those documents.

## Conflicts to expect

- `packages/kit-tools/src/database/db-roles.ts` → statements became conditional and the transaction is retried → keep the copy's extra statements, written in the conditional form.

## Verify

- `pnpm test api packages/kit-tools/tests/api/db-roles-concurrency.test.ts packages/kit-tools/tests/api/db-roles.test.ts` passes.
- `pnpm db:migrate` twice in a row prints `Role 'rocketflare_app' ready` both times, with the copy's role name.
- `pnpm gate` passes.
