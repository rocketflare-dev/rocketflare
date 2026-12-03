# @rocketflare/kit-ai

Models and the tool loop, prompts and decisions, AI spend, the knowledge base (documents,
retrieval, facts) and chat. Every model call the kit makes goes through this package: it resolves
which model a tenant gets, wraps the call with tracing and the usage ledger, and runs the loop
that lets a model call tools.

**Not here:** durable agent runs, asks, run budgets and the audit record (`kit-agents`, which builds
on this package); the MCP server (`kit-mcp`); the tracer and the span store (`kit-core`'s
`observability/`; this package only wraps a client with it); stored bytes and uploads in general
(`kit-core`'s `files/`; `knowledge/documents/` makes documents from files). How the AI features work
and their known gaps: `docs/CONCEPTS.md` §9.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-core`.

Imported by: `@rocketflare/kit-agents`, `@rocketflare/kit-mcp`,
`@rocketflare/kit-platform-cloudflare`, `@rocketflare/kit-sdk`.

The app imports it too: `apps/web/src/kit.ts` lists its unit, `apps/web/src/config.ts` composes its
config slice, and the app's AI routes (`apps/web/src/api/routes/chat.ts`, `ai-*.ts`, `knowledge.ts`,
`files.ts`) call its entry points.

The kit packages are ordered kit-contracts, kit-core, kit-ai, kit-agents, kit-mcp,
kit-platform-cloudflare, kit-ui, kit-sdk, kit-cli. A package imports only packages earlier in that
order, and never the app.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the standard files: unit, config, schema, relations, the database view |
| `internal/` | the package's database view (`internal/database.ts`), which every context's own view builds up to |
| `spend/` | the usage ledger, the budget engine, the token estimate (context: spend) |
| `models/` | which model a tenant gets: providers, resolution, the client adapters and what wraps a call; chat, embedding and rerank models (context: inference) |
| `prompts/` | the prompt registry, its overrides and who may read a prompt (context: inference) |
| `decisions/` | the decision engines behind `ctx.decide`: TypeSafe’s Jev and the chat-model fallback (context: inference) |
| `tool-loop/` | the loop that calls tools, and what it checks before each call: the tool context, egress, autonomy tiers and limits, surfaces (context: inference). The tools themselves live with what they serve (knowledge/tools/, a domain, a plugin) |
| `knowledge/` | the knowledge base: retrieval, the Home part, the context database view (context: knowledge) |
| `knowledge/documents/` | documents: ingest, conversion, chunking, contextual prefixes, indexing jobs, reading, visibility, uploads |
| `knowledge/facts/` | knowledge facts: extraction, entities, state, review, reads |
| `knowledge/tools/` | the built-in agent tools: search, list and read documents, look up facts |
| `chat/` | chat: the turn, history, compaction, stats, conversations, the AG-UI transport and endpoint (context: conversation) |

Inside a folder, `internal/` holds its kit-internal modules and `tables/` its tables, one file per
table.

## Public, kit-internal and private

Every module has one of three tiers, and its path shows which:

- **Public:** listed in `package.json` `exports` and not under an `internal/` folder. An app, a
  domain or a plugin imports it by name, `@rocketflare/kit-ai/<subpath>`
  (`@rocketflare/kit-ai/tool-loop/agent-loop`). The kit records every public name and its
  signature, and changes one only through a deprecation.
- **Kit-internal:** listed in `exports` under an `internal/` folder
  (`@rocketflare/kit-ai/models/internal/resolve`). Another kit package may import it; an app or a
  plugin never does.
- **Private:** not listed in `exports`, so it does not resolve by name at all. Only this package's
  own files import it, by a relative path.

An app or a plugin imports public subpaths only. An import containing `/internal/` is wrong outside
the kit, and an import of a private module does not resolve. A domain or a plugin usually reaches
AI through `kit-sdk` (`ctx.ai`, `ctx.knowledge`, the chat stream) rather than importing this package.

## How it works

**Four contexts, lowest first: spend, inference, knowledge, conversation.** Each folder belongs to
one (the Folders table says which; the root `config.ts` is spend's, and `unit.ts`, `schema.ts`,
`relations.ts` and `internal/` are conversation's, because they assemble the whole package). A file
may import its own context and earlier ones, never a later one, and the kit checks it. Pieces were
moved down to keep it so: `spend/tokens.ts` (`CHARS_PER_TOKEN`, `estimateTokens`),
`models/usage-tap.ts` and `tool-loop/internal/context.ts`. The one crossing left is
`models/configs.ts` enqueueing the re-embed in `knowledge/documents/reindex.ts` before a config save
answers.

Each context has its own database view (`<folder>/internal/database.ts`), so a module's type says
which tables it may read.

The detailed guides, one per area with more to say than fits here:

- `src/models/README.md`: the adapters, resolution, the reranker, errors, the provider catalogue.
- `src/tool-loop/README.md`: the tool loop, the approval gate, egress and governance checks.
- `src/knowledge/README.md`: documents, ingest, retrieval, upkeep, platform documents, the tools.
- `src/knowledge/facts/README.md`: knowledge facts.

The smaller areas:

| File | What |
|---|---|
| `spend/usage.ts` | `recordUsage` → `ai_usage` (cost frozen from `@rocketflare/kit-contracts/ai/pricing` unless the caller passes one; `domain` defaults to `core`), `summarizeUsage` (prices rows with no stored cost from the same table; `unpricedCalls` counts what has no price at all) and `usageSummaryAs`, its entry for a person (`manage AiConfig` first, then 400 `invalid_range`). Knowledge metering: `embedCounted` (any `CountedEmbedder`; provider tokens from `embedWithUsage`, else `estimateTokens`), `recordKnowledgeUsage` (`knowledge.embeddings`, `knowledge.rerank`, `knowledge.extraction`, `knowledge.context` rows; NEVER throws: logged and swallowed), `knowledgeSpendToday` and `knowledgeExtractionAllowed` (`KNOWLEDGE_TENANT_DAILY_COST_USD`, UTC day; only extraction and contextual prefixes pause), `secondsUntilNextUtcDay`. Budget reads, UTC day, priced rows: `tenantAgentSpendToday`, `runsSpendToday` (the runs a subquery names: kit-agents' `agentSpendToday`), `domainSpendToday` (`ai_usage.domain`), `chatSpendToday` (`CHAT_USAGE_FEATURES`, optionally one person) |
| `spend/internal/budgets.ts` | the neutral half of budgets: `BudgetExceededError(scope, key, used, max)` (429 `ai_budget_exceeded`, any scope), `microcentsOf` / `usdOf` / `moneyOf` / `spendCapMessage`, and the kit chat's caps, `assertChatBudget` (`CHAT_TENANT_DAILY_COST_USD`, then `CHAT_USER_DAILY_COST_USD`; neither set means no read). The run, agent and domain levels build on it in kit-agents' `budgets/` |
| `spend/tokens.ts` · `spend/home-spend.ts` | the token estimate · the spend part of Home: the last days of AI spend against each configured daily budget, admin-level only |
| `prompts/internal/registry.ts` | the prompt registry and overrides: `promptRegistry(units)`, `CORE_PROMPT_REGISTRY` (the kit's own: chat, compaction, decisions, knowledge, the eval judge), `resolvePrompt`, the only runtime read |
| `prompts/prompt-admin.ts` | the registry as a person reads and overrides it: every rule behind `apps/web/src/api/routes/ai-prompts.ts`. `listPromptsAs`, `getPromptAs` (`read Prompt`, then `canSeePrompt`: hidden is the unknown-key 404), `overridePromptAs`, `revertPromptAs` (`manage Prompt`; 400 `invalid_visibility` for `groups` on a core prompt; the unit's placement stamps a first save), `requirePromptKey` (404 `prompt_not_found`, called AFTER the ability). Activity rows go through the caller's `defer` |
| `prompts/prompt-visibility.ts` | who may READ a prompt, the one rule both prompt routes share |
| `decisions/` | the `ctx.decide` engines behind ONE seam (`types.ts`: `DecisionClient { provider, method, ask(request, { model, signal }) }`). `typesafe.ts` is TypeSafe's System One API (Jev) over plain `fetch`: the request IS the shared `DecisionRequest`; a status maps to an `AiError` through `codeForStatus`; 429 and 529 are retried twice in the call (`TYPESAFE_RETRY_DELAYS_MS`, `sleep` injectable); a noul's confidence is derived (`\|2p − 1\|`; the wire carries none); a missing answer throws rather than returning a partial set. `llm.ts` is the fallback: ONE forced `submit_judgments` call whose schema has a property per question (`p_yes`, an option map, `level_<i>`), normalised, with confidence from the SAME shared formulas, `method: 'llm_self_report'`. Resolution is `models/internal/resolve.ts`'s `resolveDecisions` |
| `chat/chat-turn.ts` | ONE implementation of a streamed chat turn, in AG-UI (rules below) |
| `chat/agui-router.ts` | `POST /api/agui/run`, the AG-UI protocol endpoint the app mounts: it reconciles the input against the stored conversation and calls the same turn |
| `chat/internal/agui.ts` | the AG-UI transport and the pure pieces the encoder does not cover; `aguiToolEvents`, shared by both chat paths |
| `chat/conversations.ts` | the kit chat's conversations as their owner acts on them: every rule behind `apps/web/src/api/routes/chat.ts` but the stream. `listConversationsAs` (`{ items, total }`), `createConversationAs` (`create Conversation`, then `resolveChat`, the 503 before any row, then the row and its activity through `defer`), `getConversationAs`, `conversationStatsAs` / `compactConversationAs` (`read Conversation` AND `manage AiConfig`; compact is 409 `nothing_to_compact` or a forced `chat.compact` job on the REQUIRED `jobs`), `deleteConversationAs`, `conversationForTurnAs` (`update Conversation`: the row `prepareChatTurn` is handed). Each asserts first, then `requireUuid`, then the tenant AND owner read (another member's thread is the 404, an admin's view included). `toConversation` / `toMessage` |
| `chat/chat-history.ts` · `chat-compact.ts` · `chat-stats.ts` · `home-sections.ts` | how much of a thread a turn replays (`CHAT_HISTORY_MAX_CHARS`) · the `chat.compact` job, folding what no longer fits into a rolling summary · the chat inspector's derived figures · kit-ai's parts of Home (chat readiness, the knowledge base, spend) |
| `unit.ts` | kit-ai's unit: the document, chat and knowledge job handlers, what happens to a document whose job is dropped, the `documents` upload target, documents as a restrictable resource, and the chat, knowledge and spend parts of Home |

## Where a new thing goes

- **A new model provider:** an enum value in `@rocketflare/kit-contracts/ai/config` (appended
  last), a `PROVIDERS` entry in `models/providers.ts`, an adapter branch in
  `models/internal/client.ts`, a case in `apps/web/tests/config/ai-client.test.ts`.
- **A new model:** a row in `apps/web/tests/config/model-traits.test.ts` and its traits in
  `@rocketflare/kit-contracts/ai/internal/models`; never branch on a model id anywhere else.
- **A new tool:** not here. A tool lives with what it serves: a domain's or a plugin's `tools`
  (`.claude/rules/kit/tools.md`). Only the kit's own knowledge tools are in `knowledge/tools/`.
- **A new prompt:** the kit's own is a `CORE_PROMPT_REGISTRY` entry (title, description,
  `variables`, `defaultText`); an agent's or a unit's is its unit's `prompts`. All are read through
  `resolvePrompt(db, tenantId, key, vars)`; no migration.
- **A new job:** in the area that owns it, named after its type (`document.index` →
  `knowledge/documents/document-index.ts`), registered on `unit.ts`.
- **A new table:** the owning area's `tables/`, re-exported from `schema.ts`; a tenant table calls
  `tenantIsolation()`.
- **A new entry point for a route:** an `…As` function in the area's public module, asserting its
  own action from the `ability` it is handed.

## Rules you must not break

- **One resolve seam.** `resolveChat`, `resolveEmbeddings` and `resolveDecisions` are the only
  readers of `ai_configs` / `agent_models` and the only decrypt; callers go through the tool loop
  (`runStreamingChat`, `runToolLoop`, `callStructuredTool`). Details: `src/models/README.md`.
- **Credentials never leave the server:** rows leave as `hasCredential`, errors as
  `describeAiError(err)`, never the vendor body.
- **`recordUsage(db, …)` on every model call.** `feature` is the prompt key, `agent:<key>`, or for
  the knowledge base `knowledge.embeddings` (ingest, re-embed, the query), `knowledge.rerank` or
  `knowledge.extraction` (`KNOWLEDGE_USAGE_FEATURES`, written through `recordKnowledgeUsage` so a
  ledger failure never fails an ingest or a search; the search route hands its `defer`). Cost is
  filled from `@rocketflare/kit-contracts/ai/pricing` at write time (pass `costMicrocents` only to
  override; an unknown model stays null). Chat records after the stream, on the stream's client.
  An agent records nothing itself: the run's meter does (`packages/kit-agents/README.md`).
- **Trace every model call:** `withAgentTrace(name, { tracer, tenantId, userId, conversationId |
  runId, … }, trace => traceChatClient(client, trace, { provider }, tracer))`. Its span is ACTIVE,
  so tool spans (`runHandler`'s `traceToolCall`: never trace a tool yourself), `searchChunks`'
  `retrieval` span and `traceEmbed` batches nest with no extra parameter; `traceStep` nests anything
  else. Never add a `trace` parameter to a service. `tracer` is the route's in a route,
  `ctx.tracer ?? noopTracer` in a job, and in a Workflow step `tracerFor(cfg, { store:
  databaseSpanStore(db) })`, flushed BEFORE the step's client closes. Attribute names live only in
  `packages/kit-core/src/observability/internal/genai-attributes.ts`.
- **Streaming.** `chat/chat-turn.ts` is the ONE implementation; the app's chat route and
  `chat/agui-router.ts` wrap it, and a plugin's conversation is `streamChat` in kit-sdk, over the
  same pieces (the tool events are `aguiToolEvents`, shared by both). Resolve, authorise, validate
  and write anything that can fail as JSON BEFORE the stream opens: after the first frame a failure
  can only be a `RUN_ERROR`. The transport is Hono's `stream(c, cb)` with
  `createAguiEncoder(c.req.header('Accept'))`, **never `streamSSE`** (its `writeSSE` adds an
  `event:` line and pins the content type; AG-UI frames are `data:` only); `encodeBinary` covers
  SSE and protobuf. Inside, use `streamDatabase(c)` for every write, closed in `finally`; await
  every write and the tracer flush (no `defer` after the Response). A cancelled run emits NOTHING:
  neither `RUN_FINISHED` nor `RUN_ERROR` is the signal.
- **Prompts are code:** never a hard-coded prompt string in a route or an agent.
- **Evals drive the real code in-process:** `apps/evals` calls the chat route and the agent step
  bodies inside `withEvalScope`, which marks their traces as evals. Nothing in the Worker enters
  that scope: never add a request flag for it. The judge is the `evals-judge` prompt; its spend is
  the usage feature `evals.judge`.
- **Contexts import downwards only:** spend, inference, knowledge, conversation.
- **Reading takes an `AccessScope`, not a tenant id**, and a document's text is read only through
  `knowledge/documents/document-content.ts` (`src/knowledge/README.md`).
- **Strip NULs before storing** any text (`stripControlChars`); Postgres refuses them.
- **Tenant isolation:** every query filters by the tenant from the caller's context; every tenant
  table calls `tenantIsolation()`. Platform documents (`tenant_id` NULL) are the one deliberate
  exception, read by named source only.

## Testing it

The package has no tests of its own yet. Until the tests move into their packages, they live in
the app: the API tests in `apps/web/tests/api/` (`chat*.test.ts`, `knowledge-*.test.ts`,
`document-*.test.ts`, `ingest-retrieval.test.ts`, `agent-tools.test.ts`) and the unit tests in
`apps/web/tests/config/` (`ai-client.test.ts`, `agent-loop*.test.ts`, `chunking.test.ts`,
`knowledge-*.test.ts`, `tool-*.test.ts`). They reach private modules by a relative path into
`packages/kit-ai/src/`, a known interim state. Each area guide lists its own.

- One file: `pnpm test api apps/web/tests/api/ingest-retrieval.test.ts` (the API tests need the test
  database: `pnpm test:db:up`).
- The unit tests: `pnpm test config apps/web/tests/config/ai-client.test.ts`.
- The package alone: `pnpm --filter @rocketflare/kit-ai typecheck`.
- A model's real behaviour is measured by the evals (`pnpm eval`, `docs/EVALS.md`), never in the
  gate.
