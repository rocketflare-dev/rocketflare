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

A heading inherits its surface's text colour, so one inside a filled alert, badge or panel reads like the text beside it instead of staying dark.

- `packages/kit-ui/src/styles/kit.css`: the base `h1, h2, h3, h4` rule no longer sets `color`; `body` already sets the page's text colour.
- `packages/kit-ui/tests/config/kit-css-headings.test.ts` fails on any rule in `kit.css` that sets `color` on a bare h1–h4.

## How to apply

- If a heading of yours sits inside a container that sets a quieter colour (`.text-muted` on a wrapper) and must stay at full ink, give the heading `text-primary` (or the token class you use) itself.

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-ui config packages/kit-ui/tests/config/kit-css-headings.test.ts` passes.
- `pnpm design:lint` reports no new ban.
