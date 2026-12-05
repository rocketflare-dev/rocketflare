---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`apps/web/tests/ui/branding.test.tsx` and `apps/web/tests/ui/brand-pins.test.tsx` no longer assume the kit's own sign-in panel. The panel a deployment that sets no `LOGIN_PANEL_ART` gets is read from the app's brand (`src/ui/brand/index.ts` `loginPanelArt`, and whether it has a `LoginArt`), and the app's name is found with `findAllByText`, since a `type` panel shows it twice. A copy that chose `type` or `none`, or drew its own art, passes them unchanged.

## How to apply

- Take both test files. A copy that already edited them to its own brand can keep its version.

## Conflicts to expect

- `apps/web/tests/ui/brand-pins.test.tsx` → a copy that pinned its own panel by hand → take the kit's file: it reads the copy's brand now.

## Verify

- `pnpm test ui apps/web/tests/ui/branding.test.tsx apps/web/tests/ui/brand-pins.test.tsx` passes.
