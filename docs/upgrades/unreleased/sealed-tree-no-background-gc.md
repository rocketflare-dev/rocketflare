---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

kit-tools' `sealedTree` test fixture turns off git's background `gc --auto`, which could move objects while a test copied the fixture repository and fail it with ENOENT.

- The same setting `upgrade-kit.ts` already carries (`gc.auto=0`, `maintenance.auto=false`), in the fixture's git environment.

## How to apply

- Take the kit's packages: the change is one test fixture in kit-tools (`tests/config/fixtures/sealed-tree.ts`). Nothing in the app changes.

## Conflicts to expect

- None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-packages.test.ts` passes (with `TEST_KIT_PACKAGES=kit-tools` in an app).
