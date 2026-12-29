---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm provision --database url` deploys an app on any Postgres 17 that Hyperdrive reaches, not only Neon, and checks that each database can run it first.

- Without `--database`, an app on Neon is provisioned as before. `pnpm provision database` is the new name of `provision neon`, which still works.
- An app whose tomls name a Hyperdrive config, on a machine with no `apps/web/.provision.json`, is now asked for `--database` instead of being given a Neon project.
- `/rf-provision` no longer asks which driver to use: it deploys on Neon unless the person asks for another host, such as PlanetScale.
- `pnpm db:migrate` takes the owner's name from the server, so a host whose usernames carry a suffix (`postgres.<branch>`) works.
- `provision:cloudflare` reads `DIRECT_DATABASE_URL`; `NEON_DATABASE_URL` still works.

## How to apply

- To move provisioning of an app that is not on Neon to these commands, put each environment's direct connection string in `apps/web/.provision.env` as `PROVISION_DATABASE_URL_STAGING` and `PROVISION_DATABASE_URL_PRODUCTION`, and pass `--database url`. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm provision --help` lists `--database`.
- `pnpm gate` passes.
