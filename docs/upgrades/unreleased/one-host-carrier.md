---
breaking: true
migrations: []
areas: [api, plugins, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Kit functions that read both the app's units and its contracts take them as one `host` parameter, and routes hand it on with `hostOf(c)`.

- `HostSlice<K>` (`packages/kit-core/src/platform/host.ts`): `{ units, contracts }`, the contracts narrowed to the parts `K` names and always their `units`. It holds nothing per invocation. `kit`, `hostOf(c)`, `JobContext`, `TaskContext`, `PluginContext`, `MagicLinkDeps`, `CreateTenantForUserInput`, `AgentRunDeps` and every other object carrying `units` and `contracts` fit it as they stand.
- `hostOf(c)` (`packages/kit-core/src/http/middleware/host.ts`, new): the request's `unitsOf(c)` and `contractsOf(c)` as one value; it throws as either does on a router mounted without its middleware. `unitsOf(c)` and `contractsOf(c)` stay for a function reading one of the two.
- The changed calls, old → new:
  - `resolveFeatures(cfg, units, contracts, rows, subject)` → `resolveFeatures(cfg, host, rows, subject)`
  - `tenantFeatures(db, cfg, units, contracts, tenantId)` → `tenantFeatures(db, cfg, host, tenantId)`
  - `newTenantFeatures(db, cfg, units, contracts, tenantId)` → `newTenantFeatures(db, cfg, host, tenantId)`
  - `listFeatureFlags(db, cfg, units, contracts)` → `listFeatureFlags(db, cfg, host)`
  - `updateFeatureFlag(db, cfg, units, contracts, key, patch, userId)` → `updateFeatureFlag(db, cfg, host, key, patch, userId)`
  - `memberAbility(db, cfg, units, contracts, tenantId, userId)` → `memberAbility(db, cfg, host, tenantId, userId)`
  - `requesterCan(db, cfg, units, contracts, tenantId, userId)` → `requesterCan(db, cfg, host, tenantId, userId)`
  - `runRequester(db, cfg, units, contracts, tenantId, userId)` → `runRequester(db, cfg, host, tenantId, userId)`
  - `admitUser(db, cfg, input, logger, units, contracts)` → `admitUser(db, cfg, input, logger, host)`
  - `onNoTenant(db, cfg, user, logger, units, contracts)` → `onNoTenant(db, cfg, user, logger, host)`
  - `reconcileIdpClaims(db, user, claims, logger, units, contracts, cfg, realtime?)` → `reconcileIdpClaims(db, user, claims, logger, host, cfg, realtime?)`
  - `afterTextIndexed(db, cfg, jobs, units, contracts, document)` → `afterTextIndexed(db, cfg, jobs, host, document)`
  - `enqueueContextualize(db, cfg, jobs, units, contracts, input)` → `enqueueContextualize(db, cfg, jobs, host, input)`
  - `enqueueKnowledgeExtraction(db, cfg, jobs, units, contracts, input)` → `enqueueKnowledgeExtraction(db, cfg, jobs, host, input)`
  - `contextualizeDocument(db, cfg, platform, units, contracts, input, deps?)` → `contextualizeDocument(db, cfg, platform, host, input, deps?)`
  - `extractDocumentFacts(db, cfg, platform, units, contracts, input, deps?)` → `extractDocumentFacts(db, cfg, platform, host, input, deps?)`
  - `stubToolContext(units, contracts, loadConfig)` → `stubToolContext(host, loadConfig)`
  - their private helpers `runContextualize` and `runExtraction` likewise.
- The kit's routes and the `@/plugins/api` wrappers build their deps with `...hostOf(c)` in place of `units: unitsOf(c), contracts: contractsOf(c)`. No deps object, context or plugin-facing signature changed, and no response, status or row differs.

## How to apply

Take the kit's files for the items above, then move each call in the copy's own code to the new form. Pass the object that already carries both lists: `kit` in a script or test, `ctx` in a job, cron, email or plugin handler, the deps object in a service that was handed one, and `hostOf(c)` in a route (import it from `api/middleware/host`). Where the two came from separate variables, pass `{ units, contracts }`. In an object literal a route builds, replace `units: unitsOf(c), contracts: contractsOf(c)` with `...hostOf(c)`. Leave a call that passes `unitsOf(c)` or `contractsOf(c)` alone to a function reading only that one. The edit is positional and mechanical; the compiler names every call left in the old form (`Expected N arguments`).

## Conflicts to expect

The copy's own routes and services calling the functions above, its tests calling `runRequester`, `tenantFeatures`, `admitUser`, `reconcileIdpClaims`, `contextualizeDocument`, `extractDocumentFacts` or `stubToolContext` with `kit.units, kit.contracts` or `testHost.units, testHost.contracts`, and any local edit to `services/features.ts`, `services/member-ability.ts`, `services/auth.ts`, `services/idp-tenancy.ts`, `permissions/features.ts`, `api/middleware/auth.ts`, the sign-in services under `api/auth/`, the route files that build sign-in, admin and MCP deps, `services/ai/ingest.ts`, `services/ai/contextualize.ts`, `services/ai/tools/egress.ts`, `services/knowledge/enqueue.ts`, `services/knowledge/extract.ts` or the `document.*` and `knowledge.extract` job handlers.

## Verify

`pnpm gate`. Sign in by magic link and get a session; sign up and get a new organisation; `GET /api/features` answers the same flags as before for an owner and a member; a global admin lists and updates a feature flag in the admin console; with `knowledge-context` or `knowledge-facts` on and a model configured, an uploaded document still queues `document.contextualize` or `knowledge.extract` once indexed.
