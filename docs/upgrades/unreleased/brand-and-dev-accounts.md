---
breaking: true
migrations: []
areas: [ui, scripts, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The app's brand is its own files, `src/brand.ts` and `ui/brand/`, which the kit's UI reads through `useBrand()`, and the dev accounts come from the brand's domain through one `devAccounts(domain)`.

- `apps/web/src/brand.ts` is new: `BRAND`, plain data with `name`, `tagline` and `devAccountDomain`. The rename writes it (`applyBrand` in `packages/kit-tools/src/setup/internal/rename-lib.mjs`) instead of translating it, and the seed's entry and the UI's assembly both read it.
- `apps/web/src/ui/brand/` is new and the app's: `BrandMark.tsx` (the bundled mark, the SVG that was inside `LogoMark.tsx`), `LoginArt.tsx` (moved from `ui/components/`) and `index.ts` (`brand`: `BRAND` plus `loginPanelArt: 'rocket'`, `Mark` and `LoginArt`), handed to `createKitUi({ brand })` in `ui/kit.ts`.
- `ui/components/shared/LogoMark.tsx` is kit UI now: the configured `APP_LOGO_URL`, else `useBrand().Mark`, else an empty box of the same size. `AuthCard` draws `useBrand().LoginArt` for the `rocket` panel.
- `useAppInfo()` falls back to the brand while `/api/health` has not answered (or failed): `name`, `tagline`, `loginPanelArt`. `APP_NAME` (the export of `hooks/useAppInfo.ts`) and `ui/lib/login-panel.ts` (`LOGIN_PANEL`) are gone. With no `KitUiProvider`, `useBrand()` is the neutral `{ name: 'App' }` and nothing throws.
- `ui/lib/dev-accounts.ts`: `DEV_ACCOUNTS` is replaced by `devAccounts(domain)` (owner, admin and member at `example.test`, the global admin at `admin@<domain>`); `isDevAccount(email, accounts)` takes the list. The assembly carries it as `useKitUi().devAccounts`. `devAccountLabel` moves to `ui/lib/dev-account-label.ts`, so the list's module, now in the main bundle, imports types only.
- The seed library (`packages/kit-tools/src/seed/seed.ts`) no longer imports the UI: `SeedApp` gains `appName` (the single tenant's name when `APP_NAME` is unset) and `devAccounts`; `seedAccounts(accounts)` splits them. `scripts/seed.ts` passes `appName: BRAND.name, devAccounts: devAccounts(BRAND.devAccountDomain)`.
- The five `.login-art*` rules move from `ui/styles/kit.css` to the end of `ui/index.css`, with the drawing they colour. The built CSS has the same rules and the same pixels.
- `brand.ts` and `ui/brand/**` are open (no guard prompt) and in the manifest's `manual` list; `LogoMark.tsx` leaves it. Rationale: `docs/CONCEPTS.md` §7.

## How to apply

- Take the kit's `apps/web/src/brand.ts` and set its three fields to the copy's own: `name` the app's display name, `tagline` its sign-in line (or the kit's), `devAccountDomain` the domain the copy's `admin@…` global admin used (the old `DEV_ACCOUNTS` entry, or the copy's mail domain).
- Create `apps/web/src/ui/brand/`: take the kit's `index.ts`; put the copy's mark in `BrandMark.tsx` (the SVG from the copy's `LogoMark.tsx` if it was redrawn, else the kit's file); `git mv apps/web/src/ui/components/LoginArt.tsx apps/web/src/ui/brand/LoginArt.tsx`, keeping the copy's drawing. A copy on `LOGIN_PANEL_ART=type` or `none` by default sets `loginPanelArt` in `brand/index.ts` to match.
- Move the `.login-art*` rules out of `ui/styles/kit.css` to the end of `ui/index.css` (the copy's own versions, if it recoloured them).
- Take the kit's `ui/components/shared/LogoMark.tsx`, `AuthCard.tsx`, `pages/Login.tsx`, `hooks/useAppInfo.ts`, `lib/dev-accounts.ts`, `lib/dev-account-label.ts`, `lib/kit-ui.tsx` and `ui/kit.ts`; delete `ui/lib/login-panel.ts`.
- A copy's own import of `APP_NAME` from `hooks/useAppInfo` reads `useAppInfo().name` (or `useBrand().name` outside a query); of `DEV_ACCOUNTS`, `useKitUi().devAccounts`; of `devAccountLabel`, `ui/lib/dev-account-label`; a call `isDevAccount(email)` passes the list as its second argument.
- Take the kit's `packages/kit-tools/src/seed/seed.ts` and add `appName` and `devAccounts` to the copy's `scripts/seed.ts` `runSeed({ … })` call as the kit's entry does.
- In `.rocketflare.json` `manual`, replace `packages/kit-ui/src/components/shared/LogoMark.tsx` with `apps/web/src/brand.ts` and `apps/web/src/ui/brand/**`.
- Take the kit's `packages/kit-tools/bin/rename.mjs`, `packages/kit-tools/src/setup/internal/rename-lib.mjs` (and `.d.mts`), `scripts/lib/kit-packages.mjs`, `packages/kit-tools/src/guard/internal/kit-guard-rules.mjs`, `packages/kit-tools/src/plugins/internal/units.mjs`, `tests/config/ui-sources.test.ts`, `tests/config/seed-accounts.test.ts`, `tests/ui/dev-accounts.test.ts`, `tests/ui/brand-assembly.test.tsx` and `tests/ui/brand-pins.test.tsx`; a pin that names the kit's brand (`Rocketflare`, `admin@rocketflare.local`) reads the copy's `BRAND` instead.
- Take the `docs/ADAPTING.md` rows, the `docs/CONCEPTS.md` §7 sentences, `SETUP.md`'s seed lines, `.claude/rules/kit/ui.md`, `apps/web/src/ui/CLAUDE.md`, `apps/web/src/ui/lib/CLAUDE.md` and the `rf-setup`, `rf-adapt` and `rf-design` skill lines.

## Conflicts to expect

- `ui/components/shared/LogoMark.tsx` → the copy redrew the mark there → take the kit's file and move the copy's SVG into `ui/brand/BrandMark.tsx`.
- `ui/components/LoginArt.tsx` → edited in the copy and deleted by the kit → keep the copy's version at `ui/brand/LoginArt.tsx`.
- `ui/styles/kit.css` → the copy recoloured `.login-art*` → its rules go to the end of `ui/index.css`; take the kit's `kit.css`.
- `hooks/useAppInfo.ts` or `lib/dev-accounts.ts` → the copy hard-coded its name or account domain there → the value goes in `src/brand.ts`; take the kit's file.
- `scripts/seed.ts` → the copy's own `runSeed` fields → keep them and add the two.

## Verify

- `pnpm test ui apps/web/tests/ui/brand-pins.test.tsx apps/web/tests/ui/brand-assembly.test.tsx apps/web/tests/ui/dev-accounts.test.ts` passes.
- `pnpm test config apps/web/tests/config/seed-accounts.test.ts apps/web/tests/config/ui-sources.test.ts` passes.
- `pnpm seed` lists the global admin as `admin@<devAccountDomain>`, and the sign-in page's Global admin button signs in as that address.
- With `/api/health` unreachable the sign-in page shows the copy's name and mark, not the kit's.
- `pnpm kit:boundaries` and `pnpm gate` pass.
