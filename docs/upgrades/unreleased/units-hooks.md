---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The tenant hooks and event subscribers now read the unit list their caller holds, and the kit's agents and MCP server cancel runs and revoke connections through unit hooks instead of direct calls.

- `CoreUnit` (`packages/kit-core/src/units/units.ts`) gains `hooks`, `eventHandlers` and `eventSubscribers()`. `UnitHooks` has the four best-effort hooks a plugin or a domain already declares (`onTenantCreated`, `onTenantDeleted`, `onTenantStatusChanged`, `onUnitToggled`) and two that are part of an operation, which only the kit's units declare. `onTenantSuspended` runs after the suspension's status write and before its activity row and every `onTenantStatusChanged`. `onMembershipEnded` runs inside the transaction that removed a membership or set a block. Both run in list order with no try/catch (`services/unit-hooks.ts`), so a throw fails the operation as the inline call did.
- The kit's agents unit (`services/agents/kit-unit.ts`) declares `onTenantSuspended` (`cancelIdleRuns` from `agents/runs.ts`, the same query and per-run warning as before) and `eventSubscribers()` (the agent triggers). The kit's MCP unit (`services/mcp/kit-unit.ts`) declares `onMembershipEnded` (`revokeMcpGrantsOf`). `services/admin.ts`, `members.ts` and `idp-tenancy.ts` no longer import either package.
- The services take the list as a REQUIRED argument: `createTenantForUser({ …, units })`, `onTenantCreated(db, units, tenant, userId, features)`, `runTenantDeletedHooks(db, tenantId, units, env, logger?)`, `runTenantStatusChangedHooks(db, tenantId, status, units, env, logger?)`, `runUnitToggledHooks(db, input, units, env, logger?)`, `setTenantSuspended(db, { …, platform, units })` (`platform` replaces `runs`), `setUserBlocked`, `removeMember`, `decideAccessRequest` and the IdP functions (`removeIdpMembership`, `deprovisionIdpMember`, `blockDeprovisioned` take `units` in their input; `reconcileIdpClaims`, `admitUser`, `applyIdentityEvent` and `removeIdpMemberships` take it positionally). Routes pass `unitsOf(c)`; jobs read the new `JobContext.units`.
- `emitEvent(db, jobs, units, input, logger?)`, and `eventSubscribersOf(units)` / `subscribersFor(units, event)` replace `eventSubscribers()`, which memoised the table once per isolate. The order is unchanged: every unit's `eventHandlers` in unit order, then the agent triggers.
- `apps/web/src/api/services/events/app-handlers.ts` and `APP_EVENT_HANDLERS` are deleted. Code outside a unit subscribes by becoming a domain, whose `eventHandlers` it declares. A handler's subscriber id is `handler:<domain id>:<name>`, where it was `app:<name>`.
- The plugin API is unchanged. `@/plugins/api`'s `emit` and identity methods keep their signatures and read the units from the plugin context (`units-readers.md`). `ServerPlugin.hooks` does not gain the two in-operation hooks.
- Rationale and gaps: `docs/CONCEPTS.md` §20 and §16 ("Plugin events").

## How to apply

- Take the kit's new files: `packages/kit-core/src/units/unit-hooks.ts`, `packages/kit-core/tests/api/units-hooks-order.test.ts`.
- Take the kit's versions of `packages/kit-core/src/units/units.ts`, `apps/web/src/api/services/{admin,admin-console,members,idp-tenancy,auth,tenant-admin,domain-settings,domain-grant-admin}.ts`, `apps/web/src/api/services/events/{emit,subscribers,types}.ts`, `apps/web/src/api/services/agents/{kit-unit,runs}.ts`, `packages/kit-mcp/src/unit.ts`, `packages/kit-core/src/org/internal/tenant-creation.ts`, `apps/web/src/api/queues/{jobs.ts,handlers/event-deliver.ts,handlers/tenant-purge.ts}`, the routes `admin`, `members`, `tenants`, `identity-events` and `auth/{dev-login,magic-link,oauth}`, `apps/web/src/api/auth/{dev-login,magic-link-sign-in,oauth-sign-in}.ts`, `apps/web/src/plugins/api/{emit,identity}.ts` (their import lines only), `packages/kit-testkit/src/unit.ts` and `packages/kit-testkit/src/fixtures/server-plugins.ts`.
- If the copy's `apps/web/src/api/services/events/app-handlers.ts` holds handlers, move each into the `eventHandlers` of the domain that owns it (its `defineDomain`), then delete the file. A delivery queued under the old `app:<name>` id when you deploy is logged and acknowledged, not run.
- `apps/web/scripts/seed.ts`: pass `units: serverUnits` to each `createTenantForUser` call.
- Copy-owned code that calls a function listed under "What changed" adds the list: `unitsOf(c)` in a route, `ctx.units` in a job handler, `kit.units` in a test or script. A test that builds a `JobContext` by hand adds `units: kit.units`; one that called `setTenantSuspended` with `runs: testRuns(env)` passes `platform: testPlatform(env), units: kit.units`.

## Conflicts to expect

- `packages/kit-core/src/admin/internal/admin.ts`, `members.ts` and `idp-tenancy.ts` → the copy's own edits around a suspension, a removal or a block → keep them and call `runTenantSuspendedHooks` / `runMembershipEndedHooks` at the place the kit's file does.
- `apps/web/src/api/services/events/app-handlers.ts` → the copy's own handlers → move them into a domain as above.
- Copy-owned callers of the changed functions → a compile error naming the missing `units` → pass the list as above.

## Verify

- `pnpm test api packages/kit-core/tests/api/units-hooks-order.test.ts packages/kit-sdk/tests/api/plugin-events.test.ts packages/kit-mcp/tests/api/mcp-oauth-admission.test.ts` passes: a suspension cancels the idle runs before its activity row and the status hooks, and removing or blocking a member revokes their MCP connections in the same transaction.
- `pnpm test config apps/web/tests/config/units-import-order.test.ts` passes.
- `pnpm gate` passes.
