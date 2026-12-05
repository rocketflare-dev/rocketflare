---
breaking: false
migrations: []
areas: [cli, shared, api, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Every route the CLI calls has a contract in `@rocketflare/shared/routes/<area>`, the CLI builds each request from one, and a conformance suite per area holds the app's routes to them.

- `packages/shared/src/routes/contract.ts`: `defineRoute({ id, method, path, params?, query?, body?, response, answer?, status?, errors?, auth? })`, `pathOf(route, params)` (each hole URI-encoded), `responseSchemaOf` / `querySchemaOf` / `bodySchemaOf`, and the types `RouteResponse`, `RouteQuery`, `RouteBody`, `RouteSlice`. A schema that embeds the app's agents or flags is a function of the contracts slice, resolved with the contracts the caller holds (`ctx.contracts`).
- Seventeen area modules (activity, agents, auth, documents, domain-grants, evals, features, feedback, groups, health, keys, knowledge, me, members, tenant, traces, uploads), thirty routes. `getHealthRoute.response` is `healthResponseSchema`, which the CLI's `status` command used to declare itself.
- The CLI calls every route through `callRoute` / `routeLines` (`packages/kit-cli/src/routes.ts`); its output, exit codes and requests are unchanged except `groups members <id>`, which now URI-encodes the id like every other command. `ApiClient` is unchanged.
- `GET /api/members` and `GET /api/traces[/:id]` validate with their contract and type their answer with it (`satisfies RouteResponse<typeof route>`).
- `@testkit/conformance/routes/<area>` (`describe<Area>Routes(host)`) over a `RouteHost` the app hands in; `apps/web/tests/api/route-conformance.test.ts` runs them.
- `confirmUploadPath` (`@rocketflare/shared/uploads`) and `AUDIT_EXPORT_PATH` (`@rocketflare/shared/ai/audit`) are gone: use `pathOf(confirmUploadRoute, id)` from `@rocketflare/shared/routes/uploads` and `pathOf(exportAuditRoute)` from `@rocketflare/shared/routes/agents`.

## How to apply

- Take the kit's `packages/shared/src/routes/`, `packages/kit-cli/src/routes.ts`, `packages/kit-cli/src/api.ts`, `packages/kit-cli/src/auth.ts` and `apps/cli/src/commands/`.
- Take the kit's `apps/web/tests/kit/conformance/routes/` and `apps/web/tests/api/route-conformance.test.ts`; if the copy renamed or removed a fixture the host reads (the fixture agents, the `uploads` target), edit the host object in that file, never a suite.
- Take the kit's `apps/web/src/api/routes/members.ts` and `traces.ts`, or leave the copy's: the suites test the route either way.
- Take `packages/kit-cli/tests/cli/route-pins.test.ts`, `route-pins-harness.ts` and `route-pins-examples.test.ts`; the last belongs to the example CLI commands' surface and goes if the copy removed them.
- A copy's own CLI command (a domain's, under `apps/cli/src/<id>/`) may keep calling `requireClient(ctx).request(...)`; to adopt a contract, define one in `packages/shared/src/<id>/` with `defineRoute` and call it with `callRoute`.

## Conflicts to expect

- `apps/cli/src/commands/<name>.ts` where the copy edited a command → keep the copy's edit and replace its `request('GET', '/api/...', { schema })` with `callRoute(client, <route>, { query, body, params })`.
- `packages/kit-cli/src/commands/status.ts` → `healthSchema` is now `healthResponseSchema` from `@rocketflare/shared/routes/health`; a copy that widened it widens the shared one.

## Verify

- `pnpm --filter @rocketflare/cli test` passes.
- `pnpm test api apps/web/tests/api/route-conformance.test.ts` passes.
- `pnpm gate` passes.
