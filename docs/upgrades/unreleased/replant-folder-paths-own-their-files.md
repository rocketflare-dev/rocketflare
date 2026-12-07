---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`replant done --batch` treats an item path with files under it as a folder, written with a trailing `/` or not.

- The database item's path, `apps/web/migrations`, has no trailing slash, so the batch did not count the migration files under it as that item's own and refused until each was named in `"files"`. A path now covers the files under it either way, in the batch's file ownership, in `"files"`, and in finding which open item holds a file.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
