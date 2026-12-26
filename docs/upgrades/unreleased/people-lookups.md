---
breaking: false
migrations: [tenant_users, users]
areas: [database, security, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

With row-level security on, a list that shows people's names no longer reads every user of the deployment. The same people are visible to the same organisations.

- The two policies on `users` look each person up by id. With 200,000 users, the query for a page of agent runs with their names took 62 ms and takes 0.6 ms.
- An app with row-level security off (`TENANT_SCOPE_MODE=off`, or `TENANCY_MODE=single`) connects as the tables' owner, which no policy applies to: it gains the indexes, and the migration is the same.
- New indexes: `tenant_users_tenant_joined_idx` for the members page and `users_created_idx` for the admin console's list of users.

## How to apply

- Run the migration. Building the two indexes blocks writes to `tenant_users` and `users`, sign-in included, until it ends. <!-- applies: info -->
- If the app has a policy of its own that says `id in (select …)`, write it as `exists (select 1 … where … = "<table>"."id")`. Put a cast of the outer column in its own `select`, `= (select "<table>"."id"::text)`: since Postgres 17.12 a bare one keeps the index from being used. <!-- applies: grep apps/web/src/** pgPolicy\( -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
