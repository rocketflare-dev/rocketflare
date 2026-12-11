---
breaking: false
migrations: []
areas: [tooling, config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The rename now gives the dev compose file's neon-proxy connection string the same Postgres owner as `POSTGRES_USER`, so a hyphenated slug's local neon proxy logs in as a role that exists.

- The owner rule matched `postgresql://` but not `postgres://`, so `apps/web/docker-compose.dev.yml`'s `PG_CONNECTION_STRING` got the slug (`postgres://my-app:…`) while `POSTGRES_USER` and the healthcheck got its snake form (`my_app`). Both schemes now get the snake form.

## How to apply

- An app renamed with a hyphenated slug: in `apps/web/docker-compose.dev.yml`, make the user in `PG_CONNECTION_STRING` (`postgres://<user>:…`) the same as `POSTGRES_USER` (the slug with `-` as `_`). An app that already fixed it by hand, or whose slug has no hyphen, has nothing to do.

## Conflicts to expect

None.

## Verify

- `grep -n "PG_CONNECTION_STRING\|POSTGRES_USER" apps/web/docker-compose.dev.yml` shows the same user in both.
- `pnpm dev:db:up --neon` starts the proxy and `pnpm db:migrate` reaches the database through it.
