---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check` now warns about `successMessage` / `showSuccessToast` only as options of the kit's `api` client, and finds every route handler however its path is written.

- Before, `deprecated-member` warned on any property named `successMessage` or `showSuccessToast`, so a plugin's own contract field (a form's "shown after sending" text) warned for ever. Now a key counts when it is in the options argument of `api.get` / `post` / `put` / `patch` / `delete` / `upload` (`api` imported from the kit's UI entry, under any local name), in an object constant passed there, or in an object typed `ApiRequestOptions`.
- Before, `fat-route` read a handler only when its path was a plain string, so a router registering its routes with template-literal paths reported "0 of 0 handlers". Now a path may be a string, a template literal, a constant or any other expression, `on(method, path, …)` reads its second argument, and a chain on `createRouter()` itself counts. The fat-handler count covers all of them. The kit's own 46 route files still give the same 6 fat files and 4 fat handlers; `oauth.ts`'s four `on([...], path, …)` registrations are now counted (182 → 186 handlers).
- Warnings only; the exit code is unchanged.

## How to apply

Take `packages/kit-tools/src/plugins/plugin-shape.mjs` (`requestOptionKeys`) and `packages/kit-tools/src/plugins/thin-rules.mjs` (`routeReasons`).

## Conflicts to expect

None expected: the files are kit tooling a copy does not edit.

## Verify

`pnpm plugin check` gives no `deprecated-member` warning for `z.object({ successMessage: z.string() })`, still gives one for `api.post(url, body, { successMessage: 'Saved' })`, and a route file whose handlers use template-literal paths reports a handler count above 0.
