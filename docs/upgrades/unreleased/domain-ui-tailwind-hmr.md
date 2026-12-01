---
breaking: false
migrations: []
areas: [ui, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Tailwind now generates the classes an app domain's `src/<domain>/ui/` pages use, and the dev server hot-reloads them, for every domain without a per-domain edit.

- `apps/web/src/ui/index.css` gains `@source "../*/ui/**/*.{ts,tsx}";`: before it, a class used only in a domain's `ui/` folder was never generated and the page rendered unstyled.
- `apps/web/vite.config.ts` moves its watch predicate into an exported `uiWatchIgnored` that also lets through `src/<any>/ui/**`, `src/app-ui.ts` and `src/units/**`: before it, editing a domain page never hot-reloaded.
- `apps/web/tests/config/ui-sources.test.ts` fails the gate when a domain or plugin `ui/` folder is not scanned or not watched, or when server code is.

## How to apply

- In `apps/web/src/ui/index.css`, directly after the line `@source "../plugins/**/ui/**/*.{ts,tsx}";`, add the line `@source "../*/ui/**/*.{ts,tsx}";`. Add no `@source` line naming an individual domain.
- In `apps/web/vite.config.ts`, take the kit's `uiWatchIgnored` function (it sits above `onProxyError`) and set `server.watch.ignored: uiWatchIgnored`, replacing the inline `ignored: (filePath: string) => { … }` arrow. If the copy's arrow allowlists paths beyond the kit's (`src/ui`, `src/shared`, `src/plugins`, `vite.config.ts`, `postcss.config.js`), keep those paths inside `uiWatchIgnored`.
- Take the kit's `apps/web/tests/config/ui-sources.test.ts` unchanged; it discovers the copy's domains from `apps/web/src/*/ui/` on disk.

## Conflicts to expect

- `apps/web/vite.config.ts` → the inline `server.watch.ignored` arrow became `uiWatchIgnored` → keep any extra allowlisted path of the copy's inside the new function.

## Verify

- `pnpm test config apps/web/tests/config/ui-sources.test.ts` passes.
- `pnpm web build:ui` succeeds, and a utility class used only in a file under `apps/web/src/<domain>/ui/` appears in `apps/web/dist/ui/assets/index-*.css`.
- `pnpm gate` passes.
