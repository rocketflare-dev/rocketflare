---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`replant carry --apply` ends with the steps `next` serves after it, in the order it serves them.

- Its last line said the import rewrite came next, but `next` serves `guidance` first, then `tests`, the import rewrite and the plugins. The hint is now built from the same step order.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-carry.test.ts` passes.
