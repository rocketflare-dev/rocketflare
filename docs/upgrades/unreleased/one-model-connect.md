---
breaking: false
migrations: []
areas: [api, shared, ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An integration that takes a sign-in or a key lets the person choose, and one refused with a 200, as GitHub does, asks to be reconnected.

- A token answer with an `error` and no access token is a refusal whatever its status, and `bad_refresh_token` means the sign-in is dead: the connection becomes "Reconnect needed" instead of failing with "did not answer". Only an `error` shaped like a code is kept.
- Where an integration declares both `oauth2Auth` and `apiKeyAuth`, Connect and Reconnect ask how, in Settings, My connections and the chat card. With no app set up for the sign-in the key is still offered: the descriptor stays `available` and says `signInUnavailable`. Reconnecting with a key deletes the sign-in's tokens, and the reverse.
- A key is refused where the organisation limits which accounts connect (`policy.allowedDomains`), because a key does not say whose it is.
- Connecting with a key renews a connection that was turned off, as a sign-in does, instead of answering `already_connected`.
- `oauth2Auth` with no `operatorApp` now says `needsOwnApp` and is not `available` until the organisation saves its app: before, Connect was offered and failed.

## How to apply

- Settings and My connections ask whether to sign in or use a key, for an integration that declares both. <!-- applies: info -->
- A connection whose vendor refuses with a 200 now asks to be reconnected. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
