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

- Re-make, in the app's own edit of `packages/kit-testkit/checks/config/plugins.test.ts`, the event check's `declared` list reading each server unit's `integrations` events under `<integration id>.<name>`. <!-- applies: edited packages/kit-testkit/checks/config/plugins.test.ts -->
- Add each unit's integrations' events, named `<integration id>.<name>`, to the `declared` list an app test of its own passes to `eventDeclarationIssues` from `@rocketflare/kit-testkit/fixtures/plugins`. <!-- applies: grep apps/web/tests eventDeclarationIssues\( -->

## Conflicts to expect

- `packages/kit-testkit/checks/config/plugins.test.ts` → the event check also reads each unit's `integrations` → take the kit's.

## Verify

- `pnpm test config plugins` passes.
