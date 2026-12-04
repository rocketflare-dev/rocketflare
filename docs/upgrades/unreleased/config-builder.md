---
breaking: true
migrations: []
areas: [api, agents, ai, mcp, scripts, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The Worker's config is composed from one slice per kit package in `src/config.ts`, where an app's own vars now go, typed, in `appConfig`; kit code no longer imports `config.ts`.

- `apps/web/src/kit-config/` is new: `build.ts` (`configSlice(shape, refine?)`, `buildConfig({ slices, units })` → `{ schema, loadConfig }`, `ConfigOf<slices>`, `SliceConfig<slice>`, `ConfigError`, `ConfigSliceCollisionError`), `vars.ts` (the var helpers: `blankAsUnset`, `optionalString`, `optionalSecret`, `optionalEnum`, `optionalPositiveInt`, `optionalCap`, `optionalBoolean`, `csvKeys`, `csvList`), `core.ts` (`coreConfig({ APP_NAME, EMAIL_FROM })`, its four refinements, `CoreConfig`, `LOG_LEVELS`, `AppEnvName`, `OAuthProviderName` and the helpers `isProduction`, `isDevelopment`, `oauthRedirectUri`, `hasEmail`, `r2SigningCredentials`, `configuredOAuthProviders`, `hasOidc`, `isIdpManaged`, `isOidcOnly`) and `registry.ts` (`ConfigRegistry`, `AppConfig`).
- `services/ai/config.ts` (`aiConfig`, `AiSliceConfig`, `AiConfig`), `services/agents/config.ts` (`agentsConfig`, `AgentsSliceConfig`, `AgentsConfig`) and `services/mcp/config.ts` (`mcpConfig`, `McpSliceConfig`, `McpConfig`) hold those packages' keys: thirteen AI keys (the turn and token caps, the chat, knowledge and agent-tenant spend caps, reranking, chat history and tools, the three provider keys), seven agents keys (run caps, active runs, the interrupt timeout, transcript and audit retention and full args) and the six `MCP_*` keys.
- `src/config.ts` is the app's composition: `buildConfig({ slices: [coreConfig({…}), aiConfig, agentsConfig, mcpConfig, appConfig], units: sharedUnits })`, `ComposedConfig`, and re-exports of everything it exported before (`loadConfig`, `AppConfig`, `ConfigError`, `LOG_LEVELS`, the helpers), so tests and scripts keep `@/config`. `src/env.ts` registers `ComposedConfig` as `ConfigRegistry.config`.
- Validation is unchanged: the same keys, defaults, refinements, messages and memo (pinned by a golden over every key). Two differences: two slices declaring one key stop the app at load, and the issues of an env invalid in several packages' keys are listed slice by slice (core, ai, agents, mcp, the units') rather than in the old single schema's order.
- Kit code imports `AppConfig` from `kit-config/registry.ts` and the helpers from `kit-config/core.ts`. Where nothing carries a config yet it is handed the loader, `ConfigLoader` (`platform/host.ts`): `configMiddleware(kit.config)` and `requestLogger(kit.config)` are now factories; `stubToolContext(units, contracts, loadConfig)` and `buildInventory({ …, loadConfig })` (or `ctx`) take it; `ReplayApp.config` and `ToolEgressApp.config` are new and the entries pass `kit.config`. `kit.config` is `loadConfig` itself.
- Tests: `testStorage(env)` moved from `tests/mocks/bindings.ts` to `packages/kit-testkit/src/fixtures/platform.ts` (call it in a hook or a test); the test kit's helpers and the eval kit's `evalConfig` read the app's loader through the test app. Rationale: `docs/CONCEPTS.md` §3.

## How to apply

- Take the kit's `apps/web/src/kit-config/` (four files), `services/ai/config.ts`, `services/agents/config.ts` and `services/mcp/config.ts`.
- Rewrite `apps/web/src/config.ts` as the kit's composition. Then carry what the copy changed in its old `coreConfigSchema`: a key the kit does not have moves, with its schema and comment, into `appConfig` (`configSlice({ MY_KEY: z.string().min(1) })`, importing the var helpers from `./kit-config/vars`); a refinement the copy added becomes `appConfig`'s second argument, `(cfg, ctx) => { … }`; a changed `APP_NAME` or `EMAIL_FROM` default goes in the `coreConfig({ APP_NAME, EMAIL_FROM })` call; any other kit default the copy changed is an edit of the package slice that holds the key, recorded as a patch (`pnpm kit:own <package> patch`; `localEdits` on 0.x).
- Add the `ConfigRegistry` block to `apps/web/src/env.ts` as the kit's file has it.
- In every file under `apps/web/src/` (but `kit.ts`, `api/routes/**`, `units/**`, `plugins/api/index.ts` and the copy's domains), `apps/web/tests/{helpers,kit,mocks}/`, `apps/web/scripts/lib/` and `apps/evals/kit/`, replace an import from the app's `config.ts`: `AppConfig` from `kit-config/registry`, `ConfigError` from `kit-config/build`, the rest from `kit-config/core`.
- In `api/index.ts`, mount `requestLogger(kit.config)` and `configMiddleware(kit.config)`; in `kit.ts`, set `config: loadConfig`. A test of the copy's own that mounts the two middlewares passes `loadConfig` from `@/config`.
- A call of the copy's own to `stubToolContext` or `buildInventory` (without `ctx`) adds `loadConfig`; a script entry handing `runAgentReplay` or `toolEgressReport` its app adds `config: kit.config` (or `env => kit.config(env)`).
- Move a test's `testStorage` import to `../helpers/platform` and call it in a `beforeAll` or a test, not while the file loads.
- Take the kit's `packages/kit-core/tests/config/config-builder.test.ts`, `.claude/rules/kit/api.md`, `.claude/rules/kit/cloudflare.md`, `apps/web/src/api/middleware/CLAUDE.md`, the `CLAUDE.md` lines, `docs/ADAPTING.md`'s `[vars]` row and the `docs/CONCEPTS.md` §3 sentences.

## Conflicts to expect

- `apps/web/src/config.ts` → replaced whole → keep the copy's own keys and checks by moving them into `appConfig` as above, never into a kit slice.
- A kit file the copy edited near its config import → keep the edit and re-point the import line.
- A plugin needs nothing: it declares `config` on its shared half and reads `ctx.config` (`PluginConfig`, unchanged).

## Verify

- `pnpm --filter @rocketflare/web typecheck` passes: `AppConfig` has the copy's own keys with their types, and an unknown key is an error.
- `pnpm test config packages/kit-core/tests/config/config-builder.test.ts packages/kit-core/tests/config/env-schema.test.ts` passes.
- `grep -rln "from '@/config'" packages/kit-*/src` names no file: no package imports the app's `config.ts`.
- With one invalid var in `.dev.vars`, `pnpm dev` stops with the same `Invalid environment configuration` message as before.
- `pnpm gate` passes.
