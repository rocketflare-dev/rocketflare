---
breaking: false
migrations: []
areas: [tests, ci, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm test:db:up` uses a Postgres that is already running and starts Docker only when there is none, and the evals
workflow now calls it.

- `pnpm test:db:up` and `pnpm test` find or start the test Postgres in the same way, and both wait until it is ready.
- `.github/workflows/evals.yml` runs on a machine without Docker that has a Postgres 17 with pgvector where
  `apps/web/.env.test` connects.

## How to apply

- In `.github/workflows/evals.yml`, replace `docker compose -f apps/web/docker-compose.test.yml up -d --wait` with
  `pnpm test:db:up`.
  <!-- applies: present .github/workflows/evals.yml docker compose; done: .github/workflows/evals.yml pnpm test:db:up -->
- In `apps/web/package.json`, set the script `test:db:up` to `node ../../packages/kit-tools/bin/test-db-up.mjs`.
  <!-- applies: present apps/web/package.json "test:db:up": "docker; done: apps/web/package.json test-db-up\.mjs -->

## Conflicts to expect

None.

## Verify

- `pnpm test:db:up` names the server when one is already running.
- `pnpm gate` passes.
