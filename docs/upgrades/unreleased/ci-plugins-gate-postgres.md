---
breaking: false
migrations: []
areas: [ci, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit's own CI no longer runs the whole suite under `neon` with the CI plugins installed; that job runs the same gate a copy runs.

- Nothing changes in a copy: its gate already ran the suite under `postgres` and the `driver` conformance pass under both drivers.
- `GATE_SUITE_DRIVER=neon pnpm gate test` still runs the whole suite under `neon` locally, on demand, and a remote Neon gate branch still runs it there.
- Why: through the local proxy the whole-suite pass tested the proxy's limits more than the driver seam. The proxy opens a connection to Postgres for every query and ran its container out of ports once the suite grew.

## How to apply

- Nothing to do in an app. `.github/workflows/kit.yml` is the kit's own file and a copy does not carry it.
- Take the doc changes in `docs/CONCEPTS.md`, `docs/DEPLOY.md` and `docs/NEON-DRIVER.md`.

## Conflicts to expect

None in code. The three docs change only the sentences that described the kit's CI job.

## Verify

- `pnpm gate` passes: the suite under `postgres`, then the `driver` project under `neon`.
