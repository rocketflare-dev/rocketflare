---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The unit-boundary check's fix for an undeclared kit import in a test file names the imported symbols and the test kit's index (`grep -w <Name> docs/kit-testkit/llms.txt`), instead of pointing at the SDK.

- `testKitHint` in `packages/kit-tools/src/plugins/internal/units.mjs`.

## How to apply

- Nothing to do.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-testkit/checks/config/units.test.ts` passes.
