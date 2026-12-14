---
breaking: false
migrations: []
areas: [ui, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./kit-ui#KitUiInput
    change: compatible
  - row: kit-ui/./kit-ui#KitUi
    change: compatible
  - row: kit-ui/./components/shell/ThemeToggle#default
    change: compatible
---

## What changed

The app's themes are now its own list, `apps/web/src/ui/themes.ts`, handed to `createKitUi({ themes })`: an app may rename the kit's two themes, add a third (high contrast) or ship one without failing a test.

- `KitTheme` (`name`, `label`, `dark?`, `default?`), `KIT_THEMES` (the kit's two, the default when none is handed), `useThemes()` and `ThemeListError` in `@rocketflare/kit-ui/kit-ui`; `createKitUi` refuses an empty list, a name twice or unusable, and two defaults.
- `ThemeToggle` steps through `useThemes()` (with the kit's two, the same light/dark toggle and labels; with one, it renders nothing). `initialTheme(themes, saved, prefersDark)` and `nextTheme` are exported beside it; `THEMES`, `Theme` and `getInitialTheme` are deprecated.
- The no-flash script `public/assets/theme-init.js` names no theme: the build writes the list onto `index.html`'s `<html>` (`data-theme`, `data-themes`, `data-theme-dark`) with `applyThemeList` (`@rocketflare/kit-tools/design/theme-list`), run by `uiBuildReport`, the kit plugin every app's `vite.config.ts` already calls (it reads `ui/themes.ts` itself, in dev and at build). `index.html` no longer carries `data-theme`.
- `packages/kit-testkit/checks/config/theme-agreement.test.ts` now fails only a listed theme with no DaisyUI theme in `theme-tokens.css` or no `[data-theme]` block in `theme.css`, and a first paint that differs from the switch's. The two-theme count, the `-light`/`-dark` shape and the scan for names outside the list are kit-only.
- The `contrast` and `kit-tokens` kit checks (`packages/kit-testkit/checks/config/`) check every listed theme by name (`themeTokensByName` in `@rocketflare/kit-testkit/fixtures/theme`), not a `*-light` and a `*-dark` found by suffix.

## How to apply

- Take the new scaffold files as `kit:upgrade` writes them: `apps/web/src/ui/themes.ts`, `ui/kit.ts` (`themes` handed to `createKitUi`), `ui/index.html`, `public/assets/theme-init.js`, and the three tests above. Where the app edited one of them, carry the kit's diff by hand. `vite.config.ts` needs no change: `uiBuildReport`, already in it, writes the list.
- An app that renamed its themes, or added one, by editing `THEMES` in `packages/kit-ui/src/components/shell/ThemeToggle.tsx`: write its list in `ui/themes.ts` (each theme's `name`, a `label` read after "Switch to", `dark: true` on the dark ones, `default: true` on the one a page starts on), then take the kit's `ThemeToggle.tsx` (`pnpm kit:upgrade --held <path> --resolved --reason "themes moved to ui/themes.ts"` if it was held).
- An app that edited `theme-init.js` or `index.html` to name its own themes: take the kit's files; the list now comes from `ui/themes.ts`.
- Code that imports `THEMES`, `Theme` or `getInitialTheme`: read `useThemes()` (or `KIT_THEMES`), `KitTheme` and `initialTheme` instead.

## Conflicts to expect

`packages/kit-ui/src/components/shell/ThemeToggle.tsx` in an app that edited `THEMES`: keep the kit's file and move the names to `ui/themes.ts`.

## Verify

- `pnpm test config packages/kit-testkit/checks/config/theme-agreement.test.ts` passes.
- `pnpm web build`, then `dist/ui/index.html`'s `<html>` carries `data-themes` with every listed name.
- `pnpm gate` passes.
