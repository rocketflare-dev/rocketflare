---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm kit:upgrade` no longer adds surfaces to the app's `.rocketflare.json` that the app does not have: a surface the base release recorded and the app removed (an example it deleted, the kit's own plugin package it took out) stays out, and an example new in the target is not recorded, since an upgrade adds none of an arriving example's files (examples reach a fresh copy only). A non-example surface new in the target (an optional feature) is still recorded, with its files.

## How to apply

- Take the kit's `packages/kit-tools` (it arrives with the kit upgrade).
- An app whose `.rocketflare.json` already gained a surface it has no files for: delete that entry by hand.

## Conflicts to expect

- None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/upgrade-kit-plugin.test.ts` passes.
