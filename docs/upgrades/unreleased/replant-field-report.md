---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant tooling closes the gaps a real 0.51.4 replant reported (issue #375).

- `replant inventory` reads the app's `main` (`--main <branch>`, as `check` and `plant` take it), whatever branch the app checkout has out; its report notes when it read the branch through git.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-inventory.test.ts` passes.
