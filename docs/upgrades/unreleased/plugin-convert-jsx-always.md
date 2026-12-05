---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The `tsconfig.json` `pnpm plugin convert` writes for a package always sets `"jsx": "react-jsx"`.
It used to set it only when the package (its scaffold included) held a `.tsx` file, but
`ServerPlugin` (`@rocketflare/kit-sdk/plugin-types`) reaches kit-ui's `.tsx` modules, which a
package compiles from source: a server-only plugin with no UI (`m365`) failed its typecheck with
`TS6142 … '--jsx' is not set` in kit-ui.

## How to apply

- Nothing to do in an app. A plugin package with no `"jsx"` in its `tsconfig.json` adds
  `"jsx": "react-jsx"` to `compilerOptions`.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-convert.test.ts` passes.
