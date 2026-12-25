---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm kit:verify` no longer reports a file of `kit-integrations` as removed in an app that never touched it.

- `packages/kit-integrations/tests/conformance/client.ts`, a test only the kit runs, left the package. The rename had
  been deleting it since 1.15.0, so every new app looked edited

## How to apply

Nothing to do.

## Conflicts to expect

None.

## Verify

- `pnpm kit:verify` names no file under `packages/kit-integrations/tests/conformance/`.
