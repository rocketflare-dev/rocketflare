---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./navigation/nav-config#PluginNavGroup
    change: compatible
  - row: kit-sdk/./plugin-types#PluginNavGroup
    change: compatible
  - row: kit-sdk/./ui-wiring#PluginNavGroup
    change: compatible
---

## What changed

A unit's nav group can land right after a kit nav item, `after: 'home'`, so a domain can sit between Home and Chat; before this, a group could only be placed before a labelled core group.

- `PluginNavGroup.after?: KitNavId` (kit-ui `navigation/nav-config.ts`, re-exported by kit-sdk). `composeNav` finds the item by its path, so an app's relabelled item (`{ ...KIT_NAV.chat, label: 'Ask' }`) anchors too.
- An unlabelled plain group's items join the item's group, right after it. A labelled group, or one with a `section`, an `action` or `rows`, splits that group: the items after the anchor continue in an unlabelled group below. Several groups naming one item keep their declared order.
- Where the app's nav does not hold the item, the group lands as without `after`: before its `before` label, or above "Organisation". A group with no `after` lands exactly as before.
- `.claude/rules/kit/nav.md`, CONCEPTS §20 and the comment in `apps/web/src/ui/nav.ts` say so.

## How to apply

- Nothing to do for the kit's part: the change is in `packages/kit-ui`, which the upgrade merges.
- `apps/web/src/ui/nav.ts` is the app's: only its header comment changed, so keep the app's own file.
- A domain that wants its pages under Home declares `after: 'home'` on its nav group (in `defineDomainUi`'s `nav`), instead of reordering the app's `ui/nav.ts` around it.

## Conflicts to expect

- `apps/web/src/ui/nav.ts`, if the app edited its header comment: keep the app's.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/nav-anchor.test.ts` passes.
