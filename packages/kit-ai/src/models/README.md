# kit-ai: models (`models/`)

Part of `@rocketflare/kit-ai` (the package guide is `packages/kit-ai/README.md`). The provider seam:
which model a tenant gets and every adapter that calls one. Feature code (routes, agents) never
imports a provider SDK, never reads `ai_configs` and never decrypts a key: it asks
`internal/resolve.ts` for a client and calls it through the tool loop
(`tool-loop/agent-loop.ts`). The engines behind `ctx.decide` are the sibling folder `decisions/`,
resolved here.

## The modules

| File | What |
|---|---|
| `types.ts` | `ChatClient { stream, complete, countTokens? }`, `EmbeddingsClient { embed, embedWithUsage?, dimension }` (`embedWithUsage` → `{ vectors, inputTokens \| null }`, the provider's count when it gives one), block-shaped `ChatMessage` / `ContentBlock`, `SystemPrompt` (`string \| { stable, volatile }`), `ChatDelta`, `RequestDefaults`. No binding type: the hosted models are the platform's (`platform.ai`, `ModelRuntime`; `platform.converter`, `DocumentConverter`, in `packages/kit-core/src/platform/types.ts`), built from the `AI` binding only in `packages/kit-platform-cloudflare/src/ai.ts`. Every function here takes `platform: Pick<Platform, 'ai'>` (`'ai' \| 'converter'` where a file is converted), REQUIRED, with null members inside |
| `providers.ts` | the `PROVIDERS` catalogue, DATA only: `scopes` (an adapter exists), `needsApiKey` / `needsBaseUrl`, `supportsThinking` / `supportsServiceTier`, presets, `suggestedModels` by scope, `modelsFixed` (the list IS the catalogue, so the form offers it and no free text). `WORKERS_AI_TOOL_CHOICE_MODELS` lives here and is ONE list with two jobs: the Workers AI chat picker AND `internal/client.ts`'s `workersAiSupportsToolChoice`. Re-derive it from `wrangler ai models list --json` and `wrangler ai models schema`, and price every addition in `@rocketflare/kit-contracts/ai/pricing` |
| `internal/client.ts` | the adapters (below) |
| `internal/resolve.ts` | `resolveChat` / `resolveEmbeddings` / `resolveDecisions` / `readiness`, `platformChat`, `planChat`, the rerank resolution (below). The ONLY reader of `ai_configs` and `agent_models` and the ONLY decrypt. Tests answer it through `overrideResolveChatForTests` / `overrideResolveDecisionsForTests` |
| `internal/tracing.ts` | `traceChatClient(client, trace, meta, tracer?)`: each `complete` / `stream` is one `chat <model>` child of `trace`, with usage (unchanged when tracing is off). The span machinery (`withAgentTrace`, `tracerFor`) is kit-core's `packages/kit-core/src/observability/internal/tracing.ts` |
| `internal/errors.ts` | `AiError { code: auth \| rate_limit \| invalid_request \| unavailable \| unknown }`, `normalizeAiError`, `describeAiError`, `isRetryableAiError` (`rate_limit` / `unavailable`: the run step's retry rule, and what kit-sdk/ai exports to units with `AiError`), `redactSecrets`, `AiNotConfiguredError`. The Workers AI binding throws with no status: its `3040` (capacity, 429) and `3043` (internal error, 500) are read from the message into a status, so a run retries them; every other status-less failure stays `unknown`, terminal |
| `internal/images.ts` | image content blocks (`ImageBlock`): `guardImages`, which `createChatClient` wraps every adapter in, refuses a call's images before any request (`AiImageRefusedError`, an `AiError` `invalid_request` with a `reason`: type, bytes, `AI_IMAGE_MAX_BYTES`, `AI_IMAGE_MAX_TOTAL_BYTES`, count, role, URL, model via `ModelTraits.images`); `imageUrlOf` (the `data:` URI an adapter sends); `redactImages`, what `traceChatClient` records of one (type and size, never bytes or URL). A URL is handed to the provider, never fetched |
| `internal/rerank.ts` | the reranker seam (below) |
| `internal/deterministic-embedding.ts` | `deterministicEmbedding` (a hashed bag of words, `EMBEDDING_DIM` wide, L2-normalised, never zero) and `DETERMINISTIC_EMBEDDING_MODEL = 'seed:deterministic'`: for `pnpm seed --demo` and the tests' recording AI stub ONLY. Nothing on the request path imports it, so the Worker bundle never carries it |
| `internal/database.ts` | the inference context's database view |
| `usage-tap.ts` | `tapUsage(client, cb)`: the usage wrapper. It sits in inference (not spend) so no context imports a later one |
| `configs.ts` | `ai_configs` as a person administers them: every rule behind the app's `apps/web/src/api/routes/ai-config.ts`. `toAiConfig` (`hasCredential`, never the key), `keepsStoredKey`, `listAiConfigs`, `aiProviderCatalog`, `aiReadinessFor` (`read AiConfig`), `testAiConfigAs`, `saveAiConfig` (the locked upsert transaction, key retention, default swap, the re-embed after the commit; `{ config, created }`), `deleteAiConfig` (`manage AiConfig`). `testAiConfigAs` applies the `ai-test` limit itself (`AI_CONFIG_TEST_RATE_LIMIT`, 10 a minute per client IP, 429 before the 403), from a REQUIRED `rateLimiter: RateLimiter \| null` and `clientIp`. The re-embed after an embeddings change is not imported: the save and the delete take the app's `units` and call each one's `onEmbeddingsModelChanged` (`EmbeddingsModelChangeUnit`), which the knowledge unit implements, so inference imports no later context |
| `agent-models.ts` | per-prompt model assignment as a person administers it: every rule behind `apps/web/src/api/routes/ai-agent-models.ts`. `listAgentModelsAs` (`read AiConfig`; `effective` from `planChat`, the resolver's own plan), `assignAgentModelAs` (`manage AiConfig`; a pinned config is looked up in the auth context's tenant, else 404 `ai_config_not_found`), `revertAgentModelAs` (idempotent; an activity row only when a row went), `toAssignment` |
| `connection-test.ts` | `testConfig`: a 10-token completion, one embedding, one `noul` question (decisions) or two short documents reranked (rerank), built as the resolver builds them; never throws a provider error |
| `tables/` | `ai_configs` and `agent_models` |

## The adapters (`internal/client.ts`)

- `createChatClient`: `anthropic` and `anthropic_compatible` through `@anthropic-ai/sdk`; `openai`
  through the Responses API (`/responses`, `store: false`, reasoning items round-tripped as
  `reasoning` blocks; `responsesBody` / `toResponsesInput` / `fromResponsesUsage`: `input_tokens`
  includes cached AND cache-written tokens, made disjoint here); `openai_compatible` through
  `/chat/completions` with fetch SSE; `workers_ai` through `platform.ai.run`.
  `createEmbeddingsClient`: `openai*` `/embeddings`, or `workers_ai` through the binding. `fetch` is
  injectable.
- **Workers AI** takes OpenAI-shaped inputs; answers arrive in EITHER `{ response, tool_calls }` or
  the OpenAI `{ choices: [{ message | delta }] }` envelope depending on the model, both read by
  `readWorkersAiPart`. A forced tool is sent as `tool_choice` (OpenAI shape) for the models in
  `WORKERS_AI_TOOL_CHOICE_MODELS`, the list the settings picker also offers, so a choosable model is
  always a constrainable one. Older models named by a stored config have no `tool_choice`: there a
  forced tool is `forcedToolInstruction` in the system prompt plus `recoverForcedToolCall` when the
  model writes the arguments as a JSON object in prose, including the call envelopes models emit
  (`{type:'function',name,parameters}`, `arguments` as a JSON string, a nested `function`),
  unwrapped only when the object names the tool or declares itself a function call. `stream()`
  with tools is one non-streamed call replayed as deltas unless `workersAiStreamsTools` (the SAME
  list) allows it; nothing documents a stream shape, so each entry was driven through a real
  two-turn tool loop. Streamed tool calls arrive as FRAGMENTS keyed by `index` and are reassembled
  by `ToolCallAssembler`. GLM (`glm-4.7-flash`, the default) sometimes writes its chat-template
  markup `<tool_call>name<arg_key>k</arg_key><arg_value>v</arg_value></tool_call>`, which Workers
  AI passes through unparsed, as the call's arguments or as the reply's text: `parseToolCallMarkup`
  reads it (a value opening with `[` or `{` is JSON, anything else stays a string) instead of
  leaving `{ _raw }`.
- `ai.run` cannot be aborted, so every Workers AI call is raced against `WORKERS_AI_TIMEOUT_MS`
  (120 s) into a retryable `unavailable` `AiError`. Per-model schemas differ: null content is never
  sent, and a schema rejection (`5006` / `oneOf`, `isWorkersAiSchemaError`) retries ONCE with
  `flattenWorkersAiMessages` (system, user and assistant turns, string content, a tool call and its
  result as text).
- The adapter injects `service_tier` and `thinking`, and `reconcileThinking`. **The body follows the
  MODEL's traits** (`modelTraits` in `@rocketflare/kit-contracts/ai/internal/models`): thinking
  `enabled` with a budget (Claude 4.5 and earlier, every `anthropic_compatible` vendor), `adaptive`
  (4.6 and later), off is `disabled`, Sonnet 5.5's `between_tools`, or no field (Opus 5.5 and Fable,
  which always think). `temperature` is never sent to the Claude API (API version 2026-10-21
  refuses it), and to a compatible vendor only where its model takes one. A forced tool on a model
  that refuses one (Opus and Sonnet 5.5, Fable 5.1) becomes `forcedToolText` in the system prompt
  with `tool_choice: auto`. `max_tokens` is floored at `ADAPTIVE_THINKING_MIN_MAX_TOKENS` while a
  model thinks adaptively. Thinking and redacted-thinking blocks come back as opaque `reasoning`
  blocks and are sent back only to the provider that produced them.
- **Each refusal the traits could misjudge is recovered once and remembered for the client's life**
  (`AnthropicQuirks` / `ResponsesQuirks`): a refused `thinking` (a vendor's "Invalid reasoning
  effort: none", a misread Claude id), a refused sampling value, a refused forced tool, a refused
  OpenAI effort (`none` → `low`). A replayed reasoning block the API rejects (signature or prefix
  check) is stripped for that one call. An `openai_compatible` `/chat/completions` `complete()`
  that gets a 400 naming `temperature` (a reasoning model's "Unsupported value") retries that one
  call once without it.
- **Images** go out as each API spells them: Anthropic's `image` block (base64 or URL source),
  Chat Completions' `image_url` part, the Responses API's `input_image`, and Workers AI's
  `image_url` with a `data:` URI on `WORKERS_AI_VISION_MODELS` (`@rocketflare/kit-contracts/ai/internal/models`,
  re-derived from the catalog's `vision` property and each schema's `image_url` part). A user turn
  without one keeps its plain-text shape, and a Workers AI transcript with one is never flattened
  (the retry would drop it).

## Resolution (`internal/resolve.ts`)

- Chat: the tenant's default row → `platformChat(cfg, platform)` (`ANTHROPIC_API_KEY` with
  `platformChatModel(cfg)`, i.e. `AI_PLATFORM_CHAT_MODEL` else `DEFAULT_MODELS.anthropic`, which
  also seeds the catalogue's Anthropic `defaultModel`; else
  `workers_ai` with `WORKERS_AI_CHAT_MODEL` when `platform.ai` exists) → `AiNotConfiguredError`
  (503 `ai_not_configured`). Per-agent assignment (`agent_models`) is the `promptKey` branch
  (`planChat`, shared with `agent-models.ts`). While a cost cap applies (`costCapApplies`: a
  deployment daily cap, or `ResolveOptions.costCapped` for a unit's own), a platform-billed model
  the price table cannot cost is refused (`assertChatPriced`, 503 `ai_not_configured`, `reason:
  'unpriced_model'`); `assignAgentModelAs` refuses to pin one (`unpricedUnderCap`).
- Decisions: `resolveDecisions(…, { fallbackSystem, wrapChat?(client, { provider,
  billedToPlatform }) })`: the tenant's `scope='decisions'` row → `TYPESAFE_API_KEY` → the chat
  model on prompt `agent-decide` (`source: 'fallback'`) → the chat 503. `decisionsClientFromRow`
  serves the connection test. `readiness()` reports `decisions` with `source: 'fallback'` when only
  chat is ready.
- **The reranker seam** (`internal/rerank.ts`): `RerankFn = (query, documents) =>
  Promise<RerankScore[]>` (best first, `score` in [0, 1]); a `RerankClient` is a model, that
  function and billed tokens. `createWorkersAiRerankClient` (`@cf/baai/bge-reranker-base` through
  `platform.ai.run({ query, contexts })` → `{ response: [{ id, score }] }`, raced against
  `withDeadline`), `createRerankClient` (Cohere-style `POST {base}/rerank`, the dialect taken from
  the HOST: cohere `top_n`, voyage `top_k`, fireworks `return_documents: false`),
  `parseRerankResponse`, `toUnitScores` (a batch with any score outside [0, 1] is logits, so it goes
  through a sigmoid and every reranker reads on one scale), `RerankError` (classified by status,
  never the vendor body), `applyRerank` (the head of `RERANK_CANDIDATES`, `RERANK_TIMEOUT_MS`,
  NEVER throws: the unchanged list and a `reason`; span `rerank <model>`).

## Rules

- **One resolve seam.** `resolveChat(db, cfg, platform, tenantId, { promptKey? })`,
  `resolveEmbeddings` and `resolveDecisions` are the ONLY readers of `ai_configs` / `agent_models`
  and the only decrypt; the platform tier is `platformChat(cfg, platform)`. Never re-derive the
  chain in a route. No client means `AiNotConfiguredError`, thrown before any row is written or
  any stream opens. Tests hand in a fake chat client through `overrideResolveChatForTests` /
  `overrideResolveDecisionsForTests` (tests only, reset by `packages/kit-testkit/src/setup/api-setup.ts` after each
  file), not `vi.mock`.
- **Credentials never leave the server.** Rows leave as `hasCredential`; every provider failure
  goes through `normalizeAiError` to an `AiError { code }` with a `redactSecrets`'d message; the
  user sees `describeAiError(err)`, never the vendor body. Encrypt in the service
  (`saveAiConfig`) with `encrypt(key, requireEncryptionKey(cfg))`
  (`packages/kit-core/src/identity/providers/internal/oauth-encryption.ts`).
- **Per-tenant request defaults live in the adapter**, never at call sites. Thinking is OFF unless
  a config turns it on; `reconcileThinking` drops a BUDGET on a forced tool choice and lifts
  `max_tokens`. What a MODEL accepts is `modelTraits(provider, model)`: never branch on a model id
  anywhere else; a new model is a row in `packages/kit-contracts/tests/config/model-traits.test.ts`.
- **Reasoning stays in the loop.** A `reasoning` block is replayed verbatim within a tool loop and
  kept in checkpoints, never written to chat history; editing an earlier assistant turn
  invalidates its signature, so transcripts are append-only.
- **Wrap, don't fork.** Tracing (`traceChatClient`) and usage (`tapUsage`) are client wrappers; a
  new cross-cutting concern is another wrapper, never a fork of the adapter.
- **Adding a provider:** an enum value in `@rocketflare/kit-contracts/ai/config` (appended last) →
  a `PROVIDERS` entry → an adapter branch in `internal/client.ts` → a case in
  `packages/kit-ai/tests/config/ai-client.test.ts`.

## Tests

Under `packages/kit-ai/tests/config/`: `ai-client.test.ts`, `image-blocks.test.ts`,
`rerank.test.ts` and `decisions.test.ts`. Also `packages/kit-ai/tests/api/agent-models.test.ts`, and
the model traits in `packages/kit-contracts/tests/config/model-traits.test.ts`. In an app they run
in the gate once the app edits kit-ai, else when asked:
`TEST_KIT_PACKAGES=kit-ai pnpm test config packages/kit-ai/tests/config/ai-client.test.ts`.
