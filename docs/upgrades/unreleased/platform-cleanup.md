---
breaking: false
migrations: []
areas: [api, shared, plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The public-site kill switch, the driver's pooled URL and the plugin API's last Cloudflare types now reach kit code through the platform or the type registry, and core no longer reads kit-ai tables.

- The kill switch is a platform member, `platform.publicSiteSwitches` (`PublicSiteSwitches`: `read(unitId)`, `write(unitId, value)`; `null` without `RATE_LIMIT_KV`), built in `platform/cloudflare/public-site-switches.ts`. The stored key (`public-site-switch:<id>`) and the value's form are unchanged, so a deployed cache keeps its keys. `readPublicSiteSwitch` / `bumpPublicSiteSwitch` take the capability; `runUnitToggledHooks` and the domain-settings write deps take `platform`. `publicSiteSwitchKey` is gone.
- `db/client.ts`'s `DatabaseEnv` names no binding: `HYPERDRIVE` became `poolerUrl?: string`, filled by `cloudflareDatabaseEnv(env, config)` from `HYPERDRIVE.connectionString`. The URL each driver opens is unchanged. A plugin's `workflowCtx(step, env, config, logger)` takes its platform and database from the app's `kit`, like every other entry point.
- The documents' visibility resource (`documentVisibility`, `visibleDocuments`, `visibleDocumentDomains`) moved from `services/access.ts` to `services/ai/document-visibility.ts`, on the kit AI unit's `visibilityResources`; `CORE_VISIBILITY_RESOURCES` is gone and `visibilityResources(units)` reads only the units. Home's spend part moved to `services/ai/home-spend.ts`, a `spend` home section on the same unit. Both answer exactly as before.
- Plugin API: an email handler's `message` and an upload target's deprecated `bucket` come through the type registry (`KitRegistry['emailMessage']`, `['objectBucket']`, registered in `src/env.ts` as `ForwardableEmailMessage` and `R2Bucket`), so in the app they are the identical types and a plugin compiles unchanged.
- The deprecated `AppBindings` alias in `api/types.ts` is deleted; the app's own `AppBindings` stays in `src/env.ts`.
- Readers that take the list their caller holds: `eventDefinitions(units)`, `eventDefinition(units, name)`, `isEventName(units, name)`, `bindableAgentsOpenTo(auth, agents, units, event)`; `tenantInventory` requires `publicFunctions` (the route passes `units/public-functions.json`). `RegistryPromptKey` and the event name types read `RegisteredUnits`.

## How to apply

- Take the kit's `platform/{types.ts,cloudflare/platform.ts,cloudflare/public-site-switches.ts,cloudflare/database.ts}`, `db/client.ts`, `units/app-units.ts`, `kit.ts`, `plugins/api/{index,email,uploads}.ts`, `env.ts`, `packages/shared/src/kit/registry.ts`, `api/services/{access,home,public-site-switch,domain-settings,domain-grant-admin,prompts}.ts`, `api/services/ai/{document-visibility,home-spend,home-sections,kit-unit}.ts`, `api/services/events/{registry,emit}.ts`, `api/services/agents/{inventory,run-actions}.ts`, `api/queues/handlers/event-deliver.ts`, `api/middleware/public-sites.ts` and `api/routes/{agents,domain-grants}.ts`.
- In the copy's own code: an import of `visibleDocuments` or `documentVisibility` from `services/access` comes from `services/ai/document-visibility`; `AppBindings` from `api/types` becomes `RegisteredBindings` (`@rocketflare/shared/kit/registry`) or `AppBindings` from `@/env`; a hand-built `DatabaseEnv` passes `poolerUrl` instead of `HYPERDRIVE`; a call to `eventDefinition`, `isEventName` or `bindableAgentsOpenTo` adds the units it holds.
- A copy that added a visibility resource to `CORE_VISIBILITY_RESOURCES` moves it to a domain's `visibilityResources`.

## Conflicts to expect

- `services/access.ts` → the copy's own resources in `CORE_VISIBILITY_RESOURCES` → move them to the owning domain's `visibilityResources`, take the kit's file.
- `services/home.ts` → a copy that changed the spend part → make the change in `services/ai/home-spend.ts`.
- `src/env.ts` → the copy's own `Cloudflare.Env` members → keep them, add the kit's `emailMessage` and `objectBucket` registry keys.

## Verify

- `pnpm typecheck` passes, `tests/config/bindings-registry.test.ts` included.
- `pnpm test api packages/kit-sdk/tests/api/public-sites.test.ts packages/kit-core/tests/api/domain-access.test.ts packages/kit-ai/tests/api/home-spend.test.ts packages/kit-core/tests/api/visibility-registry.test.ts` passes.
- Switching a domain with a cached public site off and on in Settings → Domains serves the site's pages freshly rendered after each switch.
