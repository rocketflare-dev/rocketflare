---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A unit may declare a `public` outside mount inside its own `/api/<id>` prefix, for a link a vendor already holds; an `authed` one there is still refused as a plain mount.

- `outsideMountProblems` (kit-core `http/outside-mounts.ts`) no longer refuses a public outside mount under the unit's own prefix; it is mounted before the authed table, so the prefix's auth never runs for that path. Found during an app's replant.
- A public outside mount at exactly `/api/<id>` (the whole unit), or overlapping one of the unit's own deeper `mounts` or `publicMounts`, is refused when the app is built; the rest of the prefix stays behind auth.

## How to apply

- Nothing to do unless a unit serves a public path under its own `/api/<id>` (a signed link issued before `/api/hooks/<id>` existed): declare it in `outsideMounts` with `access: 'public'` and a reason, and have its handler prove the caller.
- An app that edited `outside-mounts.ts` the same way takes the kit's file: it also refuses a public outside mount at exactly `/api/<id>` or over the unit's own deeper mounts.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-core/tests/config/outside-mounts.test.ts` passes.
- `pnpm test api packages/kit-core/tests/api/outside-mounts.test.ts` passes.
- `pnpm gate` passes.
