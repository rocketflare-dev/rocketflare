---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Kit code now reaches Workers AI through the platform's `ai` and `converter` members instead of the `AI` binding, and the `AiEnv` type is gone.

- `cloudflarePlatform(env, config).ai` is the `AI` binding itself (`packages/kit-platform-cloudflare/src/ai.ts`, `cloudflareAi`), and `.converter` wraps its `toMarkdown` (`cloudflareConverter`). Both are `null` without the binding: no `[ai]` in the tomls, or local dev under `DEV_WORKERS_AI=off`.
- The resolver's order and errors are unchanged: agent assignment → tenant row → platform key → Workers AI → 503 `ai_not_configured` for chat; tenant row → Workers AI → `EMBEDDINGS_API_KEY` → 503 for embeddings; tenant row → Workers AI → none for rerank. A binary upload with no converter is still the 503 `conversion_not_configured`.
- Every function that took `env: AiEnv` takes `platform: Pick<Platform, 'ai'>` in the same position (`'ai' | 'converter'` for `ingestFile`, `convertAndIndexDocument`, `canConvert` and `convertToText`). It is required, and `ai` is `null` inside where there was no binding. Routes pass `platformOf(c)`, job handlers `ctx.platform`.
- `AiEnv`, `WorkersAiBinding` and `markdownConverterOf` are deleted from `services/ai/types.ts`. `AgentRunEnv` no longer has `AI`.
- `AgentContext` and `AgentToolContext` gain `platform` (`{ ai }`); an agent passes `ctx.platform` where it passed `ctx.env` to `ingestText` or a resolver. `executeRun`'s options and `ReplayOptions` take a required `platform`.
- The plugin API's signatures are unchanged. `ctx.env.AI` still works for a plugin's own model calls. `@testkit/unit` adds `RecordingModelRuntime` and `RecordingConverter`, neutral fakes of the two members.

## How to apply

- Take the kit's `apps/web/src/platform/cloudflare/{ai,platform}.ts`, `apps/web/src/plugins/api/{models,ai,chat,knowledge}.ts`, `apps/web/src/api/services/ai/`, `apps/web/src/api/services/agents/{definition,runtime,replay,inventory}.ts`, `apps/web/src/api/services/agents/tools/`, `apps/web/src/api/services/{home,knowledge/extract,knowledge/judge,mcp/tools,mcp/authorization,uploads/targets}.ts`, `packages/kit-agents/src/runtime/internal/agent-run-body.ts`, the handlers in `apps/web/src/api/queues/handlers/`, the routes `agents`, `agui`, `ai-agent-models`, `ai-config`, `ai-documents`, `chat`, `home`, `mcp`, `mcp-settings` and `oauth`, `apps/web/src/env.ts` and `apps/web/scripts/agent-replay.ts`.
- Wherever the copy's own code passes `c.env` (or `env`) to `resolveChat`, `resolveEmbeddings`, `resolveRerank`, `resolveDecisions`, `platformChat`, `readiness`, `ingestText`, `ingestFile`, `canConvert` or `convertToText`, pass `platformOf(c)` (import it from `api/middleware/platform`); in a job handler, `ctx.platform`; in an agent's `run`, `ctx.platform`.
- Replace an import of `AiEnv` with `Pick<Platform, 'ai'>` (`Platform` from `packages/kit-core/src/platform/types`) and read `platform.ai` where it read `env.AI`.
- A hand-built `AgentToolContext` adds `platform: testPlatform(env)` in a test (`packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`), or `platformOf(c)` in a route; a call to `executeRun` or `replayRun` adds `platform` to its options.

## Conflicts to expect

- `apps/web/src/api/services/agents/examples/{summarize-text,research-topic}.ts` → `ingestText(ctx.db, ctx.cfg, ctx.env, …)` became `ctx.platform` → keep the copy's edits and pass `ctx.platform`.
- A route the copy edited among those listed above → the resolver or ingest argument changed → keep the copy's edits and write `platformOf(c)`.
- A test of the copy's own that calls a resolver with `env` or builds an `AgentToolContext` → fails to compile → wrap the env in `testPlatform(env)` or add `platform: testPlatform(env)`.

## Verify

- `pnpm typecheck` passes and leaves `apps/web/worker-configuration.d.ts` unchanged.
- `pnpm test config packages/kit-platform-cloudflare/tests/config/platform-ai.test.ts` and `pnpm test api packages/kit-ai/tests/api/ai-resolve-order.test.ts` pass.
- With `DEV_WORKERS_AI=off` and no `ANTHROPIC_API_KEY`, `POST /api/chat/conversations` answers 503 `ai_not_configured`, as before.
- `pnpm gate` passes.
