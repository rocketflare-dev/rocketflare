---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./navigation/nav-config#NavLinkItem
    change: compatible
  - row: kit-ui/./navigation/nav-config#NavNestedItem
    change: compatible
  - row: kit-ui/./navigation/nav-config#NavDrillItem
    change: compatible
  - row: kit-ui/./navigation/nav-config#NavTarget
    change: compatible
---

## What changed

A nav item's count can carry a word: `badgeLabel: 'open'` shows a quiet count as "5 open" and a screen reader hears "5 open" in place of "5 items".

- `NavItem.badgeLabel?` in `@rocketflare/kit-ui/navigation/nav-config` (and so on a unit's nav items); `SideNav` writes it after a quiet count and in the count's spoken text.
- A `warning` count keeps "waiting for you"; an `accent` count (drawn as a badge) speaks the word but does not show it. With no `badgeLabel` nothing changes.

## How to apply

- Nothing to do.
- An app that worded its counts by editing `packages/kit-ui/src/navigation/nav-config.ts` or `components/shell/SideNav.tsx`: set `badgeLabel` on its items in `apps/web/src/ui/nav.ts` (or its unit's nav) and take the kit's files (`pnpm kit:upgrade --held <path> --resolved --reason "nav badge words through badgeLabel"` if one was held).

## Conflicts to expect

`packages/kit-ui/src/navigation/nav-config.ts` and `packages/kit-ui/src/components/shell/SideNav.tsx` in an app that added `badgeLabel` itself: keep the kit's files.

## Verify

- `TEST_KIT_PACKAGES=kit-ui pnpm test ui packages/kit-ui/tests/ui/sidenav.test.tsx` passes.
- `pnpm gate` passes.
