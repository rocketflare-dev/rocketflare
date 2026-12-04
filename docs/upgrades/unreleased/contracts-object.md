---
breaking: true
migrations: []
areas: [api, agents, ai, plugins, scripts, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The app's closed contract sets are one object, `kit.contracts`, carried on requests and contexts beside the units, and the jobs producer validates every send against it.

- `@rocketflare/shared/contracts` exports `contracts`, built once in `units.ts` by `buildKitContracts(CONTRACT_UNITS)` (`@rocketflare/shared/kit/contracts`: `buildKitContracts`, `KitContracts`, `KitContractsFrom<U>`, `KitContractsSlice<K>`). The five composers (`jobs`, `features`, `permissions`, `realtime`, `ai/agents`) destructure from it and keep every export name and path.
- `Platform.jobs` is a `ValidatedJobs` (`platform/types.ts`): `send` and `sendBatch` parse each envelope against `contracts.jobs.jobEnvelopeSchema` before anything is sent, forward the parsed value and return it; a batch is parsed whole, then sent in chunks of 100. `jobsWithContracts` and `platformWithContracts` (`platform/validated-jobs.ts`) apply it, `kit.platform` does so, and `cloudflarePlatform` now returns `Platform<JobsQueue>` (the raw transport). `buildJobEnvelope` only stamps; the ZodError for an unknown job now comes from the send, as before from `enqueueJob`.
- `kit.contracts`, `CoreHost.contracts`, `JobContext.contracts`, `TaskContext.contracts`, `JobsConsumerDeps.contracts` (the consumer's envelope schema), `AgentContext.contracts`, `AgentToolContext.contracts` and `PluginContext.contracts`. A request reads `contractsOf(c)`, set by `contractsMiddleware(kit.contracts)` in `api/index.ts`; a router mounted without it throws `ContractsNotMountedError`.
- The feature path takes the registry beside the units: `resolveFeatures(cfg, units, contracts, rows, subject)`, `tenantFeatures` / `newTenantFeatures(db, cfg, units, contracts, …)`, `listFeatureFlags` / `updateFeatureFlag(db, cfg, units, contracts, …)`, `setTenantOverride(db, contracts, key, …)`, `requireFeatureKey(contracts, key)`, `stubToolContext(units, contracts)`, `buildInventory({ agents, units, contracts })`, and every function that threads `units` into them (`memberAbility`, `runRequester`, `createTenantForUser`, `onNoTenant`, the sign-in services, `extractDocumentFacts`, `contextualizeDocument`, `IngestDeps`, `executeRun`, `AgentRunDeps`…). `listFeatureFlagRows` returns every row; a key nothing declares is inert in the evaluator.
- The seed, agent-replay and tool-egress scripts take `contracts` from their entry (`kit.contracts`); `SeedApp` also takes `exampleAgents` (the demo's schemas). `featureKey`, `seedFeatureSetter` and `applySeedFeatures` take `contracts` after `db`.
- Server-side kit code imports its types from `@rocketflare/shared/kit/<module>` — the same types the composers export.
- Tests: `testPlatform(env)` moved to `packages/kit-testkit/src/fixtures/platform.ts` and is `kit.platform` over the test env; `RecordingJobsQueue` validates (its constructor takes the job contracts; the testkit one defaults to the app's); `testHost.contracts` and `testContractsMiddleware` (`packages/kit-testkit/src/fixtures/entry-points.ts`).
- Plugins: unchanged. A context a plugin builds by hand without `contracts` still compiles, and the `@/plugins/api` wrappers supply the app's, as they do `platform` and `units`.

## How to apply

Take the kit's files for the items above. In app code that calls a changed function, pass `contractsOf(c)` on a request, `ctx.contracts` in a job, cron, email or agent handler, or `kit.contracts` in a script, in the position after `units`. Replace a value import of `FEATURE_KEYS`, `FEATURE_FLAGS`, `isFeatureName`, `AGENT_KEYS` or `jobEnvelopeSchema` in server code with the matching member of the contracts you were handed. A test importing `testPlatform` from `packages/kit-platform-cloudflare/src/testing/internal/bindings` imports it from `packages/kit-testkit/src/fixtures/platform`; a bare test router that authenticates mounts `testContractsMiddleware` beside `testUnitsMiddleware`; a test sending through a raw `env.JOBS_QUEUE` sends through `testPlatform(env).jobs`. A Rocketpod-style runtime that builds its own `Platform` returns `Platform<JobsQueue>` and lets the app's `platformWithContracts` wrap it.

## Conflicts to expect

Every caller of the feature functions and of `memberAbility` / `runRequester` / `createTenantForUser`, because a positional argument was added after `units`. Hand-built `JobContext`, `TaskContext` or `JobsConsumerDeps` literals in an app's own tests now need `contracts`. A local edit to `services/jobs.ts`'s `enqueueJob` conflicts: validation moved into the producer.

## Verify

`pnpm gate`. Send an unknown job type through `ctx.platform.jobs.send` in a test and expect a `ZodError` with nothing in `stubs(env).queue.messages`. `GET /api/features` answers the tenant's flags, and a cron tick and an agent run behave as before.
