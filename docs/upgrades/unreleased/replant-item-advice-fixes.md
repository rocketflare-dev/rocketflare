---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Three replant items that gave wrong or incomplete advice in a rehearsal on a copy with app-owned plugins now give the right one.

- Provenance (`scripts/replant/carry-provenance.mjs`): an example the app removed, whose anchor the plant's examples step already took out of the 1.0 tree, raises no "the 1.0 tree still has it: remove it" item. It is a note.
- `app-added-to-kit-module` (`scripts/replant/rewrite.mjs` `suggestHome`, `rewrite-lib.mjs`): when the importer is an app plugin that `plugin convert` makes a package, or is already one, the name goes into that package and not into an app file, which a package cannot import. Code goes to its `./public` entry (`src/public.ts`) and a test helper to its `tests/`. The item says to put a name several of the app's plugins import in the package the others already depend on.
- The seam rung for the sign-in card (`scripts/replant/next-lib.mjs` `SEAM_HINTS`) now names `brand.AuthFrame`, built with the public `KitAuthFrame`, `ThemeToggle` and `useAppInfo`, and `authHeaderTagline`, besides `BRAND`, `BrandMark` and `LoginArt`.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-carry-seams.test.ts apps/web/tests/kit-only/replant-rewrite.test.ts apps/web/tests/kit-only/replant-loop.test.ts` passes.
