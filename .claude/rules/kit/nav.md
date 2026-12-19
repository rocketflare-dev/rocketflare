---
paths:
  - apps/web/src/ui/nav.ts
  - apps/web/src/ui/kit.ts
  - apps/web/src/app-ui.ts
  - apps/web/src/*/ui/**
  - apps/web/src/plugins/*/ui/**
  - apps/web/src/plugins/*/ui.ts
  - packages/plugin-*/src/ui/**
  - packages/kit-ui/src/navigation/**
---

# Configuring the side nav

The shapes and what each field does are `packages/kit-ui/src/navigation/nav-config.ts`; read
it, not this, for a field. The app's nav is `ui/nav.ts` (the kit's items by id from `KIT_NAV`);
a domain or plugin declares `nav` on its UI half (`defineDomainUi`, `withPages`).

## Groups

- A unit's `nav` is a list of GROUPS spliced into the app's by `composeNav`: `before: '<label>'`
  lands before that group, none lands above "Organisation", an unknown label appends. An
  unlabelled group joins the unlabelled group above it.
- `after: '<kit nav id>'` (`'home'`, `'chat'`, … — `KIT_NAV`'s keys) lands right after that item,
  found by its path so a relabelled item counts: `after: 'home'` puts a domain between Home and
  Chat, in the top group that has no label for `before` to name. An unlabelled group's items join
  the item's group; a labelled one (or one with a section, action or rows) splits it, the items
  after the anchor continuing below. Several groups naming one item keep their order. Where the
  app's nav does not hold the item, `before` (or "Organisation") applies as without `after`.
- A unit adds groups only. It never puts children on another unit's item or the app's.
- A group may carry a `section` heading, an `action` (a `to`, or a window `event` named
  `<unit id>:<name>`; drawn first in the group as a quiet row like its items, never a filled
  button) and `rows` from data: a short list a person returns to (pinned or recent records), cut at
  `max` with a `more` link, never a whole table. Rows carry no heading of their own: give them a
  group whose `label` says what the list is ("Pinned projects").
- One item is active at a time: the visible one with the longest matching path, so a parent
  lights only where no deeper entry covers the page. `activeOn` widens an item's paths and
  `notActiveOn` narrows them.

## Children: nested or drill

- **Nested** (the default) for a handful of sibling pages under one area: they open in place
  under the parent.
- **Drill** (`display: 'drill'`) for an area or record with a multi-group workspace of its own:
  the whole panel swaps for its children.
- **Data records** drill through `rows.drill`. The template's `:id` is filled from each row, so
  `select` returns each row's `id`.
- The URL decides the drill level, so a reload or a deep link lands drilled. Every page of a
  drilled level needs a route inside the parent's subtree, and the parent's or children's `to` /
  `activeOn` must cover it (a `rows.drill` template's targets cover the row's own `to`, as
  `/projects/:id`); `notActiveOn` on a drill item keeps a page out of its level. A page nothing
  covers shows the top level.

## Guards and badges

- Guard an item and its page with one const (the route's `RequireGuard` and the item's
  `guard`). A parent whose children are all hidden, and which has no `to`, hides too; a hidden
  level is never shown.
- A count stays on the item that declares its `badgeKey`; a parent never sums its children's
  and may declare its own. A unit's keys and query-key roots are `<unit id>:…` (`createKitUi`
  refuses others, inside children and templates too), and a count is refreshed by the unit's
  nudge, never a poll. `badgeLabel` words a quiet count (`'open'`: "5 open", shown and spoken in
  place of "5 items"); a `warning` count keeps "waiting for you", an `accent` one speaks it only.
