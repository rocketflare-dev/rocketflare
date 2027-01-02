---
breaking: false
migrations: []
areas: [ci]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The workflows use GitHub's package cache on GitHub's machines only: on a runner of your own, pnpm installs from the store that machine has.

- On a runner that starts empty each time and keeps no store, pnpm downloads the packages at every job

## How to apply

None.

## Conflicts to expect

- `.github/workflows/ci.yml`, `.github/workflows/evals.yml` → the `cache:` line of `actions/setup-node` → take the kit's, or keep `cache: pnpm` where your own runner has no store and a fast cache

## Verify

- `pnpm gate` passes.
