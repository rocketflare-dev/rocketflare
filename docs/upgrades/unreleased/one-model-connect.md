---
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An integration asks to be reconnected when the vendor refuses its sign-in with a 200, as GitHub does.

- A token answer with an `error` and no access token is a refusal whatever its status, and `bad_refresh_token` means the sign-in is dead: the connection becomes "Reconnect needed" instead of failing with "did not answer". Only an `error` shaped like a code is kept.

## How to apply

- A connection whose vendor refuses with a 200 now asks to be reconnected. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
