---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A unit's kill switch is read once per request and unit, not once per `definePublic` call, so a read that crosses many units' public functions pays one statement per unit (#462, from a downstream report).

- kit-core's `db/internal/request-memo.ts` (new, kit-internal): `beginRequestMemo`, `rememberForRequest`, `forgetForRequest`, `shareRequestMemo`. The memo is a `WeakMap` entry on the request's own database client, so it ends with the request under both drivers; a client that began none remembers nothing, a rejected load is not kept, and parallel callers share one load.
- `databaseMiddleware` begins the memo on the handle it opens for each request.
- `isUnitOff` (every `definePublic` call, `requireUnitOn`, `publicCtx(c).requireOn`, the identity seam) remembers its answer under `unit-off:<tenantId>:<unitId>`; `forgetUnitSwitches(db, tenantId)` (kit-internal, `org/internal/domain-switch`) forgets an organisation's.
- A switch write forgets the organisation's switches: `setDomainSettings` on its own client, `updateDomainSettingsAs` on the request's after its transaction, committed or not. The request that turns a unit off sees it off.
- `withTenantScope` (`TENANT_SCOPE_MODE=enforce`) shares the request's memo with its transaction and clears it if the transaction rolls back.
- `unitsOff` and `tenantsWithUnitOff` still read every time.
- `@rocketflare/kit-sdk/db` adds `rememberForRequest` and `forgetForRequest` (new public exports), so a unit can remember its own per-request facts, keyed `<unitId>:<tenantId>:…`.

## How to apply

- Nothing to do: the switch is remembered for one request once the release is in. <!-- applies: info -->
- Where the app's own code writes `domain_settings` other than through `updateDomainSettingsAs` or `setDomainSettings` and then reads the switch in the same request, call `forgetUnitSwitches(db, tenantId)` after the write, or move the write to `setDomainSettings`. <!-- applies: grep apps/web/src/** (insert|update|delete)\(domainSettings\) -->
- Where the app wrapped its own request-scoped memo around `isUnitOff` (a kit-core edit `pnpm kit:verify` lists), drop it for the kit's. <!-- applies: edited packages/kit-core/src/org/internal/domain-switch.ts -->

## Conflicts to expect

- `packages/kit-core/src/http/middleware/database.ts` and `packages/kit-core/src/org/internal/domain-switch.ts`, in an app that made the same change by hand: take the kit's.

## Verify

- `pnpm test --kit kit-core config packages/kit-core/tests/config/request-memo.test.ts` passes.
- `pnpm gate` passes.
