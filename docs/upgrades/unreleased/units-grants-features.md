---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Grants, deployment features, who may open a unit, the grantable units, Home's parts and the upload targets are now read from the app's `kit.units`, handed to each request as `unitsOf(c)`, and no kit unit is ever governed.

- `packages/kit-core/src/http/middleware/units.ts` (new): `unitsMiddleware(kit.units)`, mounted in `api/index.ts` right after `platformMiddleware`, sets the request's unit list, and `unitsOf(c)` reads it. A router mounted without it throws `UnitsNotMountedError` rather than answering an empty list. Tests that mount a bare router add `testUnitsMiddleware` from `packages/kit-testkit/src/fixtures/entry-points.ts`.
- `CoreUnit` (`api/units.ts`) gains `grants`, `access`, `dependsOn`, `deploymentFeatures`, `homeSections` and `uploadTargetHandlers`. `isGovernedUnit` is a type guard. Every plugin and domain unit still fits a `CoreUnit` list unchanged.
- The pure functions take the list as a REQUIRED argument: `buildAbility(ctx, units)`, `deploymentFeatures(cfg, units)` (now synchronous), `resolveFeatures(cfg, units, rows, subject)`, `grantableUnits(units)`, `assertGrantableUnit(units, domain)`, `setDomainGrant(db, tenantId, units, input)`, `unitAccessDefaults(units)`, `openDomainsFor(units, input)`, `unitSettingsView(db, tenantId, units)`, `listFeatureFlags(db, cfg, units)`, `updateFeatureFlag(db, cfg, units, …)`, `homeSummary(ctx, units)` and `uploadTargets(units)`. The deps objects gain `units`: `DomainGrantAdminScope`, `TenantAuthInput`, `FeatureFlagAdminScope` (the feature-flag admin), `ResolveMcpCallerInput`, `McpToolsInvocation`, and the inputs of `resolveMcpMember`, `rememberedConsent` and `decideConsent`.
- Every governed list filters out the kit's units: the grantable units, the access defaults, the settings view and `auth.domains`. A kit unit's `grants` run on the tenant role, never on a domain grant. `permissions/abilities.ts` and `permissions/features.ts` no longer import a unit list.
- Home's chat, agents and knowledge parts moved onto the kit units' `homeSections`: chat and knowledge to `services/ai/home-sections.ts` (kit-ai), agents to `createKitAgentsUnit(agents)`. `HomeContext` lost `agents`, and each part is answered by the first unit declaring it. `FEATURE_PARTS` is gone.
- The `avatars` and `uploads` targets are carried on kit-core's unit (`fileTarget` is exported from `services/uploads/targets.ts`), and `documents` moved to `services/ai/upload-target.ts` on kit-ai's unit. `CORE_TARGETS` is gone; a config test checks each core target is carried by exactly one kit unit. A plugin's or domain's `uploadTargets` is adapted as before, keyed by the unit's id.
- Where no unit list reaches yet (an agent run's requester and placement, a plugin context's `memberCan` and `features`, a kit job's feature check, the features a new organisation is seeded with, the testkit's `makeRequestCtx`), the caller hands the list in: each of those functions takes `units` (`units-readers.md`).
- Behaviour is unchanged: `tests/kit-only/units-grants-composition.test.ts` pins the grants, features, access defaults, Home parts and upload targets against a fixture generated before the change. Rationale and gaps: `docs/CONCEPTS.md` §15 and §20.

## How to apply

- Take the kit's new files: `packages/kit-core/src/http/middleware/units.ts`, `packages/kit-ai/src/chat/internal/home-sections.ts`, `packages/kit-ai/src/knowledge/documents/internal/upload-target.ts`, `packages/kit-core/tests/config/units-grants.test.ts` and `packages/kit-core/tests/api/kit-units-governance.test.ts`.
- Take the kit's versions of `packages/kit-core/src/units/units.ts`, `packages/kit-core/src/http/types.ts`, `apps/web/src/permissions/{abilities,features}.ts`, `packages/kit-core/src/http/middleware/auth.ts`, `apps/web/src/api/services/{domain-grants,domain-settings,domain-grant-admin,features,member-ability,home,admin-console}.ts`, `apps/web/src/api/services/uploads/{targets,service}.ts`, `apps/web/src/api/services/mcp/{caller,authorization}.ts`, the kit unit files (`api/kit-unit.ts`, `services/ai/kit-unit.ts`, `services/agents/kit-unit.ts`), the routes `home.ts`, `domain-grants.ts`, `admin.ts`, `mcp.ts` and `oauth.ts`, and `apps/web/tests/{helpers/entry-points.ts,kit/unit.ts,config/units-import-order.test.ts}`.
- `apps/web/src/api/index.ts`: add `app.use('*', unitsMiddleware(kit.units))` after the `platformMiddleware` line, and compute the Worker upload cap per request (`uploadTargets(unitsOf(c))`) instead of the import-time `LARGEST_UPLOAD_TARGET`.
- A copy's own upload target added to `CORE_TARGETS` moves into a unit: the copy's own domain's `uploadTargets`, or `uploadTargetHandlers` in `packages/kit-core/src/unit.ts` recorded as a local edit. A Home part added to `FEATURE_PARTS` moves into a unit's `homeSections` the same way.
- Copy-owned code calling one of the functions above passes the list: `unitsOf(c)` in a route or a service handed the request, `kit.units` in a test or a script entry. A test mounting its own router with `authMiddleware` adds `testUnitsMiddleware`.

## Conflicts to expect

- `packages/kit-core/src/files/upload-targets.ts` → the copy's own entries in `CORE_TARGETS` → move them into a unit as above, then take the kit's file.
- `packages/kit-core/src/home/home.ts` → the copy's own `FEATURE_PARTS` lines → move them into a unit's `homeSections`, then take the kit's file.
- `apps/web/src/api/index.ts` → the copy's own middleware lines → keep them and add only the lines above.
- A test calling `buildAbility(ctx)` or `uploadTargets()` → a compile error naming the call → pass `kit.units`.

## Verify

- `pnpm test config packages/kit-core/tests/config/units-grants.test.ts apps/web/tests/config/units-import-order.test.ts packages/kit-core/tests/config/units-dispatch.test.ts` passes.
- `pnpm test api packages/kit-core/tests/api/kit-units-governance.test.ts packages/kit-core/tests/api/domain-access.test.ts packages/kit-core/tests/api/home.test.ts packages/kit-core/tests/api/uploads.test.ts` passes.
- Under `pnpm dev`, Settings → Domains lists only the copy's plugins and domains, never a `kit:` unit.
- `pnpm gate` passes.
