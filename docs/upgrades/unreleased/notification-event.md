---
breaking: false
migrations: []
areas: [api, plugins, agents, integrations]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./registry/agents#KIT_EVENTS
    change: compatible
  - row: kit-core/./admin/admin-console#decideAccessRequestAs
    change: compatible
  - row: kit-integrations/./outbound-job#OutboundEnv
    change: compatible
  - row: kit-sdk/./emit#EventName
    change: compatible
  - row: kit-sdk/./emit#EventPayload
    change: compatible
  - row: kit-sdk/./events#Realtime
    change: compatible
  - row: kit-sdk/./realtime-step#stepRealtime
    change: compatible
---

## What changed

A plugin or domain can react to every in-app notification by subscribing to the new event `kit.notification.created`.

- The payload is `{ notificationId, userId, type }`, one event per person, sent after the commit and best effort. It
  reaches `eventHandlers` only. How to use it: `.claude/skills/rf-plugin/reference.md`, "Events and agent triggers".
- With no subscriber nothing is recorded and no query is added. With one, notifying any number of people adds one
  insert, one update and the queue sends.
- `notify` and `notifyMany` called inside a transaction now nudge the browser after it commits, and not at all when it
  rolls back.
- `notify` and `notifyMany` with a realtime handle, inside a transaction that no kit database handle began (the app's own
  Drizzle client), now throw: nothing there tells them when it commits.
- An approved access request, an agent's reminder and a connection that needs attention now also nudge the person's
  open browser; before, the bell caught up on its next read.
- `requestRealtime(c)` from `@rocketflare/kit-core/http/route-helpers` builds the realtime handle for a route without
  `withAuth`.

## How to apply

- In `apps/web/src/api/routes/invite.ts`, pass `realtime: requestRealtime(c)` in place of the hand-built
  `{ defer, hub }`; without it an accepted invitation sends no event.
  <!-- applies: edited apps/web/src/api/routes/invite.ts; done: apps/web/src/api/routes/invite.ts requestRealtime\(c\) -->
- In `apps/web/src/api/routes/auth/oauth.ts`, pass `realtime: requestRealtime(c)` in place of the hand-built
  `{ defer, hub }`.
  <!-- applies: edited apps/web/src/api/routes/auth/oauth.ts; done: apps/web/src/api/routes/auth/oauth.ts requestRealtime\(c\) -->
- In `apps/web/src/api/routes/auth/session.ts`, pass `realtime: requestRealtime(c)` in place of the hand-built
  `{ defer, hub }`.
  <!-- applies: edited apps/web/src/api/routes/auth/session.ts; done: apps/web/src/api/routes/auth/session.ts requestRealtime\(c\) -->
- In `apps/web/src/api/routes/admin.ts`, take `realtime` from `withAuth(c)` and pass it in the `deps` of
  `decideAccessRequestAs`; without it an approved access request sends no event.
  <!-- applies: edited apps/web/src/api/routes/admin.ts; done: apps/web/src/api/routes/admin.ts auth, realtime \} -->
- Where the app's own job, cron task or event handler passes `stepRealtime(ctx.platform.realtime)` to `notify`, pass
  `ctx` as its second argument, or that notification sends no event.
  <!-- applies: grep apps/web/src/** stepRealtime\([^,)]*\) -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
