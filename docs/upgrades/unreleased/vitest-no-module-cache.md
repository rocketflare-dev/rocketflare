---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`apps/web/vitest.config.ts` turns off Vitest 5's on-disk module cache, which after a `--changed` run made the shared-registry projects skip their setup files' hooks and leak renders between test files.

- `fsModuleCache: false` in the root `test` block; every project inherits it.

## How to apply

- Add `fsModuleCache: false` to the root `test` block of `apps/web/vitest.config.ts`, with the kit's comment.

## Conflicts to expect

None.

## Verify

- `pnpm test ui` passes after `pnpm test --changed` has run in the same checkout.
- `pnpm gate` passes.
