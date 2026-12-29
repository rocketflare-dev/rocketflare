---
breaking: false
migrations: []
areas: [api, ui, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./notifications/notifications#InboxScope
    change: compatible
  - row: kit-core/./platform/types#RateLimiter
    change: compatible
  - row: kit-platform-cloudflare/./platform#cloudflarePlatform
    change: compatible
  - row: kit-testkit/./conformance/platform/limits#LimitsImplementation
    change: compatible
---

## What changed

Rate limits no longer make sign-in and public routes wait for KV, the notification bell stops polling, and a browser notices within 40 seconds that its live connection is gone.

- **Rate limits are counted by Cloudflare's rate limiting binding** where both tomls bind one for the limit (`RATE_LIMIT_<limit>_PER_MINUTE`), and in `RATE_LIMIT_KV` otherwise. KV took 300 to 500 ms before the route started. The kit binds seven, `RATE_LIMITS_PER_MINUTE` (`@rocketflare/kit-sdk/http`): 10, 30, 60, 120, 300, 600 and 3,000 a minute, and every limit of its own is one of them. An app without the bindings works as before
- **What a bound limit promises is looser.** It counts apart in each Cloudflare location, its window need not slide, `Retry-After` is the whole period, and `remaining` is only the most there can be. The limits conformance suite takes `approximate` for a runtime like it. The limit on mail to one address, locks, and any other limit or window stay on KV
- **A burst is no longer a 500.** KV refuses a second write to one key within a second, and the limiter threw it. An allowed request now goes on. The limit on mail to one address still refuses (`onStoreError: 'throw'`)
- **The bell sends no request while nothing happens.** It polled every minute and asked twice. It now shows the list's own total, reads again on `notification.created`, `notification.read` and a reconnect, and when the window is focused while the live connection is down. `useUnreadCount` stays and does not poll
- **Marking a notification read sends `notification.read`** to that person's other windows and devices
- **A dead live connection is noticed.** A ping with no answer in 10 seconds ends the socket and reconnects. The page pings at once when it becomes visible or the network returns
- **The AI defaults are read in one statement**, not one for each of chat, embeddings, decisions and rerank
- **Calls to the realtime hub are spans**, `realtime.<operation>`, inside the kit's active span. An app that traces its own requests passes `instrumentHub` to `cloudflarePlatform` to have them there too

## How to apply

- Add the seven `[[ratelimits]]` blocks of the kit's `apps/web/wrangler.toml` to `apps/web/wrangler.toml` and `apps/web/wrangler.staging.toml`, the same in both, then run `pnpm types`. Nothing has to be created in Cloudflare, and the ids need no change. <!-- applies: absent apps/web/wrangler.toml RATE_LIMIT_10_PER_MINUTE -->
- Use a limit of `RATE_LIMITS_PER_MINUTE` with a window of 60 seconds in each `rateLimit(…)` of the app's own that is called often, or bind the app's own limit by name in both tomls. Any other limit is still counted in KV and waits for it. <!-- applies: grep apps/web/src/** \brateLimit\( -->
- Pass `realtime` from `withAuthAndDb(c)` to `markMyNotificationsRead` in the app's own route, or a person's other windows keep the old count until they reconnect. <!-- applies: absent apps/web/src/api/routes/notifications.ts auth, realtime \} -->

## Conflicts to expect

- `apps/web/wrangler.toml`, `apps/web/wrangler.staging.toml` → the `[[ratelimits]]` blocks after `RATE_LIMIT_KV` → keep both sides.
- `packages/kit-platform-cloudflare/src/realtime.ts` → every hub call goes through `call(…)` → write an added hub method the same way.
- `packages/kit-ui/src/streams/internal/websocketClient.ts` → the heartbeat waits for an answer → take the kit's.

## Verify

- `pnpm test config` passes.
- After a deploy, `GET /auth/methods` answers and about 20 quick requests to one sign-in start give some 429s and no 500.
- Mark a notification read in one window: a second window's bell clears without a reload.
