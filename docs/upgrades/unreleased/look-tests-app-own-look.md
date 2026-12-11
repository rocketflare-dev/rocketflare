---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Two kit-tools look tests no longer fail in an app with a look of its own: one reads the kit's look from its fixture, and the font check reads `ui/index.css` in the test as the script does.

- `design-docs.test.ts`'s `--font-heading` case read the checkout's `theme-tokens.css` and asserted the kit's `--font-heading: var(--font-sans);`. It now reads `packages/kit-tools/tests/config/fixtures/kit-look/`, as `brand-look` and `keep-look` do.
- `keep-look.test.ts` checked the checkout's faces without `apps/web/src/ui/index.css`, so a face the app self-hosts there with `@font-face` read as not loaded. `fontLoadingInputs(read)` (kit-tools `src/design/brand.mjs`) now names the files the font check reads, `ui/index.css` included; `design-docs.mjs` and the test both use it. The script already read `ui/index.css`, so its warnings do not change.
- New tests: an `@font-face` in `ui/index.css` satisfies `fontLoading`, and `--add-missing-tokens` stops warning about a face once `ui/index.css` declares it.
- CONCEPTS §7 lists the files the font check reads.

## How to apply

- Nothing to do: the change is in `packages/kit-tools`, which the upgrade replaces.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/design-docs.test.ts packages/kit-tools/tests/config/keep-look.test.ts` passes, in an app with its own look too.
