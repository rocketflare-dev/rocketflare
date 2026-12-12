---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`definePublicSql(unitId, fn)` (`@rocketflare/kit-sdk/auth`) publishes a pure SQL builder on a unit's public door: it stays sync with `fn`'s signature and is tagged for its unit, as `definePublic` tags its wrapper.

- kit-core `org/internal/domain-switch.ts`: `definePublicSql`. It returns a sync wrapper with `fn`'s signature and name, tagged with the same `PUBLIC_UNIT` property `definePublic` sets. `publicUnitOf(fn)` reads it as `unitId`'s. It runs nothing, so the kill switch has nothing to refuse, and it composes inside a caller's `where`.
- kit-sdk `auth.ts` re-exports it beside `definePublic`.
- The static boundary check is unchanged: a sync builder declared to return `SQL` is still its one exemption. The runtime publish check (`units.test.ts`, `publicUnitOf(fn) === id` for every function a `public.ts` exports) now has a way to pass for one.
- Docs: `docs/CONCEPTS.md` §1 (publishing) and `.claude/rules/kit/plugin-server.md`.

## How to apply

- A domain whose `public.ts` exports a SQL builder (`(…): SQL => sql\`…\``): wrap it as `definePublicSql(MY_ID, fn)`, imported from `@rocketflare/kit-sdk/auth`. Callers are unchanged.
- An app that already added the same function to kit-core and kit-sdk: take the kit's files at the upgrade. They are the same text.

## Conflicts to expect

None for an app that made the same edit.

## Verify

- `pnpm test config packages/kit-sdk/tests/config/define-public-sql.test.ts` passes.
- `pnpm gate` passes.
