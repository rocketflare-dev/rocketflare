---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

kit-sdk now publishes two seams a unit used to reach kit-core for: settling its own notifications by a key in their data (`events`), and holding an auth flow's state in the kit's flow cookie (`http`).

- kit-core `notifications/notifications.ts`: `rewordNotificationsByData(db, tenantId, type, key, values, { body, data })` is the twin of `markNotificationsReadByData`. It rewords every unread notification of `type` whose `data[key]` is among `values` (a request half answered now says what is left), within one tenant, and answers the count. The unread count does not move, so no bell is nudged.
- kit-sdk `events.ts` re-exports `markNotificationsReadByData` and `rewordNotificationsByData` beside `notify` / `notifyMany`.
- kit-sdk `http.ts` re-exports `cookieJar`, `setFlowCookie`, `readFlowCookie`, `clearFlowCookie` and the `CookieJar` type from kit-core's `identity/sessions/cookies`. A unit's OAuth connect keeps its state, PKCE verifier and return path in a 10-minute HttpOnly, SameSite=Lax cookie named `__Host-<unit id>_…`. On a local http app it is written under the port's dev name, without `Secure`.
- Docs: `docs/CONCEPTS.md` §16 (the plugin seams). `docs/plugin-surface.json` is regenerated.

## How to apply

- A unit or plugin that imports these from `@rocketflare/kit-core/notifications/notifications` or `@rocketflare/kit-core/identity/sessions/cookies`: import them from `@rocketflare/kit-sdk/events` and `@rocketflare/kit-sdk/http` instead. The plugin guard's "reaches the host only through a declared entry" then holds.
- An app that already made the same edits to kit-core and kit-sdk: take the kit's files at the upgrade. They are the same text.

## Conflicts to expect

None for an app that made the same edit.

## Verify

- `pnpm test api packages/kit-sdk/tests/api/notifications-by-data.test.ts packages/kit-core/tests/api/notifications.test.ts` and `pnpm test config packages/kit-sdk/tests/config/flow-cookie.test.ts` pass.
- `pnpm gate` passes.
