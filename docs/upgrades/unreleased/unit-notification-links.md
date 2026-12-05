---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./plugin-types#UiPlugin
    change: compatible
  - row: kit-ui/./kit-ui#KitUiUnit
    change: compatible
  - row: kit-ui/./kit-ui#KitUi
    change: compatible
  - row: kit-ui/./navigation/notificationLink#notificationLink
    change: compatible
---

## What changed

A unit's UI half may declare `notificationLinks`, a map from its own notification types (`<id>.…`) to an in-app link, which the bell and `/notifications` use before the kit's own mapping.

- `notificationLinks: { '<id>.<type>': data => path | null }` on `UiPlugin` and `defineDomainUi`; `createKitUi` merges every unit's into `kitUi.notificationLinks` and refuses a key outside the unit's namespace (`NavSourceError`).
- `notificationLink(n, links?)` reads `links` first, then the kit's switch. An answer that is not a same-origin path reads as no link: it must start with `/`, never `//…` or a URL, hold no control character (tab, CR, LF…) and no backslash anywhere (a browser strips the one and reads the other as `/`, so `/\t/host` would open `//host`), and resolve to the app's origin (the `isSameOriginPath` rule return URLs use).
- New hook `useNotificationLink()` (`@rocketflare/kit-ui/navigation/notificationLink`): `notificationLink` over the mounted assembly's links. kit-ui's `NotificationsBell` and the app's `ui/pages/Notifications.tsx` call it.
- New types `NotificationLinks`, `NotificationLinkFn` (kit-ui, re-exported by `@rocketflare/kit-sdk/plugin-types` and `@/plugins/api`).
- With no unit declaring links, every notification links where it did before.

## How to apply

- In an app whose `apps/web/src/ui/pages/Notifications.tsx` was changed: replace `notificationLink(n)` with `const notificationLink = useNotificationLink()` in the component and call it as before, so unit links reach that page.
- In an app whose `apps/web/src/plugins/api/index.ts` was changed: add `NotificationLinkFn` and `NotificationLinks` to its `@rocketflare/kit-sdk/plugin-types` type re-exports.
- A `KitUi` value built by hand rather than by `createKitUi` (a test double) needs `notificationLinks: {}`.

## Conflicts to expect

- `apps/web/src/ui/pages/Notifications.tsx`, where an app changed it: keep its markup, take the hook.

## Verify

- `pnpm test ui packages/kit-ui/tests/ui/notification-links.test.tsx` passes.
- `pnpm gate` passes.
