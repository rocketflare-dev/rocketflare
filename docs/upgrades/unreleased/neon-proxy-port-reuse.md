---
breaking: false
migrations: []
areas: [tests, ci, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The local Neon proxy now reuses TIME_WAIT ports, so the whole suite under `neon` no longer fails at about a minute with hundreds of "Control plane request failed" errors.

- The cause: the proxy's `postgres` auth backend opens a fresh TCP connection to Postgres for every HTTP query (its control-plane lookup) and closes it, leaving the port in TIME_WAIT for 60 s. The whole suite under `neon` makes about 450 of those a second, so the container's 28,232 ephemeral ports ran out about 70 s into the `api` project. The proxy logged `Cannot assign requested address (os error 99)` and answered every query with HTTP 500 `Control plane request failed` (`XX000`). Postgres connections stayed under 50 the whole time; this was never `max_connections`, a leak or the product's driver path.
- `neon-proxy-test` (`apps/web/docker-compose.test.yml`) and `neon-proxy-dev` (`docker-compose.dev.yml`) set `sysctls: net.ipv4.tcp_tw_reuse: 1`. It is namespaced to the container, so the host is untouched. Measured: TIME_WAIT in the proxy went from 27,359 at the peak (the limit is 28,232) to about 12,000, with no proxy error.
- When a step under `neon` fails on a local target, `pnpm test` now prints the proxy's own ERROR lines from that step, most frequent first, and what the known ones mean (`explainProxyLog` in `packages/kit-tools/src/gate/internal/test-plan.mjs`). Before, the only sign was one identical trace per failing test.

## How to apply

- Add the `sysctls` block, with its comment, to the Neon proxy service in both compose files. The next `pnpm test` (or `docker compose -f apps/web/docker-compose.test.yml --profile neon up -d --wait`) recreates the proxy container with it. A proxy started by another checkout keeps its old settings until that checkout's compose recreates it.
- Take `packages/kit-tools/bin/test.mjs`, `packages/kit-tools/src/gate/internal/test-plan.mjs` and `packages/kit-tools/src/gate/internal/test-plan.d.mts`.

## Conflicts to expect

- A compose file whose proxy service the copy renamed, or moved to other ports → keep the copy's names and ports and add only the `sysctls` block.
- `packages/kit-tools/bin/test.mjs` → the step loop gains the diagnosis on a failed `neon` step → take the kit's lines.

## Verify

- `docker exec <the proxy container> cat /proc/sys/net/ipv4/tcp_tw_reuse` prints `1`.
- `GATE_SUITE_DRIVER=neon pnpm test web` passes.
