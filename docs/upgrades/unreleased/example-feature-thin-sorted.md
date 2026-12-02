---
breaking: false
migrations: []
areas: [plugins, docs]
touches_surfaces: [example-feature]
requires_surfaces: [example-feature]
manual: true
---

## What changed

The reference plugin `example-feature` (0.2.0) has thin routes over services that take the request context whole, and a manifest sorted into engine and scaffold, so a plugin copied from it starts in the shape `plugin check` expects.

- Each of the seven `/api/example-feature` routes in `api/routes.ts` validates, makes one call and answers. The work moved to `services/notes.ts`: `pingExampleQueueAs`, `mintExamplePingLinkAs`, `listExampleNotesAs`, `createExampleNoteAs`, `getExampleNoteAs`, `updateExampleNoteAs` and `deleteExampleNoteAs`, each `(ctx: RequestCtx, …)`. A service guards its own subject, then checks the raw id's shape, then finds the row, then applies the own-row rule. Every status, body and the order of the checks are unchanged; `tests/api/routes/notes-order.test.ts` pins them.
- Files moved: `api/notes.ts`, `api/hooks.ts` and `api/sso-policy.ts` are now under `services/`. New: `public.ts` (the server entry the scaffold imports), `api/mount.ts` (the server mount), `ui/routes.ts` (the route table, nav and guard, the UI mount) and `ui/public.ts` (the UI entry the page imports its hooks from). `EXAMPLE_SSO_START_PATH` moved from `api/sso.ts` to `shared.ts`.
- `plugin.json` declares `scaffold` (files, tests, mounts, hashes) and `entries`. The tests split to match: scaffold tests that drive a route or render the route table are under `tests/api/routes/` and `tests/ui/routes/`; `tests/api/example-feature.test.ts` and `tests/api/identity.test.ts` keep only the engine cases (hooks, tool, MCP, picker, `provisionFor`) and write their rows straight to the table.
- The example SSO no longer names the kit's roles: `role` on `/sso/start` is any short string, and the kit's `signIn` refuses one that is not an app role (`oauth_failed` at the callback) instead of a 400 at `/start`. Development only.
- `pnpm plugin check` reports no shape warning for `example-feature`.

## How to apply

If the copy never edited `apps/web/src/plugins/example-feature/` or `.claude/skills/example-feature/`, take the kit's trees whole, delete the three old files under `api/` (`notes.ts`, `hooks.ts`, `sso-policy.ts`) and the two old test paths (`tests/api/sso-required.test.ts`, `tests/ui/feature-flag-nav.test.tsx`), and set `"version": "0.2.0"` for `example-feature` in `.rocketflare.json`. No migration: the table is unchanged.

If the copy edited the example, or copied it to write a plugin of its own, port the shape rather than the files:

- Move each route's guard, query and ownership decision into a service `xAs(ctx: RequestCtx, rawId, …)` in `services/`, in the order role, id shape, row, own row. Check the id with the same envelope as `ctx.uuid` (404 `Not found: <name>`, code `not_found`) so the answers stay the same; keep the route's status codes.
- Add `public.ts` re-exporting what the routes and their tests import, and import it from the routes instead of reaching into `services/` or `db/`.
- Add `scaffold` and `entries` to the plugin's `plugin.json` on the pattern of the kit's, move route-driving tests under `tests/api/routes/`, then run `pnpm plugin export <id> --in-place` and `pnpm plugin check`, and fix each `shape:` warning it names.
- A plugin that imports `api/notes.ts`, `api/hooks.ts` or `api/sso-policy.ts` from the example imports `services/…` instead.

## Conflicts to expect

A copy that edited `api/routes.ts` gets a conflict on every handler: keep the copy's logic, moved into its service, and the kit's thin handler. A copy that added a role check to `api/sso.ts` keeps it only if it validates against the app's roles (`IdpAppRole`), never a literal list. Tests the copy added to `tests/api/example-feature.test.ts` that call a route belong in `tests/api/routes/`.

## Verify

`pnpm plugin check` exits 0 with no `example-feature:shape:` warning, `pnpm plugin export example-feature --in-place` leaves `plugin.json` unchanged, and `pnpm test api apps/web/src/plugins/example-feature/tests` and `pnpm test ui apps/web/src/plugins/example-feature/tests` pass.
