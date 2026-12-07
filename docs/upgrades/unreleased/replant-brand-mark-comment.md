---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant's brand carry no longer leaves 1.0's doc comment, which describes the kit's rocket, on the app's drawing in `ui/brand/BrandMark.tsx`.

- When the app wrote its own doc comment on its 0.x `BundledMark`, that comment replaces 1.0's and is no item.
- When the app kept the kit's comment, or wrote none, a neutral one replaces 1.0's (`NEUTRAL_MARK_COMMENT` in `scripts/replant/carry-brand.mjs`). It says only what holds for any mark.
- The declarations the mark reads now go above its comment, so the comment stays on the function.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-carry-seams.test.ts` passes.
