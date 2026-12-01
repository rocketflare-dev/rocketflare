# AI services

The provider seam and everything that calls a model. Feature code (routes, agents) never imports an
SDK, never reads `ai_configs`, never decrypts a key — it asks `resolve.ts` for a client and calls it
through `agent-loop.ts`.

| File | Role |
|---|---|
| `types.ts` | `ChatClient { stream, complete, countTokens? }`, `EmbeddingsClient { embed, embedWithUsage?, dimension }` (`embedWithUsage` → `{ vectors, inputTokens \| null }`, the provider's count when it gives one), block-shaped `ChatMessage`/`ContentBlock`, `SystemPrompt` (`string \| { stable, volatile }`), `ChatDelta`, `RequestDefaults`. No binding type: the hosted models are the platform's (`platform.ai`, `ModelRuntime`; `platform.converter`, `DocumentConverter` — `src/platform/types.ts`), built from `AI` only in `src/platform/cloudflare/ai.ts`; every function here takes `platform: Pick<Platform, 'ai'>` (`'ai' \| 'converter'` where a file is converted), REQUIRED and null inside |
| `providers.ts` | `PROVIDERS` catalog — DATA only: `scopes` (an adapter exists), `needsApiKey/BaseUrl`, `supportsThinking/ServiceTier`, presets, `suggestedModels` by scope, `modelsFixed` (the list IS the catalog → the form offers it and no free text). `WORKERS_AI_TOOL_CHOICE_MODELS` lives here and is ONE list with two jobs: the Workers AI chat picker AND `client.ts`'s `workersAiSupportsToolChoice`. Re-derive it from `wrangler ai models list --json` + `wrangler ai models schema`, and price every addition in `@rocketflare/shared/ai/pricing` |
| `client.ts` | Adapters: `createChatClient` (`anthropic` / `anthropic_compatible` via `@anthropic-ai/sdk`; `openai` via the Responses API (`/responses`, `store: false`, reasoning items round-tripped as `reasoning` blocks; `responsesBody` / `toResponsesInput` / `fromResponsesUsage` — `input_tokens` includes cached AND cache-written tokens, made disjoint here); `openai_compatible` via `/chat/completions` fetch SSE; `workers_ai` via `platform.ai.run` — OpenAI-shaped inputs; answers arrive in EITHER `{ response, tool_calls }` or the OpenAI `{ choices: [{ message \| delta }] }` envelope depending on the model, both read by `readWorkersAiPart`. A forced tool is sent as `tool_choice` (OpenAI shape) for the models in `WORKERS_AI_TOOL_CHOICE_MODELS` — the list in `providers.ts` that the settings picker ALSO offers, so a choosable model is always a constrainable one. Older models named by a stored config have no `tool_choice`, and there a forced tool is `forcedToolInstruction` in the system prompt + `recoverForcedToolCall` when the model writes the arguments as a JSON object in prose, including the call envelopes models emit (`{type:'function',name,parameters}`, `arguments` as a JSON string, nested `function`) — unwrapped only when the object names the tool or declares itself a function call, and `stream()` with tools is one non-streamed call replayed as deltas unless `workersAiStreamsTools` — the SAME list — allows it; nothing documents a stream shape, so each entry was driven through a real two-turn tool loop. Streamed tool calls arrive as FRAGMENTS keyed by `index` and are reassembled by `ToolCallAssembler`. GLM (`glm-4.7-flash`, the default) sometimes writes its chat-template markup `<tool_call>name<arg_key>k</arg_key><arg_value>v</arg_value></tool_call>` and Workers AI passes it through unparsed, as the call's arguments or as the reply's text: `parseToolCallMarkup` reads it (a value opening with `[`/`{` is JSON, anything else stays a string) instead of leaving `{ _raw }`), `createEmbeddingsClient` (`openai*` `/embeddings`, `workers_ai` binding). Injects `service_tier` + `thinking`, `reconcileThinking`. **The body follows the MODEL's traits** (`@rocketflare/shared/ai/models` — `modelTraits`): thinking `enabled`+budget (Claude ≤ 4.5, every `anthropic_compatible` vendor), `adaptive` (4.6+), off = `disabled` / Sonnet 5.5's `between_tools` / no field (Opus 5.5, Fable — always think); `temperature` never sent to the Claude API (API version 2026-10-21 refuses it), and to a compatible vendor only where its model takes one; a forced tool on a model that refuses one (Opus/Sonnet 5.5, Fable 5.1) becomes `forcedToolText` in the system prompt + `tool_choice: auto`; `max_tokens` floored at `ADAPTIVE_THINKING_MIN_MAX_TOKENS` while a model thinks adaptively. Thinking / redacted_thinking blocks come back as opaque `reasoning` blocks and are sent back only to the provider that produced them. **Each refusal the traits could misjudge is recovered once and remembered for the client's life** (`AnthropicQuirks` / `ResponsesQuirks`): a refused `thinking` (Fireworks' gpt-oss: "Invalid reasoning effort: none"; a misread Claude id), a refused sampling value, a refused forced tool, a refused OpenAI effort (`none` → `low`); a replayed reasoning block the API rejects (signature / prefix check) is stripped for that one call. `fetch` is injectable |
| `client.ts` (workers_ai) | `ai.run` cannot be aborted → every call is raced against `WORKERS_AI_TIMEOUT_MS` (120 s) into a retryable `unavailable` `AiError`. Per-model schemas differ: null content is never sent, and a schema rejection (`5006`/`oneOf`, `isWorkersAiSchemaError`) retries ONCE with `flattenWorkersAiMessages` (system/user/assistant, string content, tool call + result as text) |
| `decisions/` | The `ctx.decide` engines behind ONE seam (`types.ts`: `DecisionClient { provider, method, ask(request, { model, signal }) }`). `typesafe.ts` = TypeSafe's System One API (Jev) over plain `fetch` — the request IS the shared `DecisionRequest`; status → `AiError` via `codeForStatus`; 429/529 retried twice in-call (`TYPESAFE_RETRY_DELAYS_MS`, `sleep` injectable); a noul's confidence is derived (`|2p − 1|`, the wire carries none); a missing answer throws rather than returning a partial set. `llm.ts` = the fallback: ONE forced `submit_judgments` call whose schema has a property per question (`p_yes`, an option map, `level_<i>`), normalised, confidence from the SAME shared formulas, `method: 'llm_self_report'` |
| `resolve.ts` | `resolveDecisions(…, { fallbackSystem, wrapChat?(client, { provider, billedToPlatform }) })` — tenant `scope='decisions'` row → `TYPESAFE_API_KEY` → the chat model on `agent-decide` (`source: 'fallback'`) → the chat 503; `decisionsClientFromRow` for the connection test. `readiness()` reports `decisions` with `source: 'fallback'` when only chat is ready. Also `resolveChat` / `resolveEmbeddings` / `readiness` — tenant default row → `platformChat(cfg, platform)` (`ANTHROPIC_API_KEY` → `workers_ai` + `WORKERS_AI_CHAT_MODEL` when `platform.ai`) → `AiNotConfiguredError` (503 `ai_not_configured`). The ONLY reader of `ai_configs` and the ONLY decrypt. Tests answer it through `overrideResolveChatForTests` / `overrideResolveDecisionsForTests` |
| `agent-loop.ts` | `cachedSystem`, `withRollingCacheBreakpoints`, `Tool` (zod schema + optional handler; no handler = terminal), `callStructuredTool` (forced tool, 1 retry; `StructuredOutputError.issues` = the zod issues or `{ reason, stopReason, text }` when there was no call), `runToolLoop` (**`admission` REQUIRED**: a `ToolLoopAdmission`, a class with a private field so a literal never type-checks, checked again at run time (`ToolLoopAdmission.is`) — none → `ToolLoopNotAdmittedError` (`tool_loop_unadmitted`) before anything is recorded or sent; its `admit(tools, key)` judges the loop's own tools before the first turn and `toolsToRun` hands back the handlers that run (audited, tightened); resumable: `onCheckpoint` BEFORE a turn's tools run and after, `resume` to continue, so `maxTurns`/usage are run-wide; **`journal`** (`ToolLoopJournal` → `ToolLoopRecord`, `key` default `tool-loop`) records each model turn (`toolLoopRequestHash` over transcript + tool names, `toolLoopSystemHash`; served when `accept` — default: same request hash; recorded `injected` steering re-applied, `beforeTurn` not re-asked) and each tool result by `toolCallId` as it settles, and serves them on a retry; `Tool.sideEffects` writes `started` first and a `started`-only record settles as `UNKNOWN_OUTCOME_RESULT` unless `Tool.durable`; the salvage is turn `SALVAGE_TURN` (0); served work emits no `onEvent` unless `reemitServed` (replay); `onStep` gets `served: true`; handlers receive `ToolCallInfo { toolCallId, idempotencyKey }`; `parseRecordedModelTurn` → null on a bad row, never a throw; `policy` — `maxTurns`/`maxToolCalls`/`maxConcurrentToolCalls` (default 4; cap 1 is sequential)/`maxDurationSeconds`/`repeatedFailureLimit` counted across attempts (active time in the checkpoint's `activeMs`, the rest from the transcript), then `onExhaustion`: `'final-answer'` forces ONE call to the single terminal tool (`salvaged: true`), `'fail'` throws `ToolLoopExhaustedError`; no policy = the old behaviour; `authorizeTool` refuses a call by rule BEFORE the gates are collected), `parseToolLoopCheckpoint` (storage → `ToolLoopCheckpoint` or **null**, never a throw), `runStreamingChat` (chat engine). **The HITL gate**: `Tool.requiresApproval` / `requiresApprovalWhen` / `approvalMessage` / `allowEdits` / `onReject`; `InterruptRequested` + `InterruptDeclinedError`; `approvals` / `onInterrupt` / `runApproved` / `beforeTurn` on `RunToolLoopOptions`; `stopReason: 'interrupt'`; `appendUserText` (never two consecutive user turns — Anthropic rejects them, and that is exactly what naive steering produces). The gate scans the WHOLE turn after the assistant message is pushed and before any handler runs, checkpoints, then raises; `resumePendingToolCalls` answers a parked checkpoint's trailing `tool_use` blocks through **the same** `executeToolUses`. `runHandler` rethrows `InterruptRequested` and ONLY that; `runStreamingChat` deliberately does not — chat has no host that can park a turn, so it drops every tool that declares a gate before the model sees the list. `ToolApproval.approvedCall` binds a go-ahead to the shown tool and arguments, once per attempt |
| `tools/` | One tool list for chat, agent runs and the MCP server. `buildAgentTools(ctx)` (`index.ts`) is the built-ins plus every plugin's `tools` (admitted by `admittedPluginTools`), UNFILTERED; callers ask `toolsFor(surface, ctx)` (`'chat' \| 'agents' \| 'mcp'`), which applies `offeredOn` (`surfaces.ts`: `Tool.surfaces`, and never a terminal or approval-gated tool on `mcp`). An app's own tool is appended in `buildAgentTools` — never import `searchChunks` into an agent — and keeps the same rules as a plugin's (`.claude/rules/tools.md`; an MCP client is a model outside the app). All bound to the caller's `AccessScope`, with `ctx.requester` (`ToolRequester`, declared in `../member-ability.ts`: `userId`, `role`, `isAdmin`, `groups`; absent with nobody behind the run), and all answering JSON. `search_knowledge`: hybrid `searchChunks`, WHOLE passages (≤ `PASSAGE_MAX_CHARS`) in a `RESPONSE_MAX_CHARS` budget, grouped by document with `passage`/`charOffset`; every answer carries `note` (nearest-neighbour, NOT a relevance filter), nothing indexed → `knowledgeBase` + `hint`, no embeddings → `{ error: 'knowledge_search_unavailable', hint }`; `buildAgentTools` also passes the union of the plugins' `knowledgeSources(scope)` (`pluginKnowledgeSources`) as `platformSources`, and those documents come back `platform: true` (get_document cannot open them). `get_document`: `{ offset, maxChars }` window; **the cap is the CALLER's** `AgentToolContext.maxDocumentChars` (`GET_DOCUMENT_MAX_CHARS` for a run, `CHAT_GET_DOCUMENT_MAX_CHARS` from `chat-turn.ts`); an over-ask is CLAMPED, never rejected. `list_documents`: indexed only, newest first; `listKnowledgeDocuments` feeds the others' dead ends. A hidden id is answered exactly like an unknown one. With the tenant's `knowledge-facts` flag (`ctx.features`, else read from the tenant): `lookup_facts { entity?, type?, key?, asOf? }` is the fourth tool and `search_knowledge` adds a `facts` block for the entities the query names (`services/knowledge/lookup.ts`); both descriptions carry the conflict rule — every side cited, never one picked silently |
| `tools/egress.ts` | The `egress` VALUE check: `readToolEgress(units)` calls each unit's `tools(ctx)` with `stubToolContext()` (every flag on, `can` always true, a database that throws) and reads `egress` / `readsContent` off the returned values — `as Tool` casts hide nothing. A unit is `{ kind, id, tools(ctx) }` (`installedToolUnits()`: `coreToolUnit` — whatever `buildAgentTools` returns that no other unit did — plus `pluginToolUnits()`); a builder that throws is `unreadable`, never guessed. `scripts/tool-egress.ts` prints it for `pnpm plugin check`; `tests/config/tool-egress.test.ts` unions it with every unit's static `defineTool` read (`unitToolDeclarations`) and FAILS a tool without an answer. `coreToolUnit` reads `assembleAgentTools` (the list unrefused) |
| `tools/egress-required.ts` | The runtime half: `refuseUnansweredEgress` throws `ToolEgressUnansweredError` (`tool_egress_unanswered`, the tools and their units) — `buildAgentTools` calls it on the whole list, so chat, agent runs (settled `failed`, never retried) and the MCP server refuse alike. `assembleAgentTools` is the same list unrefused, for readers that list tools (the egress check, the MCP settings listing) |
| `tools/governance.ts` | The autonomy tier (`suggest`/`approve`/`act`) and the trifecta (a `readsContent` tool + an egress tool with no approval, source rule `egressGuard` or acceptance `egressAccepted`, in one set — refused: `AgentTrifectaError` before a loop's first turn, `refuseChatTrifecta` in chat), computed from each tool's facts — one pure judge for the gate, the runtime and the inventory. `admitAgentTools` is what the runtime's `ctx.admission` (`ToolLoopAdmission`) runs: a loop above `meta.maxAutonomy` throws `AgentAutonomyExceededError` (run `failed`, `agent_autonomy_exceeded`); a set holding the trifecta throws `AgentTrifectaError`. Under an organisation's autonomy limit, `tightenTools` makes every write/egress tool ask a person (applied by the admission to the tools a loop runs and to the set it judges). `checkChatTools` runs in `toolsFor('chat')` |
| `tools/surface-limits.ts` | A unit's autonomy limit on chat and MCP (no agent, nobody to ask): `toolsFor('chat' \| 'mcp')` reads `unitAutonomyLimits` (only when the set holds an ungated write/egress tool) and `limitSurfaceTools` swaps each such tool's handler of a limited unit for a refusal — chat a JSON `autonomy_limited` result, MCP a 403 `autonomy_limited`. `unitOfTool` (`index.ts`) names the unit that built a tool |
| `tracing.ts` | `traceChatClient(client, trace, meta, tracer?)`: each `complete`/`stream` one `chat <model>` child of `trace` with usage (unchanged when tracing is off). The span machinery (`withAgentTrace`, `tracerFor`) is `api/observability/tracing.ts` |
| `budgets.ts` | The neutral half of budgets: `BudgetExceededError(scope, key, used, max)` (429 `ai_budget_exceeded`, any scope), `microcentsOf` / `usdOf` / `moneyOf` / `spendCapMessage`, and the kit chat's caps `assertChatBudget` (`CHAT_TENANT_DAILY_COST_USD`, then `CHAT_USER_DAILY_COST_USD`; neither set → no read). The run, agent and domain levels build on it in `../budgets.ts` and `../agents/budget.ts` |
| `egress-guard.ts` | The source rule on an egress tool (`Tool.egressGuard`) and the recorded acceptance (`Tool.egressAccepted`), pure: `judgeEgressCall` (no URL / credential in the URL / unsourced), `sourcedUrls` (the person's URLs + `url` values in successful results of listed tools that carry an acceptance, never the guarded tool's own), `transcriptCalls`, `urlCredentialProblem`. `runToolLoop` refuses a credential in `authorize` and gates an unsourced URL in `collectGates` (`onReject: 'tell_model'`); `runStreamingChat` answers `egress_refused` (`opts.egress` carries the window's provenance); `toolsFor('mcp')` refuses through `guardMcpEgress` |
| `errors.ts` | `AiError { code: auth \| rate_limit \| invalid_request \| unavailable \| unknown }`, `normalizeAiError`, `describeAiError`, `redactSecrets`, `AiNotConfiguredError` |
| `rerank.ts` | **The reranker seam**: `RerankFn = (query, documents) => Promise<RerankScore[]>` (best first, `score` in [0, 1]); `RerankClient` = a model + that fn + billed tokens. `createWorkersAiRerankClient` (`@cf/baai/bge-reranker-base` via `platform.ai.run({ query, contexts })` → `{ response: [{ id, score }] }`, raced against `withDeadline`), `createRerankClient` (Cohere-style `POST {base}/rerank`, dialect from the HOST — cohere `top_n` · voyage `top_k` · fireworks `return_documents: false`), `parseRerankResponse`, `toUnitScores` (a batch with any score outside [0, 1] is logits → sigmoid, so every reranker reads on one scale), `RerankError` (classified by status, never the vendor body), `applyRerank` (head of `RERANK_CANDIDATES`, `RERANK_TIMEOUT_MS`, NEVER throws: unchanged list + `reason`; span `rerank <model>`). Lifted from the global-search plugin |
| `usage.ts` | `recordUsage` → `ai_usage` (cost frozen from `@rocketflare/shared/ai/pricing` unless the caller passes one; `domain` default `core`), `tapUsage(client, cb)`, `summarizeUsage` (prices rows with no stored cost from the same table; `unpricedCalls` counts what has no price at all). Knowledge metering: `embedCounted` (provider tokens from `embedWithUsage`, else `estimateTokens`), `recordKnowledgeUsage` (`knowledge.embeddings` / `knowledge.rerank` / `knowledge.extraction` / `knowledge.context` rows; NEVER throws — logged and swallowed), `knowledgeSpendToday` + `knowledgeExtractionAllowed` (`KNOWLEDGE_TENANT_DAILY_COST_USD`, UTC day; only extraction and contextual prefixes pause), `secondsUntilNextUtcDay` (the pause). Budget reads, UTC day, priced rows: `tenantAgentSpendToday`, `agentSpendToday` (one agent's runs), `domainSpendToday` (`ai_usage.domain`), `chatSpendToday` (`CHAT_USAGE_FEATURES`, optionally one user) |
| `contextualize.ts` | Contextual prefixes (`knowledge-context` flag): `contextualizeDocument` — the `document.contextualize` job body (gates → one call per passage still without a context, prompt key `knowledge-context`, the document or its 48 000-char window as the STABLE system prompt so it caches, the passage as the user turn → `cleanContext` → re-embed with `storedEmbeddingInput` → write per window, guarded on the content hash and the passage text); `enqueueContextualize` (from `afterTextIndexed`, never throws); `enqueueContextualizeBackfill` (the route's) |
| `documents.ts` | The knowledge base as a PERSON acts on it — every rule behind `routes/ai-documents.ts`: `ingestDocumentText`, `listDocuments` (`{ items, total }`), `searchDocuments` (provenance stripped), `documentFacets`, `getDocument`, `readDocumentContent`, `listPassages`, `getDocumentCard`, `documentsHealthFor`, `requestReembed`, `requestContextualizeBackfill`, `deleteDocument`, `retryDocument`, `setDocumentVisibility`, `findVisibleDocument`. Each asserts its CASL action from `auth.ability` first (`assertCan`), then a RAW path id (`requireUuid`), then tenant AND `visibleDocuments` (hidden = the absent 404), then owner-or-`delete`/`manage Document`; effects are passed in (`defer` for activity, `realtime`, `jobs`, `storage`, `env`) |
| `configs.ts` | `ai_configs` as a person administers them — every rule behind `routes/ai-config.ts`: `toAiConfig` (`hasCredential`, never the key), `keepsStoredKey`, `listAiConfigs`, `aiProviderCatalog`, `aiReadinessFor` (`read AiConfig`), `testAiConfigAs`, `saveAiConfig` (the locked upsert transaction, key retention, default swap, the post-commit re-embed; `{ config, created }`), `deleteAiConfig` (`manage AiConfig`). `testAiConfigAs` applies the `ai-test` limit itself (`AI_CONFIG_TEST_RATE_LIMIT`, 10/min per client IP, 429 before the 403), from a REQUIRED `rateLimiter: RateLimiter \| null` and `clientIp` |
| `files.ts` | A stored file as a person reads or deletes it — every rule behind `routes/files.ts`: `openFile` (`read File`, tenant row, a `documents`-scope object inherits its document's visibility via `canReadOwningDocument`, 503 `storage_not_configured` only after the lookups; answers `FileDownload` — the inline/attachment choice and `embeddable` are decided HERE, `fileResponseHeaders`), `deleteFile` (409 `owned_by_document`, uploader or `delete File`, clears the caller's `avatarUrl`). R2 arrives as a `StorageService` or null |
| `connection-test.ts` | `testConfig` — 10-token completion / one embedding / one `noul` question (decisions) / two short documents reranked (rerank), same builders as the resolver, never throws a provider error |
| `deterministic-embedding.ts` | `deterministicEmbedding` (hashed bag of words, `EMBEDDING_DIM` wide, L2-normalised, never zero) + `DETERMINISTIC_EMBEDDING_MODEL = 'seed:deterministic'` — for `pnpm seed --demo` and the test `RecordingAi` stub ONLY; nothing on the request path imports it, so the Worker bundle never carries it (`grep -rn deterministic-embedding apps/web/src` must list only this file) |

Rules:

- **One resolve seam.** `resolveChat(db, cfg, platform, tenantId, { promptKey? })` / `resolveEmbeddings`
  / `resolveDecisions` are the ONLY readers of `ai_configs` / `agent_models` and the only decrypt;
  the platform tier is `platformChat(cfg, platform)` — never re-derive the chain in a route. Callers go
  through `agent-loop.ts` (`runStreamingChat`, `runToolLoop`, `callStructuredTool`). No client →
  `AiNotConfiguredError` thrown before any row is written or any stream opens. Tests hand in
  `FakeChatClient` through `overrideResolveChatForTests` / `overrideResolveDecisionsForTests`
  (tests only, reset by `tests/api-setup.ts` after each file) — not `vi.mock`
- **Credentials never leave the server.** Rows leave as `hasCredential`; every provider failure
  goes through `normalizeAiError` → `AiError { code }` with a `redactSecrets`'d message; the user
  sees `describeAiError(err)`, never the vendor body. Encrypt in the service
  (`saveAiConfig`, `configs.ts`) with `encrypt(key, requireEncryptionKey(cfg))` (`auth/oauth-encryption.ts`)
- **Per-tenant request defaults live in the adapter**, never at call sites. Thinking is OFF unless
  a config turns it on; `reconcileThinking` drops a BUDGET on forced tool choice and lifts
  `max_tokens`. What a MODEL accepts is `modelTraits(provider, model)`
  (`@rocketflare/shared/ai/models`) — never branch on a model id anywhere else; a new model is a
  row in the traits test.
- **Reasoning stays in the loop.** A `reasoning` block is replayed verbatim within a tool loop and
  kept in checkpoints, never written to chat history; editing an earlier assistant turn invalidates
  its signature, so transcripts are append-only.
- **`recordUsage(db, …)` on every model call**: `feature` is the prompt key, `agent:<key>`, or
  for the knowledge base `knowledge.embeddings` (ingest, re-embed, the query) / `knowledge.rerank`
  / `knowledge.extraction` (`KNOWLEDGE_USAGE_FEATURES`, written through `recordKnowledgeUsage` so a
  ledger failure never fails an ingest or a search; the search route hands its `defer`), cost
  filled from `@rocketflare/shared/ai/pricing` at write time (pass `costMicrocents` only to
  override; an unknown model stays null). Chat records after the stream, on the stream's client.
  An agent records nothing itself — the run's meter does (`../agents/CLAUDE.md`)
- **Trace every LLM call**: `withAgentTrace(name, { tracer, tenantId, userId, conversationId |
  runId, … }, trace => traceChatClient(client, trace, { provider }, tracer))`. Its span is ACTIVE
  (`observability/context.ts`), so tool spans (`runHandler`'s `traceToolCall` — never trace a tool
  yourself), `searchChunks`' `retrieval` span and `traceEmbed` batches nest with no extra
  parameter; `traceStep` nests anything else. Never add a `trace` parameter to a service. `tracer`
  is `withAuth`'s in a route, `ctx.tracer ?? noopTracer` in a job, and in a Workflow step
  `tracerFor(cfg, { store: databaseSpanStore(db) })`, flushed BEFORE the step's client closes.
  Attribute names only in `genai-attributes.ts`
- **Wrap, don't fork.** Tracing (`traceChatClient`) and usage (`tapUsage`) are client wrappers; a
  new cross-cutting concern is another wrapper, never a fork of the adapter.
- **Streaming (`chat-turn.ts` is the ONE implementation; `routes/chat.ts` and `routes/agui.ts` wrap
  it; a plugin's conversation is `streamChat` in `plugins/api/chat.ts`, over the same pieces —
  the tool events are `aguiToolEvents` in `agui.ts`, shared by both, so neither inlines them).**
  Resolve, authorise, validate and write anything that can fail as JSON BEFORE the stream opens — after the first frame a failure can only be a `RUN_ERROR`. Transport is hono's
  `stream(c, cb)` + `createAguiEncoder(c.req.header('Accept'))` — **never `streamSSE`** (its
  `writeSSE` adds an `event:` line and pins the content type; AG-UI frames are `data:` only);
  `encodeBinary` covers SSE and protobuf. Inside, `streamDatabase(c)` for every write, closed in
  `finally`; await every write and the tracer flush (no `defer` after the Response). A cancelled
  run emits NOTHING — neither `RUN_FINISHED` nor `RUN_ERROR` IS the signal
- Adding a provider: enum value in `@rocketflare/shared/ai/config` (append last) → `PROVIDERS` entry →
  adapter branch in `client.ts` → `ai-client.test.ts` case. Per-agent model assignment
  (`agent_models`) is `resolveChat`'s `promptKey` branch (`planChat` — shared with
  `routes/ai-agent-models.ts`).
- **Prompts are code**: a `CORE_PROMPT_REGISTRY` entry in `../prompts.ts` (title, description,
  `variables`, `defaultText`), read through `resolvePrompt(db, tenantId, key, vars)` — never a
  hard-coded string in a route or agent; no migration.
- **Evals drive the real code in-process**: `apps/evals` calls the chat route and the agent step
  bodies inside `withEvalScope` (marks traces `rocketflare.eval=true`). Nothing in the Worker
  enters that scope — never add a request flag for it. The judge is the `evals-judge` prompt; its
  spend is `ai_usage` feature `evals.judge`
- **Ingest**: `chunking.ts` (~800 tokens / 100 overlap, 4 chars per token; every chunk an EXACT
  slice `[charStart, charEnd)` of the stored text, every chunk begins and ends at a heading — whole sections that fit a window packed together, only a longer one cut inside — with the shared `headingPath`,
  GFM tables split between rows with `tableHeader` on the later chunks — bounded to a quarter of
  the window, so a wide header is cut, never repeated whole; `embeddingInput` prefixes the
  situating context (`chunks.context`, at most `SITUATING_CONTEXT_MAX_CHARS`) then path + header (at
  most `EMBEDDING_CONTEXT_MAX_CHARS`) to what is EMBEDDED, never to the stored text — and
  `indexDocument` carries a passage's context over a re-index of the SAME text (same hash, `seq`
  and text), never onto new text;
  line classification is a linear scan — never add a backtracking regex on the upload path; text is normalised —
  `normalizeDocumentText`, control chars + CRLF — before it is stored or chunked);
  `ingest.ts` — `ingestText(db, cfg, platform, input, { jobs })` and `ingestFile(db, cfg, platform, input, {
  jobs, storage })` (original to R2 as a `files` row scope `documents`, `fileId` on the document;
  `input.file` is a `Blob` to store, or a `StoredOriginal { key, size, read() }` the direct upload
  already put in R2 — then a dedupe or an unchanged hash deletes that object again).
  Text-like types index inline ≤ 50 chunks else a `document.index` job; PDF/Office/HTML enqueue
  `document.convert` (`convertAndIndexDocument`). `indexDocument` is shared with the handlers.
  Everything that can 503 (`resolveEmbeddings`, `canConvert`) runs BEFORE any write — for an
  upload, in the `documents` target's `prepare` (`services/ai/upload-target.ts`, carried on kit-ai's unit), before the URL is
  signed (503 `conversion_not_configured`);
  `ConversionFailedError` is the permanent case. Inline indexing is ONE `ingest document` span
  (`IngestDeps.tracer` — the route's `withAuth` tracer; under the active span when one exists), so
  its `traceEmbed` batches nest; the span's output is the outcome, never the row (it holds the text).
  A document records its `origin` (`upload`; `integration` from `@/plugins/api` `ingestDocument`)
  and an optional `reviewer_user_id` — the trust and the reviewer of the facts read from it (D43).
  `afterTextIndexed` is the one place `knowledge.extract` and `document.contextualize` are enqueued, and only when the text
  changed (never on `unchanged` or a dedupe); it reaches `../knowledge/enqueue` and `./contextualize` through a LAZY
  import, because `@/plugins/api` loads this file and the knowledge registry reads the plugin
  barrel (`tests/config/plugin-api-load-order.test.ts`)
- **Upkeep (`reindex.ts`)**: stale = an `indexed` document with text and a chunk whose
  `embedding_model` is distinct from `resolveEmbeddingsModel` (the resolved model WITHOUT a
  client or a decrypt — use it, never `resolveEmbeddings`, just to compare). `documentsHealth`,
  `reembedBatch` (`indexDocument(…, { markFailedOnError: false })` — a failed re-embed must not
  cost a document the lexical search it still has), `reembedAfterEmbeddingsChange` (called by
  `services/ai/configs.ts` after the commit, never throws — the config write stands without a queue)
  and `retryFailedDocument` (queue proved first, CAS `failed → pending`, reverted if the send
  throws)
- **Strip NULs before storing**: every stored text — `documents.content`, `chunks.text`, every
  `ai_spans` string — goes through `stripControlChars` / `stripControlCharsDeep`
  (`utils/core/text.ts`); Postgres refuses a NUL in `text` (22021) and `jsonb` (22P05), and
  converted PDFs carry them
- **An `externalId` makes ingest an upsert**: the same `(tenant, source, externalId)` updates the row
  in one `ON CONFLICT` (partial unique index), replaces its grants, rebuilds its chunks and drops a
  replaced R2 original; `deleteExternalDocument` is the delete. **`contentHash`** (sha-256 of the
  normalised, trimmed text, Web Crypto): an upsert with the same hash on an `indexed` row whose
  chunks are all of today's model is `mode: 'unchanged'` (metadata + grants only; no chunk delete,
  no embed); a plain ingest or text upload matching a tenant-wide, non-failed document of the same
  tenant + source returns it (`deduplicated: true`, the route's `200`) and stores nothing. Plugins reach both only through
  `@/plugins/api` (`ingestDocument`, `deleteIngestedDocument`)
- **Retrieval only through `searchChunks(db, cfg, env, scope, request)`** (`retrieval.ts`): dense
  `<=>` over the chunks whose `embeddingModel` is the query vector's (every leg, tenant and
  platform) + lexical over `chunks.search_vector` (generated, GIN) for ANY query word (`anyTermTsquery` — never `websearch_to_tsquery`, which ANDs
  filler words into zero hits) ranked by `ts_rank_cd`, RRF `k = 60`, then the top
  `RERANK_CANDIDATES` (config, default 20) fused candidates through the reranker `resolveRerank` picks, filtered by
  `RERANK_MIN_SCORE` when set, cut to `limit` (hits carry `rerankScore`, 0–1, or null). No reranker,
  < 2 candidates, `rerank: false`, a failure or a timeout = the fused order, and the retrieval span
  says which (`rocketflare.rerank.*`). **A document's TEXT only through `document-content.ts`** (`readDocumentWindow` /
  `listDocumentPassages` / `readDocumentCard`), which `get_document` and `GET
  /api/ai/documents/:id/{content,passages,card}` both call — never a second slice in JS, never a
  `select()` over `chunks` that could widen onto `embedding`
- **Reading takes an `AccessScope`, not a tenant id**: `searchChunks` and the three readers all take
  one (built at EXECUTE time for an agent run, from `requestedByUserId`), so a restricted document
  is absent from search, `get_document` and the viewer alike; `documentId` narrows the tenant
  predicate, never replaces it. `fullAccessScope(tenantId)` is for maintenance paths only. The dense
  half sets `hnsw.iterative_scan = relaxed_order` (`SET LOCAL`, in a transaction) WHEN a visibility
  predicate is in play — otherwise the index can exhaust its candidates and return nothing
- **Platform documents** (`platform-documents.ts`): `tenant_id` NULL, readable by every tenant.
  `ingestPlatformText` resolves `resolvePlatformEmbeddings(cfg, env)` (`EMBEDDINGS_API_KEY` →
  `[ai]` → null; never a tenant's row) BEFORE anything else, so no embedder means
  `PlatformEmbeddingsError` and nothing written. It embeds every chunk before its transaction
  opens, so a provider failure leaves the old revision, and it is a no-op for the same title, text
  and model. `prunePlatformText` deletes what a sync no longer has. Only `@/plugins/api` calls them
  (Job/Cron contexts). `searchChunks(…, { sources?, platformSources?, signal? })` reaches them by
  named source only, with a platform dense leg ranked by the PLATFORM query vector and limited to
  chunks embedded by that model. It shares one leg with the tenant corpus when both models
  match, else uses one leg per model (`fuseDenseLegs`). `searchKnowledgeChunks` adds provenance and
  `semantic`, and `lexicalFallback` turns a missing tenant embedder into keyword-only search.
  Without the new params `searchChunks` answers exactly as before
- `DELETE /api/ai/documents/:id` deletes the R2 original too (`deleteStoredFile`); `/api/files`
  refuses a `documents`-scope delete with 409 `owned_by_document`
