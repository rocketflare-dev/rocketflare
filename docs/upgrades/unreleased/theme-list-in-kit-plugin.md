---
breaking: false
migrations: []
areas: [ui, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The theme list reaches `index.html` through `uiBuildReport`, the kit plugin every app's `vite.config.ts` already calls, so an app whose config was edited (and kept by the upgrader) no longer ships a page that flashes the default theme.

- `uiBuildReport` reads `src/ui/themes.ts` itself and writes the list onto `<html>` in dev and in the build (`loadAppThemes`, `themeListOf` and `THEMES_FILE` in `@rocketflare/kit-tools/design/theme-list`); it records the list in `dist/ui-build.json`.
- `vite.config.ts` drops `themeListPlugin` and its two imports: no line of the app's config carries the list.
- The bundle check (`check-ui-bundle`, run by `pnpm build`) reads the built `dist/ui/index.html` back: a page with no theme list, or another than the build read, fails in the kit and prints `⚠ [kit-check] theme-list` in an app.
- `theme-agreement` holds the no-flash script to the page as the kit's plugin writes it.

## How to apply

- Nothing to carry: an app on a 1.5-shaped `vite.config.ts` gets the list from `uiBuildReport`. An app that took the 1.6 `themeListPlugin` may delete it and its imports (`applyThemeList`, `./src/ui/themes`); kept, it writes the same list twice.
- A plugin of the app's that rewrites `<html>` in `transformIndexHtml`: keep the `data-theme*` attributes, or the build warns.

## Conflicts to expect

None.

## Verify

- `pnpm web build` prints no `⚠ [kit-check] theme-list` line, and `dist/ui/index.html`'s `<html>` carries `data-themes` with every name in `src/ui/themes.ts`.
- `pnpm gate` passes.
