---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A nav group's `action` is now drawn as a quiet row like the group's items, first in the group, instead of a filled accent button that outweighed the page's own primary action.

- Kit chrome: `SideNav` renders every group's `action` (a `to` or an `event`) with the item row's size, colour, hover and icon, never `btn btn-primary`; it keeps its guard, the drawer closing, the event dispatch, the 44 px touch target, and on the collapsed rail shows its icon named by its label. Every app using `action` sees the change.
- `example-sales` (fresh copies only): its nav group no longer lists the latest leads as rows; it keeps the `New lead` action above its `Leads` item. The `rows` seam itself is unchanged, meant for a short list a person returns to (pinned or recent records).
- `example-hr` (fresh copies only): its group's `section` heading reads "HR", not "Examples".

## How to apply

- Nothing to do for the action's look; an app that wanted the filled button draws its own action in the page instead. <!-- applies: info -->
- An app that kept `example-sales` and wants its nav to match: remove the `rows` block from the "Sales" group in `apps/web/src/example-sales/ui/index.ts`. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-ui ui packages/kit-ui/tests/ui/nav-model.test.tsx` passes.
- `pnpm gate` passes.
