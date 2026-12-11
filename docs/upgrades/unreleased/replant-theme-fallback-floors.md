---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A replant's theme carry now leaves the brand meeting 1.x's contrast floors on the fallbacks alone, or opens an item saying which floor it could not settle.

- The carry wrote the app's colours into `theme-tokens.css` and its surfaces into `ui/theme.css`. `kit-tokens.test.ts` checks the colours on kit-ui's fallbacks alone, so an app's primary could meet the kit's fallback surface below a floor (4.45:1 against 4.5:1) though the theme people see passed. The carry now declares the app's own surface in `theme-tokens.css` (a `[data-theme]` block, theme.css's value) when that settles every floor, and otherwise opens a `carry:theme:floors` item.

## How to apply

- Nothing to do. The change is in the replant's scripts, which run from the kit checkout.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-carry-seams.test.ts` passes.
