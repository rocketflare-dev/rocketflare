---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin convert` moves the manifest's `dev` paths with their files into the package, and keeps a library the tree manifest declares that no file imports.

- A `dev.aliases` target and a `<pluginDir>/…` `dev.processes` argument are rewritten to the file's place in the package (`ui/lib/x.tsx` → `src/ui/lib/x.tsx`); one naming a scaffold file, or no file convert placed, keeps its text and is a `dev-path` item for the author.
- A library the tree manifest's `dependencies` declares and no file imports (a peer of a library the plugin does import, such as drizzle-cube's charts) becomes the package's dependency and stays in the manifest's `dependencies` for the hosts that declared it; the plan names them.

## How to apply

- Nothing to do. A plugin converted before this release checks its `plugin.json` `dev` paths are relative to the package directory and that its package declares every peer its libraries need.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-convert.test.ts` passes.
