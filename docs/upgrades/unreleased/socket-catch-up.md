---
breaking: false
migrations: []
areas: [ui, docs, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A tab whose live connection was lost asks again for what it missed, and a burst of events no longer keeps cancelling the refetch it asked for.

- When the socket opens after a loss, every query marked `meta: { refetchOnSocketOpen: true }` is invalidated: the bell,
  agent runs, and every count in the side nav, a unit's included.
- Events that come faster than a refetch takes let it finish, then run one more. Each used to cancel the last, so a list
  could show nothing new until they stopped.
- After a deploy each tab reconnects at its own moment within 5 seconds, not all of them 100 ms later. The "Live updates
  are reconnecting" banner waits 8 seconds, not 5, so a deploy never shows it.

## How to apply

- Add `meta: { refetchOnSocketOpen: true }` to a query of the app's own that only a realtime event refreshes.
  <!-- applies: grep apps/web/src/** realtimeRoots -->
- Take the kit's `packages/kit-ui/src/components/shell/WebSocketProvider.tsx` where the app's edit did the same.
  <!-- applies: edited packages/kit-ui/src/components/shell/WebSocketProvider.tsx -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-ui ui packages/kit-ui/tests/ui/websocket-provider.test.tsx`
