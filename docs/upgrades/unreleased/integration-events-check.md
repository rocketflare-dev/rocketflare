---
breaking: false
migrations: []
areas: [plugins, config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The installed-plugins kit check counts the events an integration declares.

- `packages/kit-testkit/checks/config/plugins.test.ts` ("subscribes only to declared ones") now counts each integration's `events` as declared, under `<integration id>.<name>`, as the event registry already did at runtime. A unit's handler subscribing to its own integration's event (the m365 plugin's `m365.user_changed`) no longer fails the check.

## How to apply

Nothing to do: take the kit's files.

## Conflicts to expect

- `packages/kit-testkit/checks/config/plugins.test.ts` → the event check also reads each unit's `integrations` → take the kit's.

## Verify

- `pnpm test config plugins` passes.
