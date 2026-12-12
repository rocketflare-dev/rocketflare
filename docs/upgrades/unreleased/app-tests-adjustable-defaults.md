---
breaking: false
migrations: []
areas: [config, ui, testing, api]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./config#CoreConfigDefaults
    change: compatible
  - row: kit-core/./config#coreConfig
    change: compatible
  - row: kit-testkit/./fixtures/plugins#publicMountOptionIssues
    change: compatible
  - row: kit-testkit/./fixtures/plugins#publicSiteIssues
    change: compatible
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
  - add roles: the quick-login buttons are checked against the app's seeded accounts and role labels (`tests/ui/dev-accounts.test.ts`, `brand-pins.test.tsx`, `login.test.tsx`), and kit-sdk's `roles-that-can.test.ts` holds the built-in roles exactly and an added role by its `like` and `unitGrantsAs` (the kit's exact answer is kit-only, `tests/kit-only/roles-that-can-kit.test.ts`);
  - reword Home's suggested prompts or change `TITLE_MAX`, now exported from `ui/pages/chat/HomeComposer.tsx` (`tests/ui/home-chat.test.tsx`);
  - change the example agents' prompt text, output cap and extra tools (`tests/api/agent-run-workflow.test.ts`, `agent-research.test.ts`).
- Moved to kit-only: the five files that name a theme, exactly two DaisyUI themes and two `[data-theme]` blocks in order, the exact `ui/index.css` import list, the fallbacks' contrast and series under the kit's brand, and `--color-secondary` equal to `--text-secondary` (`tests/kit-only/kit-look-pins.test.ts`). The kit's `EMAIL_FROM` default moved to `tests/kit-only/app-config-defaults.test.ts`.
- Contrast warns in an app: `tests/ui/contrast.test.ts` and the fallback checks in `kit-tokens.test.ts` print a pair below its WCAG floor as a `⚠ contrast` line (the pair, its ratio and its floor) and pass. A token that is missing or no colour still fails. The kit's own tokens are held to every floor in `tests/kit-only/kit-look-pins.test.ts`. `pnpm design:docs --contrast` warns too in an app: it prints each pair below its floor and exits 0 (still 1 in the kit repository, and anywhere a token is missing or not a colour). The brand step fixes the warnings it can and tells the user which remain.
- Chunk discipline warns in an app: `check-ui-bundle.mjs` under `budget: 'warn'` prints a heavy library in the entry chunk, the run workspace not its own chunk, a start-up module only a lazy import reaches, a plugin's module in the entry chunk, and a budget view naming a module the build lacks as `⚠` lines. `tests/config/ui-bundle.test.ts` (a markdown renderer in `components/shared`) warns too. Protobuf in any chunk, not exactly one entry, a second copy of a shared library and a missing or stale build report still fail everywhere. The kit repository fails on all of them (`tests/kit-only/ui-bundle-discipline.test.ts` for the source half).
- The host ceiling on a public body is app config: `PUBLIC_BODY_MAX_BYTES` (kit-core's config slice, default 10 MiB, `MAX_PUBLIC_MOUNT_BODY_BYTES`). The app sets its default in `src/config.ts` (`coreConfig({ PUBLIC_BODY_MAX_BYTES })`), and a deployment may override it as a var. `apiBodyLimit` and public site forms clamp to the request's value. `publicMountOptionIssues` and `publicSiteIssues` take the ceiling as a last argument, and `tests/config/plugins.test.ts` hands them the app's.

## How to apply

- Take the updated test files at your next upgrade. They are scaffold tests, so if you edited one, `kit:upgrade` gives you the kit's diff to merge.
- If you loosened or deleted one of these tests to get past a kit default, take the kit's version instead.
- To keep the 10 MiB public body ceiling explicit, add `PUBLIC_BODY_MAX_BYTES: 10 * 1024 * 1024` to the `coreConfig({ … })` call in `apps/web/src/config.ts`. Leaving it out gives the same 10 MiB. Raise it there if a plugin's public mount or form needs more.
- Nothing else to do: the `check-ui-bundle.mjs`, `design-docs.mjs` and body-limit changes are in the kit packages.

## Conflicts to expect

A test file listed above that the app edited: keep the app's own cases and take the kit's assertions.

## Verify

- `pnpm test ui config tests/ui/kit-tokens.test.ts tests/ui/contrast.test.ts tests/ui/brand-pins.test.tsx tests/config/theme-names.test.ts tests/config/plugins.test.ts` passes.
- `pnpm gate` passes.
