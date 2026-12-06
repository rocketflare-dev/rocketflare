---
breaking: false
migrations: []
areas: [ui, plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Tailwind now scans every plugin package's UI half (`packages/plugin-<id>/src/ui/`), so a class used only in a plugin package is generated instead of silently missing from the built CSS.

- `apps/web/src/ui/index.css` gains `@source "../../../../packages/plugin-*/src/ui/**/*.{ts,tsx}";`. Before, its globs reached the plugin scaffold under `src/plugins/<id>/ui/` and the app's domains, never a plugin package, which ships no stylesheet of its own.
- `tests/config/ui-sources.test.ts` counts each installed plugin package's `src/ui/` among the folders that must be scanned, and holds that a plugin package's server code, tests, `scaffold/` copy and `node_modules` are not.

## How to apply

- In `apps/web/src/ui/index.css`, directly after the line `@source "../*/ui/**/*.{ts,tsx}";`, add the line `@source "../../../../packages/plugin-*/src/ui/**/*.{ts,tsx}";`. Add no line naming an individual plugin.
- Take `apps/web/tests/config/ui-sources.test.ts` from the release, or add its `packages` folders to `uiFolders()` by hand.

## Conflicts to expect

- `apps/web/src/ui/index.css` → an app that edited its `@source` lines → keep its lines and add the one above.

## Verify

- `pnpm test config apps/web/tests/config/ui-sources.test.ts` passes.
- `pnpm web build`, with a plugin package whose UI uses a class nothing else uses (`grid-cols-[14rem_1fr]`), emits that class in `dist/ui/assets/index-*.css`.
