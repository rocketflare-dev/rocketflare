---
breaking: false
migrations: []
areas: [plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin package may export a subpath of its own, such as `./engine`, that its own files import: `plugin check` no longer warns about it while the plugin's package or scaffold imports it.

- `packages/kit-tools/src/plugins/package/plugin-package.mjs`: an export outside the subpaths the kit wires is allowed when a file of the plugin (its package, or its scaffold in the app) imports it by the package's name, and is held to the same rules as the others (a file under `src/` that exists, never `internal/`); one nothing of the plugin imports still warns, now saying so.
- Such a subpath is no published entry: another unit importing it is still a deep import.
- `docs/CONCEPTS.md` §16, `apps/web/src/plugins/KIT.md` and the `rf-plugin` reference say so.

## How to apply

- Take the release: `pnpm kit:upgrade` merges `plugin-package.mjs` and replaces the guidance where the app left it alone.

## Conflicts to expect

None.

## Verify

- `pnpm plugin check` shows no `package-export` warning for a plugin whose scaffold imports its own subpath.
- `pnpm gate` passes.
