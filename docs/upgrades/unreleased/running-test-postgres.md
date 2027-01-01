---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm test` and `pnpm gate` use a Postgres that already answers where `apps/web/.env.test` connects, and make no Docker call then. They start the compose file's only when nothing answers.

- The server needs Postgres 17 or later, `vector` and `pg_trgm`, and a user that may create databases and roles. One that lacks something is refused with what it lacks.
- It may be a container or a server installed on the machine. Each checkout still makes its own database there.
- The lock that keeps two checkouts' runs apart is named by the port the tests connect to.
- A change to `docker-compose.test.yml` reaches a container that is already running at the next `pnpm web test:db:up`, no longer at the next `pnpm test`.

## How to apply

- Start Postgres 17 with pgvector on `.env.test`'s port before `pnpm gate` in a CI job without Docker, and copy the settings in `apps/web/docker-compose.test.yml` (`max_connections=300` above all). <!-- applies: info -->

## Conflicts to expect

- `packages/kit-tools/bin/test.mjs` → the start of the test Postgres rewritten → take the kit's, and make the app's edit again.

## Verify

- `pnpm gate` passes, and a second `pnpm test` prints `already running`.
