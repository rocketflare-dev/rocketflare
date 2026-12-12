---
breaking: false
migrations: []
areas: [provisioning, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm provision cloudflare` now appends a plugin's crons and `run_worker_first` prefixes after the array's real closing bracket, so a comment holding a `]` inside the array no longer produces a toml that does not parse (#419).

- `appendToArray` in `packages/kit-tools/src/provision/patch-toml.ts` found the array with a regex that stopped at the first `]`, a comment's included. It now reads the array's extent with `tomlArrayExtent`, which skips strings and comments.

## How to apply

- Nothing to do: the change is in `packages/kit-tools`. The 1.3.0 advice to keep `]` out of comments inside `run_worker_first` no longer applies.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/patch-toml.test.ts` passes.
