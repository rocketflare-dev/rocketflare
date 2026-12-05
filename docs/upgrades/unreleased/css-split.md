---
breaking: true
migrations: []
areas: [ui, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The UI stylesheet is split: `ui/index.css` is the app's entry, the theme token blocks move to a new `ui/theme.css`, and the kit's structure and primitives move to `ui/styles/kit.css`.

- `apps/web/src/ui/index.css` now holds only the imports, the two `@plugin` lines, the `@source` globs for the UI tree, plugins and domains, and room for the app's own rules at its end. It imports, in this order: `tailwindcss`, `../shared/theme-tokens.css`, `./theme.css`, `./styles/kit.css`. The order is forced: with the kit's stylesheet before the tokens, shared rules come out in another order, and an `@import` after any rule is refused.
- `apps/web/src/ui/theme.css` (new) holds the two `[data-theme="<slug>-light"]` / `[data-theme="<slug>-dark"]` blocks (surfaces, borders, text, rail, series, flare, focus, selection, bubble, overlay, shadows, tones) and the rebrand header comment that used to open `index.css`.
- `packages/kit-ui/src/styles/kit.css` (new) holds everything that followed the token blocks: the `:root` spacing, density and motion, `@layer base`, the density modes, `@layer components` primitives and the unlayered DaisyUI fixes. It also carries the prop-built safelist (`@source inline(...)`) and its own `@source` lines for `components/`, `hooks/`, `lib/` and `stores/`, and opens with a zero-specificity `:where(:root)` block of fallbacks for every token the kit reads.
- `packages/kit-ui/src/styles/internal/tokens.ts` (new) exports `KIT_TOKENS`, that list with its fallbacks, built from DaisyUI's colour variables. New `tests/ui/kit-tokens.test.ts` holds `KIT_TOKENS`, the `:where(:root)` block and both blocks of `theme.css` in step, and holds the fallbacks alone to the contrast floors.
- `shared/theme-tokens.css` keeps its path and contents (comments only): a public-site stylesheet that imports it is unchanged.
- The emitted stylesheet is the same rules in the same order, plus the fallback rules.
- The tooling reads the token blocks from `theme.css`: `tests/ui/contrast.test.ts` (and `styles/kit.css` for the unlayered DaisyUI overrides), `pnpm design:docs --contrast|--apply-brand|--adopt-default-look|--add-missing-tokens`, and the core guard (`ui/index.css` and `ui/theme.css` are open, `ui/styles/**` is steer). In `packages/kit-tools/src/design/brand.mjs`, `packages/kit-tools/src/design/design-docs-lib.mjs`, `packages/kit-tools/src/setup/internal/rename-lib.mjs` and `packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs` the `indexCss` field is now `themeCss`, and `fontLoading` takes `stylesCss`. `LOOK_FILES` lists `theme.css` second; `index.css` stays last for this release, so a copy with its own look gets `theme.css` as `manual` with its own blocks moved in (`ownLookForAddedFile`).
- `tests/config/ui-sources.test.ts` checks that every file of the kit's UI is under one of `kit.css`'s own `@source` globs, and the same for a UI package once one exists.

## How to apply

Every copy has edited `index.css`, so this is by hand. Keep the copy's `index.css` open beside the kit's three files.

- Create `apps/web/src/ui/theme.css` from the kit's. Then replace its two `[data-theme]` blocks with the two from the copy's `index.css`: the blocks between the `/* --- Semantic surface tokens */` line and the `/* --- Spacing / density / motion */` line, under the copy's own theme names. Keep the kit's header comment, or the copy's own if it rewrote the rebrand steps. If the upgrade planned `theme.css` as `manual`, its `merged/` copy is already this file.
- Take the kit's `packages/kit-ui/src/styles/kit.css` as it is. Do not move a colour into it.
- Replace `apps/web/src/ui/index.css` with the kit's. Then compare the copy's old file, from the `/* --- Spacing / density / motion */` line down, with the kit's `kit.css` below its `:where(:root)` block. Each rule the copy added or changed there goes at the end of the new `index.css`, after the line `/* --- The app's own rules */`. It is emitted after the kit's rules, so at equal specificity it wins. Keep any `@source` or `@source inline(...)` line the copy added, in `index.css`.
- A token the copy added to its theme blocks stays in `theme.css`; it needs no entry in `KIT_TOKENS`, which lists only what the kit reads.
- Take `packages/kit-ui/src/styles/internal/tokens.ts`, `apps/web/tests/ui/kit-tokens.test.ts`, `apps/web/tests/ui/contrast.test.ts`, `apps/web/tests/config/ui-sources.test.ts`, `packages/kit-tools/tests/config/kit-guard-lib.test.ts` and the changed `scripts/` files.
- A script of the copy's own that calls `applyBrand`, `applyHue`, `applyColour`, `adoptDefaultLook`, `addMissingTokens`, `keepOwnLookTokens` or `designTokens` passes and reads `themeCss` (the text of `theme.css`) where it passed `indexCss`, and `fontLoading` takes `stylesCss` (the text of `index.css` and `theme.css`).

## Conflicts to expect

- `apps/web/src/ui/index.css` → the kit's file is a third of the old one and the token blocks and primitives are gone from it → take the kit's file, then add back the copy's own rules and `@source` lines at its end, as above.
- `apps/web/src/ui/theme.css` → added by the kit with the kit's palette → never take the kit's blocks in a copy with its own look; take the copy's blocks from its old `index.css`.
- `packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs` and `scripts/upgrade.mjs` → `LOOK_FILES` order and the new `ownLookForAddedFile` → take the kit's.

## Verify

- `pnpm test ui apps/web/tests/ui/contrast.test.ts apps/web/tests/ui/kit-tokens.test.ts` passes: the copy's theme meets the floors and declares every token the kit reads.
- `pnpm test config apps/web/tests/config/ui-sources.test.ts` passes.
- `pnpm web build:ui`, then the app in both themes: the same look as before. A page that looks unstyled points at a rule left in the old `index.css` and not moved.
- `pnpm design:lint` and `pnpm design:docs --contrast` pass.
