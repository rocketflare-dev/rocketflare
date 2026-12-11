---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A replant's brand carry now takes the sign-in panel's tagline and art from the app's toml `[vars]` when the app set them, so the sign-in page shows the app's choice before `/api/health` answers rather than the kit's rocket.

- A 0.x app often set `APP_TAGLINE` and `LOGIN_PANEL_ART` in its tomls and left the code's values at the kit's defaults. The carry read only the code, so 1.x's `src/brand.ts` `tagline` and `ui/brand/index.ts` `loginPanelArt`, which kit-ui shows until the health check answers, were the kit's. A var the app changed from the kit's toml at the pin now wins; its commit note says so.

## How to apply

- Nothing to do. The change is in the replant's scripts, which run from the kit checkout.
- An app already replanted whose sign-in page flashes the kit's rocket: set `loginPanelArt` in `apps/web/src/ui/brand/index.ts` and `tagline` in `apps/web/src/brand.ts` to its tomls' `LOGIN_PANEL_ART` and `APP_TAGLINE`.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-carry-seams.test.ts` passes.
