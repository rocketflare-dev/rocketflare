---
breaking: true
migrations: []
areas: [ui, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The theme names `rocketflare-light` and `rocketflare-dark` are fixed in every app: the rename and the look tooling no longer rewrite them, and `THEMES` in `ThemeToggle.tsx` is the one list.

- `packages/kit-tools/src/setup/internal/rename-lib.mjs` has `KIT.fixed`, the two names, kept verbatim like `KIT.preserved` (only as whole names: `rocketflare-lightbox` still moves). Everything that translates kit text into an app's names uses it: the rename, `pnpm kit:upgrade`, `pnpm plugin add|upgrade` and `pnpm design:docs --adopt-default-look`. A copy renamed before this release has `<slug>-light` / `<slug>-dark`; from now on the kit's files and plugins arrive with the fixed names.
- `ThemeToggle.tsx` reads both names from `THEMES` instead of repeating them.
- New `tests/config/theme-names.test.ts` holds the files that cannot import the list to it: the two `name:` lines of `shared/theme-tokens.css` (light the default, dark `prefersdark`), the two `[data-theme]` blocks of `ui/theme.css`, `data-theme` on `<html>` in `ui/index.html`, and the names `ui/public/assets/theme-init.js` accepts. It fails when another file under `src/` (plugins excepted) names a theme, or any file selects or defines a theme `THEMES` does not list.
- New `packages/kit-ui/tests/ui/theme-fallback.test.tsx`: a saved `localStorage['theme']` the app no longer ships falls back to the OS preference in `theme-init.js` and in `ThemeToggle`, with no repaint between the two, and the toggle saves the fixed name when it mounts.
- The emitted stylesheet is byte-identical.

## How to apply

A copy that kept the kit's names (`rocketflare-light` in its `theme.css`) takes the files as they come. A renamed copy renames its theme names back, by hand, in one commit:

- `apps/web/src/shared/theme-tokens.css`: the two `name: "<slug>-light";` / `name: "<slug>-dark";` lines become `rocketflare-light` / `rocketflare-dark`.
- `apps/web/src/ui/theme.css` (or `apps/web/src/ui/index.css`, before the stylesheet split): the two `[data-theme="<slug>-light"]` / `[data-theme="<slug>-dark"]` selectors.
- `apps/web/src/ui/index.html`: `data-theme="<slug>-light"` on `<html>`.
- `apps/web/src/ui/public/assets/theme-init.js` and `packages/kit-ui/src/components/shell/internal/ThemeToggle.tsx`: take the kit's files.
- `packages/kit-ui/tests/ui/theme-toggle.test.tsx`: the expected names.
- Every installed plugin's own files: `pnpm plugin add` translated them into the copy's names, so a plugin that names a theme carries `<slug>-light` / `<slug>-dark` (the analytics plugin: `ui/drizzle-cube-theme.css`, `ui/components/CubeClientProvider.tsx` and a ui test). Rename them the same way, or run `pnpm plugin upgrade <id>` after taking this release's `packages/kit-tools/src/setup/internal/rename-lib.mjs`.
- `docs/design/brand.css` needs nothing: its blocks match by the `-light` / `-dark` ending.

`grep -rn "<slug>-light\|<slug>-dark" apps/web/src apps/web/tests docs/design` finds them all.

## Conflicts to expect

Every hunk of a kit file that names a theme (`theme.css`, `theme-tokens.css`, `index.html`, `ThemeToggle.tsx`, `theme-init.js`) conflicts with the copy's `<slug>-` names until they are renamed: take the fixed name. People who saved a theme see their OS preference once after the deploy, then the toggle saves the fixed name; anyone who had picked the opposite of their OS picks it again.

## Verify

`pnpm test config apps/web/tests/config/theme-names.test.ts` and `pnpm test ui packages/kit-ui/tests/ui/theme-fallback.test.tsx` pass, `grep -rn "<slug>-light\|<slug>-dark" apps/web/src` prints nothing, and in a browser both themes render: toggle twice and read `document.documentElement.dataset.theme` and `localStorage.theme`.
