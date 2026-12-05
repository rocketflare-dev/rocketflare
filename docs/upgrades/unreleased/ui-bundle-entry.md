---
breaking: false
migrations: []
areas: [config, ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The chunk-discipline check after `build:ui` now finds the eager entry chunk from the module script `index.html` loads, instead of taking the one chunk named `index-*`.

- Rollup names a shared chunk after its own entry module, so a dependency whose entry file is `index.js` and that two lazy pages import (react-markdown, say) becomes a second `index-<hash>.js`. The old check then failed the build with "expected one eager entry chunk, found 2", and could not say whether the real entry carried a forbidden dependency.
- `packages/kit-tools/bin/check-ui-bundle.mjs` exports `checkUiBundle(dist)` (types in `check-ui-bundle.d.mts`) and is unit-tested over fixture builds in `packages/kit-tools/tests/config/ui-bundle-check.test.ts`. The command line and its output are unchanged.

## How to apply

- Take `packages/kit-tools/bin/check-ui-bundle.mjs`, the new `packages/kit-tools/bin/check-ui-bundle.d.mts` and the new `packages/kit-tools/tests/config/ui-bundle-check.test.ts`.
- A copy that changed the entry detection itself (reading `index.html`, or excluding a known chunk) can drop that change; keep any needles it added to `EAGER_FORBIDDEN` or `FORBIDDEN_ANYWHERE`.

## Conflicts to expect

`packages/kit-tools/bin/check-ui-bundle.mjs` → the check moves into `checkUiBundle(dist)` → put the copy's extra needles into the kit's lists.

## Verify

- `pnpm web build:ui` ends with `✔ ui bundle: … chunk discipline holds`.
- `pnpm test config packages/kit-tools/tests/config/ui-bundle-check.test.ts` passes.
