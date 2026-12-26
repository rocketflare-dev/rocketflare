---
breaking: false
migrations: []
areas: [ui, auth, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Somebody waiting for their access request to be approved is let in within half a minute, without signing out or reloading.

- While a signed-in person has no organisation and their request is pending, the session is asked for every 30 seconds, and
  at once when they come back to the tab. A hidden tab asks nothing.

## How to apply

- Remove the app's own polling of the session from `apps/web/src/ui/pages/Pending.tsx`: `AuthProvider` does it.
  <!-- applies: grep apps/web/src/ui/pages/Pending.tsx refetchInterval -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-ui ui packages/kit-ui/tests/ui/use-auth.test.tsx`
