---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./ui-wiring#NavItem
    change: compatible
  - row: kit-sdk/./ui-wiring#NavRow
    change: compatible
  - row: kit-sdk/./ui-wiring#NavRowsSource
    change: compatible
  - row: kit-ui/./navigation/kit-nav#KIT_NAV
    change: compatible
  - row: kit-ui/./navigation/nav-config#NavTarget
    change: compatible
---

## What changed

A side-nav item may now carry children: nested ones open in place under it, drill ones swap the whole panel for a level of their own, and a data `rows` source may drill into a panel per record.

- `NavItem` is a union (`NavLinkItem`, `NavNestedItem`, `NavDrillItem`); `to` is optional on a parent with children. Every existing config is a `NavLinkItem` and renders the same markup.
- `NavRowsSource.drill` opens a panel per row, a template whose `:id` each row fills; `NavRow` gains `id`.
- The location decides the drilled level (`drillPathFor`), so a reload or a deep link lands drilled; the back control peeks without navigating. Both work in the mobile drawer and the icon rail; Escape closes the drawer.
- `filterNavConfig`, `activeNavTarget`, `useNavigationEntries` and `createKitUi`'s guards and namespace checks recurse through children and templates.
- `useNavBadges` fetches a count only when an item in the rendered nav names its key.
- The nav guidance moved to a rule of its own, `.claude/rules/kit/nav.md`; `plugin-ui.md` and `ui.md` point at it.

## How to apply

- The side nav is start-up code and grew by about 2 700 gzip bytes: if `pnpm build` reports the start-up set above its ceiling, raise `startUp.jsGzipBytes` in `apps/web/vite.config.ts` by that much, with the reason in its comment (the kit's went from 197 500 to 200 500).
- Nothing else to do for a nav without children. Code that reads `NavItem.to` from an item it did not declare (a walk over the nav) now gets `string | undefined`: narrow it (`item.to !== undefined`) or take `NavLinkItem`.
- To use children, read `.claude/rules/kit/nav.md`, then give each drilled page a route inside its parent's subtree.

## Conflicts to expect

`apps/web/vite.config.ts` is the app's: the upgrade leaves its ceiling as it was. An app that edited `.claude/rules/kit/plugin-ui.md` or `.claude/rules/kit/ui.md` near the nav bullet keeps its file; take the pointer to `nav.md` by hand.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/sidenav-children.test.tsx` passes (`TEST_KIT_PACKAGES=kit-ui` in an app).
- `pnpm gate` passes.
