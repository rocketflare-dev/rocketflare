---
breaking: false
migrations: []
areas: [config, plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

An app's own `apps/web/public/site-assets/` folder no longer hides a plugin's built files in `pnpm dev`.

- The dev server answers the app's file first, then the plugin's, as a build merges them. Fonts and pictures of a public
  site can live there
- An app without that folder is served as before

## How to apply

None.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
