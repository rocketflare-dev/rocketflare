---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Nested nav entries now highlight only the closest match: the side nav marks one item active, the visible one with the longest matching path, instead of every entry whose path is a prefix of the location.

- New `activeNavTarget(location, targets)` in `ui/components/SideNav.tsx`: segment-boundary matching (`/acme` never matches `/acmeX`), the deepest path wins, a query target (`/settings?tab=ai`) matches only when its parameters are present and beats its bare path. A lone parent still lights on its unlisted children (`/agents` on `/agents/123`).
- The nav links are plain `Link`s carrying `aria-current="page"` on the active item only; `NavLink` set it on every prefix match.

## How to apply

- Take `apps/web/src/ui/components/SideNav.tsx` and `apps/web/tests/ui/sidenav.test.tsx` as they are, or, if you changed `SideNav`, compute `activeNavTarget(location, <visible items' to>)` once and mark only the item whose `to` equals it.

## Conflicts to expect

None.

## Verify

- `pnpm test ui apps/web/tests/ui/sidenav.test.tsx` passes.
- `pnpm gate` passes.
