---
breaking: false
migrations: []
areas: [api, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The test kit's fixtures, the seed's helpers, the eval kit, the Cloudflare platform builders and the plugin API's secrets take the narrowest database view or config slice they read instead of the app's whole types.

- Test kit (`tests/helpers/`): the auth factories (`createTestUser`, `createTestTenant`, `createTestTenantWithUser`, `linkUserToTenant`, `createTestSession`, `createTestApiKey`, `createTestGlobalAdmin`), `cleanDatabase` and the sweep lock take `KitDatabase`; `connectMcp`, `enableMcp`, `callMcpTool` and `seedOAuthClient` take `McpDatabase`; `runAgent` takes `AgentsDatabase`; the knowledge-facts seeds take `AiKnowledgeDatabase`. They answer the same row types as before, and `setupTestDatabase()` still hands out the app's `Database` (the pooled handle is generic over what its opener returns).
- Seed (`packages/kit-tools/src/seed/seed.ts`, `seed-features.ts`): the user, membership, group and flag helpers take `KitDatabase`.
- Eval kit (`apps/evals/kit/`): `useProvider`, `useRerank` and `useEmbeddings` take `AiInferenceDatabase` and `CoreConfig`; `tenantSpend` takes `AiSpendDatabase`.
- Cloudflare platform: `cloudflarePlatform`, `cloudflareStorage`, `cloudflareBucket` and `r2Signer` take `CoreConfig`; `cloudflareDatabaseEnv` and `cloudflareDatabase` take `DatabaseEnv` (what the driver seam reads).
- Plugin API: `sealSecret`, `openSecret`, `signState` and `verifyState` take `Pick<CoreConfig, 'OAUTH_ENCRYPTION_KEY'>` instead of `PluginConfig`.
- Every change only widens what a function accepts: the app's `Database`, a higher view, a transaction and the app's `AppConfig` all still pass. Unchanged, because they hand the app's whole type on to app or plugin code: `deliverEvents` (to every subscriber's `JobContext.db`), the seed's `runPluginSeedHooks` and `seedDemo` (to every unit's seed hook), the replay's model borrowing (to the app's platform builder) and `publicSiteClaims` (to each plugin's `publicSites`). Rationale: `.claude/rules/kit/database.md`, "Connection".

## How to apply

- A copy that calls these functions from its own code or tests needs nothing: its `Database`, `AppConfig`, `setupTestDatabase()` handle and transactions still fit every parameter.
- Take the kit's versions of `apps/web/tests/helpers/{auth,db,sweeps,mcp,oauth,agent-runs,knowledge-facts}.ts`, `apps/web/scripts/lib/{seed,seed-features}.ts`, `apps/evals/kit/{providers,spend}.ts`, `apps/web/src/platform/cloudflare/{platform,storage,database}.ts` and `packages/kit-sdk/src/secrets.ts`.
- Take the kit's `packages/kit-core/tests/config/kit-database.test.ts` and `packages/kit-platform-cloudflare/tests/config/cloudflare-database-url.test.ts`.
- Take the docs: `.claude/rules/kit/database.md` (the `Database` bullet under "Connection").

## Conflicts to expect

- A copy that edited one of these files (recorded in its 0.x `localEdits`; a 1.0 app records such an edit as a patch, `pnpm kit:own <package> patch`) → conflicts on its signature and import lines → keep the copy's edit and take the kit's parameter types; where the copy's code there hands the handle to a function of its own typed `Database`, keep that function on `Database` or wrap the call in `asAppDatabase(...)`, never a cast.
- A copy whose own test helper wraps a kit fixture and declares `db: Database` → nothing: the app's database still fits.

## Verify

- `pnpm typecheck` passes.
- `pnpm test config packages/kit-core/tests/config/kit-database.test.ts packages/kit-platform-cloudflare/tests/config/cloudflare-database-url.test.ts` passes.
- `pnpm gate` passes.
