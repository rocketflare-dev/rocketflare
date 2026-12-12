---
breaking: false
migrations: []
areas: [config, ui, testing]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An app's tests no longer fail when the app changes a kit default it is meant to adjust: they check that the app's pieces agree, and the kit's exact defaults are pinned in kit-only tests.

- An app may now, without a failing test:
  - name a theme in any file of its own `src/` (an override in `ui/index.css`), and split a theme over more than one `[data-theme]` block (`tests/config/theme-names.test.ts`). A name outside `THEMES` still fails;
  - add an `@import` to `ui/index.css`, such as a font. Only the order of Tailwind, the tokens, `theme.css` and the kit's stylesheet is checked (`tests/ui/kit-tokens.test.ts`);
  - pick a `--color-secondary` that differs from `--text-secondary` (`tests/ui/contrast.test.ts`). `pnpm design:docs --contrast` now prints the difference as a warning, not a failure;
  - declare every kit token in `theme.css`. The fallback contrast and chart-series checks then skip with a reason, and run only while a fallback can render;
  - leave `BRAND.tagline` unset, or draw its mark (`brand.Mark`) or sign-in art as an `<img>` (`tests/ui/brand-pins.test.tsx`);
  - choose its own `EMAIL_FROM` default in `src/config.ts`. The test checks that it is a mailbox (`tests/config/runtime-names.test.ts`);
  - relabel or drop the Knowledge nav item (`tests/ui/knowledge-review.test.tsx` reads the label from `ui/nav.ts` and skips without the item), and reorder its nav around the example domain's item (`tests/example-hr/ui/leave-nav.test.tsx`);
  - add roles: the quick-login buttons are checked against the app's seeded accounts and role labels (`tests/ui/dev-accounts.test.ts`, `brand-pins.test.tsx`, `login.test.tsx`);
  - reword Home's suggested prompts or change `TITLE_MAX`, now exported from `ui/pages/chat/HomeComposer.tsx` (`tests/ui/home-chat.test.tsx`);
  - change the example agents' prompt text, output cap and extra tools (`tests/api/agent-run-workflow.test.ts`, `agent-research.test.ts`).
- Moved to kit-only: the five files that name a theme, exactly two DaisyUI themes and two `[data-theme]` blocks in order, the exact `ui/index.css` import list, the fallbacks' contrast and series under the kit's brand, and `--color-secondary` equal to `--text-secondary` (`tests/kit-only/kit-look-pins.test.ts`). The kit's `EMAIL_FROM` default moved to `tests/kit-only/app-config-defaults.test.ts`.
- `check-ui-bundle.mjs`: in an app, a budget view that names a module the build does not contain is now a warning, like a crossed ceiling. The kit repository still fails on it.

## How to apply

- Take the updated test files at your next upgrade. They are scaffold tests, so if you edited one, `kit:upgrade` gives you the kit's diff to merge.
- If you loosened or deleted one of these tests to get past a kit default, take the kit's version instead.
- Nothing else to do: the `check-ui-bundle.mjs` and `design-docs.mjs` changes are in `packages/kit-tools`.

## Conflicts to expect

A test file listed above that the app edited: keep the app's own cases and take the kit's assertions.

## Verify

- `pnpm test ui config tests/ui/kit-tokens.test.ts tests/ui/contrast.test.ts tests/ui/brand-pins.test.tsx tests/config/theme-names.test.ts` passes.
- `pnpm gate` passes.
