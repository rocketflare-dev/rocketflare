---
breaking: false
migrations: []
areas: [cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A replant keeps the app's root `package.json` version and its `CHANGELOG.md`, which the 1.0 tree's rename had restarted at `0.1.0` and empty, and its report says so.

- `replant carry` has a seam of its own, `release`, after `config`: it sets the app's root `version` on 1.0's file and carries `CHANGELOG.md` whole; an app with no `CHANGELOG.md` keeps 1.0's empty one.
- The inventory classes `CHANGELOG.md` as `carry` (seam `release`), no longer as kit machinery, so the finish report no longer lists it under "Dropped, not carried".
- The finish report has a section, "The app's release number and changelog", naming the root version and whether the changelog was carried.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-carry-seams.test.ts apps/web/tests/kit-only/replant-carry.test.ts` passes in the kit repository.
- `pnpm gate` passes.
