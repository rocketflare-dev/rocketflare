---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

A button grows to fit its label: each size keeps its height as a minimum, so a label that wraps in a narrow column stays inside the border.

- `packages/kit-ui/src/styles/kit.css`: `:where(.btn):not(:where([class*="btn-square"], [class*="btn-circle"]))` sets `height: auto; min-height: var(--size)`, unnested in `@layer utilities` at zero specificity, so it beats DaisyUI's fixed height and any height utility on a button (`pointer-coarse:min-h-11`, `min-h-0`) still beats it. Square and circle buttons keep their fixed size.
- `packages/kit-ui/tests/config/kit-css-buttons.test.ts` holds the rule's place and shape.
- The `kit-tokens` kit check counts `--size` among DaisyUI's own variables.

## How to apply

- If you worked around the overflow with `h-auto` (or a `min-h-*`) on a button, you may drop it; leaving it is harmless.

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-ui config packages/kit-ui/tests/config/kit-css-buttons.test.ts` passes.
- `pnpm test config kit-tokens` passes.
