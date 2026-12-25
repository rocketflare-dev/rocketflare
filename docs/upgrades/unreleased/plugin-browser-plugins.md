---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-tools/./plugins/plugin-dev#PluginDevBlock
    change: compatible
---

## What changed

A plugin can change its own files on their way to the browser, with a Vite plugin its manifest names in `dev.browserPlugins`.

- `apps/web/vite.config.ts` runs what the installed plugins name, in `pnpm dev` and `pnpm build`. An app with no such plugin builds as before
- The kit keeps it to the browser's files. A hook that would reach the Worker's build stops the build and is named
- `pnpm plugin check` fails on a name that the package's `./build` does not export
- An upgrade lists a plugin's `src/build.ts` under "Files that run code"

## How to apply

- Add `browserPlugins` to the import from `@rocketflare/kit-tools/plugins/plugin-dev` in `apps/web/vite.config.ts`, and `browserPlugins(plugins, { webDir }),` after `react(),` in its `plugins`. Without them the app still builds, and what an installed plugin names there does not run: the sites plugin needs it to keep server code out of the browser's files. <!-- applies: absent apps/web/vite.config.ts browserPlugins\( -->

## Conflicts to expect

- `apps/web/vite.config.ts` → one import and one line in `plugins` → take the kit's and re-make the app's edit.

## Verify

- `pnpm gate` passes.
- `pnpm build` passes.
