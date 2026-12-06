---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant's brand carry now places the top-level declarations a carried drawing reads after the import block, each with its own comment.

- 1.0's `ui/brand/BrandMark.tsx` imports nothing and opens with the mark's doc comment. The carry put the app's `const FEATHER = …` at the top of the file, above the `react` import it added, and dropped the constant's doc comment.
- `scripts/replant/carry-brand.mjs` now writes the imports it adds first, then each declaration with the comment that heads it in the 0.x file (a doc comment, a block comment or a run of line comments), then the mark.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-carry-seams.test.ts` passes.
