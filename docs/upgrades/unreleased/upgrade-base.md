---
breaking: false
migrations: []
areas: [upgrade]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

`pnpm kit:upgrade --to X.Y.Z --base <commit>` merges from the kit commit you name, for an app that holds an unreleased kit.

- Without `--base` an upgrade merges from the release `.rocketflare.json` records, as before

## How to apply

None.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
