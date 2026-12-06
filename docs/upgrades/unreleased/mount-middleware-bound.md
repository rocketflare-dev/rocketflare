---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`apps/web/tests/api/mount-middleware-once.test.ts` no longer asks for more than ten mounts: it holds the paths it reads from the app to include `/api` and every prefix a composed unit mounts, so an app that removed optional units still passes.

## How to apply

- Take the release's `apps/web/tests/api/mount-middleware-once.test.ts`.

## Conflicts to expect

None.

## Verify

- `pnpm test api apps/web/tests/api/mount-middleware-once.test.ts` passes.
