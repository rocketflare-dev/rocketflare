---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check` fails a plugin package whose `package.json` depends on another plugin package
(`@<scope>/plugin-<other>`, in `dependencies` or `peerDependencies`) while its `plugin.json`
`requires.plugins` does not list `<other>` (`<id>:package-requires`). Installed alone such a
plugin would not resolve, and `plugin add` orders installs by `requires.plugins`. `docs/CONCEPTS.md`
§16 "Plugin packages" says how one plugin package extends another.

## How to apply

- Nothing to do in an app. A plugin of the app's own that depends on another plugin package lists
  it in `requires.plugins`.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-package-attacks.test.ts` passes.
- `pnpm plugin check` exits 0.
