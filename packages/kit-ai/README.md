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
`@rocketflare/kit-platform-cloudflare`, `@rocketflare/kit-sdk`, and the tooling and the test and
eval kits, `@rocketflare/kit-tools`, `@rocketflare/kit-testkit`, `@rocketflare/kit-evals`.

The app imports it too: `apps/web/src/kit.ts` lists its three units, `apps/web/src/config.ts` composes its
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
table. `chat/` and `knowledge/` also hold their unit's `unit.ts`, `schema.ts` and `relations.ts`,
and `models/` the base unit's `schema.ts` and `relations.ts` ("Three units" below).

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
may import its own context and earlier ones, never a later one, and the kit checks it. When a
lower context must reach a higher one, it takes a hook: saving an embeddings config
(`models/configs.ts`) calls each unit's `onEmbeddingsModelChanged`, and the knowledge unit's
enqueues the re-embed (`knowledge/documents/reindex.ts`) before the save answers.

Each context has its own database view (`<folder>/internal/database.ts`), so a module's type says
which tables it may read.

### Three units: the base, chat and knowledge

The package registers as three units, one line each in the app's `kitUnits` (`apps/web/src/kit.ts`),
so an app can leave chat, the knowledge base or both out:

| Unit | File | Owns | Depends on |
|---|---|---|---|
| `kit:ai` | `unit.ts` | the spend part of Home; its tables are models, prompts, spend and autonomy limits (`models/schema.ts`, `models/relations.ts`) | (nothing) |
| `kit:chat` | `chat/unit.ts` | the `chat.compact` job, the chat part of Home, the `chat` and `chat-compaction` prompts; tables `conversations`, `messages` (`chat/schema.ts`, `chat/relations.ts`) | `kit:ai` |
| `kit:knowledge` | `knowledge/unit.ts` | the `document.*` and `knowledge.extract` jobs, what happens to a dropped document job, the `documents` upload target, documents as a restrictable resource, the knowledge part of Home, the re-embed after an embeddings change, the knowledge tools (`search_knowledge`, `list_documents`, `get_document`, `lookup_facts`) and the `knowledge-*` prompts; six tables (`knowledge/schema.ts`, `knowledge/relations.ts`) | `kit:ai` |

The tools and prompts are filtered by the unit list: `assembleAgentTools` offers the knowledge
tools only while `kit:knowledge` is listed, and `promptRegistry(units)` keeps a kit prompt only
while its owner is. kit-agents and kit-mcp use neither unit by import: an agent or an MCP client
simply gets no knowledge tools, and feedback, eval export and traces answer a message id with a
404 when `kit:chat` is absent. A job whose unit is absent is acknowledged without running.

**Removing one.** `pnpm examples remove feature-chat` (or `feature-knowledge`, or both) prints the
plan, and `--apply` carries it out: the unit line in `kit.ts`, its schema line in
`db/schema/index.ts` and its relation spreads, the API mounts, the pages and routes, the nav entries
and Home sections, and, for knowledge, the `docs` and `facts` CLI commands. Then
`pnpm db:generate --name remove-feature-…`, which drops only that unit's tables. An example that
needs the knowledge base (the research and triage agents, `example-hr`, and `example-sales`, which
needs `example-hr`) goes in the same call. The app keeps typing its database against every kit-ai
table (`apps/web/src/env.ts`), so the kit compiles whichever units it lists; the opener is handed
`registeredSchema`, the barrel's value under that type. What stays behind: the closed contract
sets (the job types, the `Conversation` and `Document` subjects, the `knowledge-facts` and
`knowledge-context` flags), which no unit reads once the unit is gone.

The detailed guides, one per area with more to say than fits here:

- `src/models/README.md`: the adapters, resolution, the reranker, errors, the provider catalogue.
- `src/tool-loop/README.md`: the tool loop, the approval gate, egress and governance checks.
- `src/knowledge/README.md`: documents, ingest, retrieval, upkeep, platform documents, the tools.
- `src/knowledge/facts/README.md`: knowledge facts.

The smaller areas:

| File | What |
|---|---|
| `spend/usage.ts` | `recordUsage` → `ai_usage` (cost frozen from `@rocketflare/kit-contracts/ai/pricing` unless the caller passes one; `domain` defaults to `core`), `summarizeUsage` (prices rows with no stored cost from the same table; `unpricedCalls` counts what has no price at all) and `usageSummaryAs`, its entry for a person (`manage AiConfig` first, then 400 `invalid_range`). Knowledge metering: `embedCounted` (any `CountedEmbedder`; provider tokens from `embedWithUsage`, else `estimateTokens`), `recordKnowledgeUsage` (`knowledge.embeddings`, `knowledge.rerank`, `knowledge.extraction`, `knowledge.context` rows; NEVER throws: logged and swallowed), `knowledgeSpendToday` and `knowledgeExtractionAllowed` (`KNOWLEDGE_TENANT_DAILY_COST_USD`, UTC day; only extraction and contextual prefixes pause), `secondsUntilNextUtcDay`. Budget reads, UTC day, priced rows: `tenantAgentSpendToday`, `runsSpendToday` (the runs a subquery names: kit-agents' `agentSpendToday`), `domainSpendToday` (`ai_usage.domain`), `chatSpendToday` (`CHAT_USAGE_FEATURES`, optionally one person) |
| `spend/internal/budgets.ts` | the neutral half of budgets: `BudgetExceededError(scope, key, used, max)` (429 `ai_budget_exceeded`, any scope), `microcentsOf` / `usdOf` / `moneyOf` / `spendCapMessage`, and the kit chat's caps, `assertChatBudget` (`CHAT_TENANT_DAILY_COST_USD`, then `CHAT_USER_DAILY_COST_USD`, both read together and judged in that order; neither set means no read). The run, agent and domain levels build on it in kit-agents' `budgets/` |
| `spend/tokens.ts` · `spend/home-spend.ts` | the token estimate · the spend part of Home: the last days of AI spend against each configured daily budget, admin-level only |
| `prompts/internal/registry.ts` | the prompt registry and overrides: `promptRegistry(units)`, `CORE_PROMPT_REGISTRY` (the kit's own: chat, compaction, decisions, knowledge, the eval judge), `resolvePrompt`, the only runtime read. The app's own prompt text (`AppPrompts`, `apps/web/src/app-prompts.ts`, handed to `createKitAiUnit(appPrompts)` in `apps/web/src/kit.ts`): `defaults` replaces a kit prompt's default text (the prompt stays core), `appendix` is appended per key or `'*'`. Resolve order: the tenant's override, else the app's default, else the kit's; then the appendix, shown read-only as `appendedText` |
| `prompts/prompt-admin.ts` | the registry as a person reads and overrides it: every rule behind `apps/web/src/api/routes/ai-prompts.ts`. `listPromptsAs`, `getPromptAs` (`read Prompt`, then `canSeePrompt`: hidden is the unknown-key 404), `overridePromptAs`, `revertPromptAs` (`manage Prompt`; 400 `invalid_visibility` for `groups` on a core prompt; the unit's placement stamps a first save), `requirePromptKey` (404 `prompt_not_found`, called AFTER the ability). Activity rows go through the caller's `defer` |
| `prompts/prompt-visibility.ts` | who may READ a prompt, the one rule both prompt routes share |
| `decisions/` | the `ctx.decide` engines behind ONE seam (`types.ts`: `DecisionClient { provider, method, ask(request, { model, signal }) }`). `typesafe.ts` is TypeSafe's System One API (Jev) over plain `fetch`: the request IS the shared `DecisionRequest`; a status maps to an `AiError` through `codeForStatus`; 429 and 529 are retried twice in the call (`TYPESAFE_RETRY_DELAYS_MS`, `sleep` injectable); a noul's confidence is derived (`\|2p − 1\|`; the wire carries none); a missing answer throws rather than returning a partial set. `internal/llm.ts` is the fallback: ONE forced `submit_judgments` call whose schema has a property per question (`p_yes`, an option map, `level_<i>`), normalised, with confidence from the SAME shared formulas, `method: 'llm_self_report'`. Resolution is `models/internal/resolve.ts`'s `resolveDecisions` |
| `chat/chat-turn.ts` | ONE implementation of a streamed chat turn, in AG-UI (rules below). `prepareChatTurn` starts its reads together (the conversation when handed as a promise, the caps, the resolve, the prompt, the history), judges them in that order (403/404, 429, 503) and only then writes the user turn; it answers the `transcript` (the history plus that row), so a caller showing it reads nothing again |
| `chat/agui-router.ts` | `POST /api/agui/run`, the AG-UI protocol endpoint the app mounts: it reconciles the input against the stored conversation and calls the same turn, its thread and replay lookups started with the turn's reads |
| `chat/internal/agui.ts` | the AG-UI transport and the pure pieces the encoder does not cover; `aguiToolEvents`, shared by both chat paths. The encoder loads on a stream's first event; `acceptsAguiProto` negotiates before it |
| `chat/conversations.ts` | the kit chat's conversations as their owner acts on them: every rule behind `apps/web/src/api/routes/chat.ts` but the stream. `listConversationsAs` (`{ items, total }`), `createConversationAs` (`create Conversation`, then `resolveChat`, the 503 before any row, then the row and its activity through `defer`), `getConversationAs`, `conversationStatsAs` / `compactConversationAs` (`read Conversation` AND `manage AiConfig`; compact is 409 `nothing_to_compact` or a forced `chat.compact` job on the REQUIRED `jobs`), `deleteConversationAs`, `conversationForTurnAs` (`update Conversation`: the row `prepareChatTurn` is handed). Each asserts first, then `requireUuid`, then the tenant AND owner read (another member's thread is the 404, an admin's view included). `toConversation` / `toMessage` |
| `chat/chat-history.ts` · `chat-compact.ts` · `chat-stats.ts` · `internal/home-sections.ts` | how much of a thread a turn replays (`CHAT_HISTORY_MAX_CHARS`) · the `chat.compact` job, folding what no longer fits into a rolling summary · the chat inspector's derived figures · the chat part of Home (chat readiness) |
| `unit.ts` · `chat/unit.ts` · `knowledge/unit.ts` | the three units (above): the base's spend part of Home; chat's job and Home part; knowledge's jobs, dropped-job handling, upload target, visibility resource, Home part and re-embed hook |

## Where a new thing goes

- **A new model provider:** an enum value in `@rocketflare/kit-contracts/ai/config` (appended
  last), a `PROVIDERS` entry in `models/providers.ts`, an adapter branch in
  `models/internal/client.ts` (a provider SDK is imported on the first call, as the Anthropic one
  is, never at module scope), a case in `packages/kit-ai/tests/config/ai-client.test.ts`.
- **A new model:** a row in `packages/kit-contracts/tests/config/model-traits.test.ts` and its traits in
  `@rocketflare/kit-contracts/ai/internal/models`; never branch on a model id anywhere else.
- **A new tool:** not here. A tool lives with what it serves: a domain's or a plugin's `tools`
  (`.claude/rules/kit/tools.md`). Only the kit's own knowledge tools are in `knowledge/tools/`.
- **A new prompt:** the kit's own is a `CORE_PROMPT_REGISTRY` entry (title, description,
  `variables`, `defaultText`); an agent's or a unit's is its unit's `prompts`. All are read through
  `resolvePrompt`; no migration. A unit's entry (`UnitPromptDefinition`) may add a server-only
  `platformModel: { provider, model }`, the model it runs on at the platform tier when that tier's
  provider matches and nothing assigns a model (`promptPlatformModel`, CONCEPTS §9 "One resolver").
- **A new job:** in the area that owns it, named after its type (`document.index` →
  `knowledge/documents/document-index.ts`), registered on the unit that owns the area
  (`chat/unit.ts`, `knowledge/unit.ts`, else `unit.ts`).
- **A new table:** the owning area's `tables/`, re-exported from its unit's slice
  (`models/schema.ts`, `chat/schema.ts` or `knowledge/schema.ts`; the root `schema.ts` re-exports
  all three); a tenant table calls `tenantIsolation()`.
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

The package's tests live in it, under `tests/<project>/`, and run in the package projects
(`pkg-*`, the counterparts of `api`, `ui`, `config`) over the test kit's fixture app
(`packages/kit-testkit/kit-app/`), never over the checkout's app. A test reaches its own package by a
relative path (its private modules included), another kit package by name (a public or
`internal/` entry, never a relative path out), the test kit by `@rocketflare/kit-testkit/…`, and
the fixture app by `@kit-app/<module>` (never `@/…`). `devDependencies` names the kit packages the tests import beyond the
package's own dependencies. In the kit repository, kit-only
tests hold that list and the import rule. The API tests need the test database (`pnpm test` starts it).

`tests/api/` (chat, knowledge, documents, retrieval, the tools) and `tests/config/`
(the model client, the tool loop, chunking, extraction). Each area guide lists its own.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app the
gate never runs them, an edited package's included: they ran when the kit released it
(`docs/CONCEPTS.md` §13.6). To run them in an app (after editing the package, or after an upgrade merged a release into the edit): `pnpm test --kit kit-ai api config packages/kit-ai/tests`
(`all` names every package).
`@rocketflare/kit-tools/gate/test-tiers` answers which packages run.

- All of them: `pnpm test api config packages/kit-ai/tests`.
- One file: `pnpm test api packages/kit-ai/tests/api/ingest-retrieval.test.ts`.
- The unit tests: `pnpm test config packages/kit-ai/tests/config/ai-client.test.ts`.
- The package alone: `pnpm --filter @rocketflare/kit-ai typecheck`.
- A model's real behaviour is measured by the evals (`pnpm eval`, `docs/EVALS.md`), never in the
  gate.
