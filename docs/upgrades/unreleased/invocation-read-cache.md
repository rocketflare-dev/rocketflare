---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The facts every invocation reads about its organisation (status, unit settings, feature flags, the AI resolution) are read once per invocation, a signed-in request sends no touch inside the hour, and a run's start reads in parallel.

- The request memo became the invocation cache: kit-platform-cloudflare's `cloudflareDatabase` begins it on every client it opens, so each request, queue message, cron tick, inbound email and Workflow step has its own; `databaseMiddleware` still begins it for another opener. Names unchanged.
- Cached, keyed `<tenantId>:kit:<fact>` (`invocationKey`): the tenant's status and name (kit-core `org/internal/tenant-status.ts`, new: `tenantStatusOf`, `tenantIsActive`, `forgetTenantStatus`), the unit settings (`storedDomainSettings`, read by `isUnitOff`, `unitsOff`, `unitPlacement`, `listDomainSettings`), `listFeatureFlagRows`, and kit-ai's `findDefaultConfig`, `findAgentModel`, `findChatConfigById` (`forgetAiResolution`).
- Every writer forgets: `setTenantSuspended`, `deleteTenant`, `updateTenant`, the IdP's rename and org sync; `setTenantOverride`, `clearTenantOverride`, `updateFeatureFlag` (everything); `saveAiConfig`, `deleteAiConfig`, `assignAgentModelAs`, `revertAgentModelAs`; `setDomainSettings`.
- The cookie session's one query primes the status, flags and settings it read; an API key's lookup primes the status. A signed-in request reading them again sends nothing.
- `touchSession`, `touchTenantAccess` and `touchApiKeyUsage` are sent only when the last use is past the hour (five minutes for a key): the session query now reads `tenants.last_accessed_at`, and `validateApiKey` returns `tenantLastAccessedAt`. The SQL throttle stays.
- The job consumer, the run start (`assertTenantActive`, `enqueueRun`, `enqueueRunBatch`), the run's execute step and `memberGrant` read the status through the cache; `memberGrant` no longer joins `tenants` and runs its six reads together.
- `enqueueRun` starts the status, unit, idempotency and active-run reads together and judges them in the old order; the budget chain's level reads and the tenant-wide ones run together too.
- `planChat` reads the assignment and the default config together.
- `@rocketflare/kit-sdk/db`: a unit's key is now documented `<tenantId>:<unitId>:…` (was `<unitId>:<tenantId>:…`); both still work.
- Test kit: `fixtures/statements` (new): `statementRecorder()` and `statementsOn()` count what a handle sends.
- `.claude/rules/kit/api.md` gains "Reads in an invocation" and loads for a domain's `server/`.

## How to apply

- Nothing to do for code that reads these facts through the kit: the cache comes with the release. <!-- applies: info -->
- Where the app's own code writes `tenants.status` or `tenants.name`, `feature_flags`, `tenant_feature_overrides`, `ai_configs` or `agent_models` other than through the kit's services, and reads the fact again in the same invocation, call the kit's forget after the write (`forgetTenantStatus`, `forgetForRequest(db, '')`, `forgetAiResolution`), or write through the service. <!-- applies: grep apps/web/src/** (insert|update|delete)\((tenants|featureFlags|tenantFeatureOverrides|aiConfigs|agentModels)\) -->
- Where the app's own `kit.database` opens its client with something other than `cloudflareDatabase`, call `beginRequestMemo(handle.db)` on it (`@rocketflare/kit-core/db/internal/request-memo`) so its jobs, crons and Workflow steps get the cache; requests get it from `databaseMiddleware` either way. <!-- applies: grep apps/web/src/kit.ts openDatabase\( -->
- A unit key of the old order (`<unitId>:<tenantId>:…`) keeps working; write new keys tenant first. <!-- applies: grep apps/web/src/** rememberForRequest -->

## Conflicts to expect

- `packages/kit-core/src/http/middleware/auth.ts`, `packages/kit-core/src/org/internal/domain-switch.ts` and `packages/kit-core/src/permissions/internal/member-ability.ts`, in an app that edited them: keep the app's change and take the kit's cache reads and forgets.

## Verify

- `pnpm test --kit kit-core api packages/kit-core/tests/api/invocation-read-cache.test.ts` passes.
- `pnpm gate` passes.
