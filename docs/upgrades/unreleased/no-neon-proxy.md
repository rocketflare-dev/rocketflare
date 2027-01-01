---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm test` and `pnpm gate` need one Postgres and nothing else: the local Neon proxy and the second run of the driver checks through it are gone.

- The driver checks still run in every gate, under `postgres`. Nothing changes in the `neon` driver, in what an app deploys, or in `pnpm dev:db:up --neon`, which keeps its own proxy.
- To run the tests under `neon`, give them a throwaway Neon branch (`TEST_DATABASE_BRANCH`, `.claude/rules/kit/testing.md`, "No Docker"). `pnpm test driver` there is the driver checks alone.
- `GATE_SUITE_DRIVER=neon` without a Neon branch is refused; it used to run through the proxy.
- The `⚠ [kit-check] driver-seam` warning of an app on one driver is gone with the run it was about. Driver-specific code still fails or warns as before (`driver-results`).
- `pnpm web test:db:up:neon` is removed, and `pnpm web test:db:down` also removes a proxy container left from before.

## How to apply

- Delete the `neon-proxy-test` service from `apps/web/docker-compose.test.yml` if the merge left it: nothing starts it. Keeping it breaks nothing. <!-- applies: edited apps/web/docker-compose.test.yml -->
- Delete `--profile neon` from the `docker compose -f apps/web/docker-compose.test.yml` commands in the app's workflows. Left in, it is harmless, and it pulls the proxy only while the compose file still has the service. <!-- applies: grep .github/workflows/** --profile neon -->
- Replace `pnpm web test:db:up:neon` with `pnpm web test:db:up` in the app's workflows. <!-- applies: grep .github/workflows/** test:db:up:neon -->
- Remove `GATE_SUITE_DRIVER=neon` from the app's workflows, or point that job at a Neon branch with `TEST_DATABASE_BRANCH`: `pnpm test` refuses it on the local database. <!-- applies: grep .github/workflows/** GATE_SUITE_DRIVER -->
- Run `pnpm test driver` on a throwaway Neon branch before the next deploy if the app deploys on `neon`: the app edited the database client, and the gate no longer runs it under that driver. <!-- applies: edited packages/kit-core/src/db/client.ts -->
- A proxy container from before keeps running until `pnpm web test:db:down`. An app on an earlier kit that shares this machine's test Postgres wants the proxy beside it and stops with "half up" without one: start that app's test servers first, or upgrade it. <!-- applies: info -->

## Conflicts to expect

- `apps/web/docker-compose.test.yml` → the `neon-proxy-test` service removed → take the removal, and keep the app's own Postgres port.
- `.github/workflows/ci.yml` → the image pull without `--profile neon` → take the kit's.
- `packages/kit-tools/bin/test.mjs` and `packages/kit-tools/src/gate/internal/test-plan.mjs` → the proxy and the second driver run removed → take the kit's, and make the app's edit again.

## Verify

- `pnpm gate` passes, and `pnpm test` prints `the suite under postgres`.
