---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin convert` counts every engine or engine-test `.tsx` file as using `react`, so a package
whose components import nothing of React by name (the JSX runtime is implicit) is born with `react`
as a peer and `react` and `@types/react` as dev dependencies, and typechecks alone. Before, its
`tsc --noEmit` failed on `react/jsx-runtime` until they were added by hand.

## How to apply

- Nothing to do in an app.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-convert.test.ts` passes.
