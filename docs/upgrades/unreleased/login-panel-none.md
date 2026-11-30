---
breaking: false
migrations: []
areas: [shared, ui, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`LOGIN_PANEL_ART` takes a third value, `none`: the sign-in page drops its right-hand panel at every width and shows the form alone, centred.

- `LOGIN_PANEL_ARTS` in `packages/shared/src/branding.ts` is `['rocket', 'type', 'none']`; `loadConfig`, `GET /api/health` and `useAppInfo` accept it through the same schema.
- `AuthCard` (`split`) renders no panel column and no `login-panel` element when the art is `none`.
- Unset still means the bundled fallback, `rocket`.
- The toml comments, `.dev.vars.example`, `docs/CONCEPTS.md` §7, `docs/DEPLOY.md`, `docs/ADAPTING.md`, the rf-adapt checklist, rf-design's brand step and the rename report name `none` as the choice for an app with no artwork of its own.

## How to apply

- Take the kit's lines in `packages/shared/src/branding.ts`, `apps/web/src/ui/components/AuthCard.tsx` and the comments in `LoginArt.tsx`, `login-panel.ts` and `ui/index.css`.
- If the app has no sign-in imagery of its own, consider `LOGIN_PANEL_ART = "none"` in `[vars]` of BOTH `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`, rather than the kit's rocket or the name set large.
- Check `APP_TAGLINE` and `LOGIN_PANEL_ART` in both tomls: earlier upgrades seeded the kit's own values, so a copy may still show the kit's slogan and its rocket. The tagline also feeds the page's `<meta name="description">` (`pnpm build:ui`), so write it in the product's words.

## Conflicts to expect

- `apps/web/src/ui/components/AuthCard.tsx` → the `split` branch reads `loginPanelArt` and renders `LoginPanel` only when it is not `none` → take the kit's lines and keep any app changes to the form column.
- `apps/web/wrangler.toml` / `apps/web/wrangler.staging.toml` → only the comment after `LOGIN_PANEL_ART` changed → keep the app's value.

## Verify

- `pnpm test ui apps/web/tests/ui/branding.test.tsx` passes.
- `pnpm test config apps/web/tests/config/env-schema.test.ts` passes.
- With `LOGIN_PANEL_ART=none` in `apps/web/.dev.vars`, the sign-in page shows the form centred and no panel.
- `pnpm gate` passes.
