---
breaking: false
migrations: []
areas: [ui, tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./components/shell/Layout#LayoutProps
    change: compatible
---

## What changed

On a phone the shell's drawer opens under the top bar, the menu button toggles it and a change of route closes it, the top bar shows the brand, and the header's controls take a 44 px touch target within a 360 px row.

- `Layout`: below `lg` the drawer opens under the top bar; the menu button is a `<button>` whose label ("Open navigation" / "Close navigation") and `aria-expanded` follow the `#drawer-toggle` checkbox, which stays the state; every change of route closes the drawer.
- `Layout` draws the brand (`LogoMark` and the name, a link home) in the top bar below `lg`, and `SideNav` hides its brand row there. The new optional prop `brandBesideHeaderStart` (`'from-sm'` default, `'always'`, `'never'`) says when the brand shows beside content in `headerStart`.
- `UserMenu`, `NotificationsBell`, `ThemeToggle`, `OrgSwitcher`, the menu button, `ConfirmModal`'s buttons and the breadcrumb links reach 44 px on a coarse pointer; `kit.css` adds `.touch-target`, which grows a small control's hit area without changing its look. `EnvironmentBadge` shows its icon alone below `sm`; the organisation switcher shrinks and truncates before the other controls.
- `pnpm preflight` warns when a toml sets `APP_LOGO_URL` while `ui/brand/BrandMark.tsx`, `public/logo.svg` or `public/favicon.svg` are still the kit's placeholder rocket.

## How to apply

- Take the release: `pnpm kit:upgrade` merges kit-ui's shell files and `kit.css`, and kit-tools' bootstrap.
- If the app patched the drawer with CSS in `apps/web/src/ui/index.css` (`.drawer-side` moved below the bar, the bar's controls given `pointer-events: none` while `.drawer-toggle:checked`, the drawer's brand row `.app-nav > div:first-child` hidden), delete those rules: the shell does all three now, and the disabled controls are no longer needed because navigating closes the drawer.
- If the app drew its own brand in `headerStart` for phones (a `TopBarBrand` beside the switcher), remove it and, if it showed beside the switcher differently, pass `brandBesideHeaderStart` to `Layout` in `App.tsx`.
- If the app or a plugin sets `#drawer-toggle`'s `checked` in code, dispatch a `change` event on it afterwards, so the menu button's label follows; a link that unchecked it to close the drawer after navigating can stop doing so.
- If `pnpm preflight` prints the brand warning, replace `ui/brand/BrandMark.tsx`, `public/logo.svg` and `public/favicon.svg` with the app's own mark.

## Conflicts to expect

An app that edited `Layout.tsx`, `SideNav.tsx` or a header control in `packages/kit-ui` gets a three-way merge; keep the kit's drawer button and `TopBarBrand`, then reapply the app's change.

## Verify

- `TEST_KIT_PACKAGES=kit-ui pnpm test ui packages/kit-ui/tests/ui/layout.test.tsx packages/kit-ui/tests/ui/sidenav-children.test.tsx` passes.
- At 360 px wide the menu button opens the drawer under the top bar and closes it, following a link closes it, and `document.documentElement.scrollWidth` is 360.
- `pnpm gate` passes.
