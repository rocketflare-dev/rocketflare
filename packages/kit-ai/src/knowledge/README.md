# kit-ai: the knowledge base (`knowledge/`)

Part of `@rocketflare/kit-ai` (the package guide is `packages/kit-ai/README.md`). The knowledge
context: documents and how they are stored, indexed and read (`documents/`), retrieval over them
(`internal/retrieval.ts`, `internal/fusion.ts`), the built-in tools a model reads them through
(`tools/`), and facts read out of them (`facts/`, with its own guide, `facts/README.md`). How it
works and its known gaps: `docs/CONCEPTS.md` §9.

## The modules

| File | What |
|---|---|
| `internal/retrieval.ts` | `searchChunks`: hybrid retrieval, the only way to search chunks (rules below). `searchKnowledgeChunks` adds provenance and `semantic`; `lexicalFallback` turns a missing tenant embedder into keyword-only search |
| `internal/fusion.ts` | the pure half: Reciprocal Rank Fusion and the lexical query builder (`anyTermTsquery`). A leaf on purpose: it imports nothing, because the plugin API re-exports it |
| `internal/database.ts` | the knowledge context's database view |
| `home-knowledge.ts` | the knowledge part of Home: the newest documents the reader may open, the counts, the facts extracted from each with the `knowledge-facts` flag, every read through `visibleDocuments(scope)` |
| `tables/` | `documents`, `document_groups`, `chunks`, `knowledge_entities`, `knowledge_facts`, `knowledge_value_judgements` |
| `documents/documents.ts` | the knowledge base as a PERSON acts on it: every rule behind the app's `apps/web/src/api/routes/ai-documents.ts`. `ingestDocumentText`, `listDocuments` (`{ items, total }`), `searchDocuments` (provenance stripped), `documentFacets`, `getDocument`, `readDocumentContent`, `listPassages`, `getDocumentCard`, `documentsHealthFor`, `requestReembed`, `requestContextualizeBackfill`, `deleteDocument`, `retryDocument`, `setDocumentVisibility`, `findVisibleDocument`. Each asserts its action from `auth.ability` first (`assertCan`), then a RAW path id (`requireUuid`), then tenant AND `visibleDocuments` (hidden is the absent 404), then owner or `delete`/`manage Document`; effects are passed in (`defer` for activity, `realtime`, `jobs`, `storage`, `env`). Also a UNIT's two reads over the documents it (or a sync) wrote, under the caller's `AccessScope` and with no ability check (kit-sdk's `listKnowledgeDocuments` / `readKnowledgeDocumentText` are their entries): `listSourceDocuments` (by `source` prefix, by title, no text) and `readDocumentText` (the whole text through `readDocumentWindow`, `null` for absent, hidden or textless alike) |
| `documents/ingest.ts` | `ingestText` and `ingestFile`, `indexDocument` (shared with the job handlers), `afterTextIndexed` (rules below) |
| `documents/internal/chunking.ts` | splitting text into passages for embedding (rules below); re-exports `CHARS_PER_TOKEN` / `estimateTokens` from `spend/tokens.ts` |
| `documents/internal/convert.ts` | document → text: text-like types are decoded as UTF-8 here; everything else goes through the platform's `converter`. `ConversionFailedError` is the permanent case |
| `documents/document-content.ts` | a document's TEXT: `readDocumentWindow`, `listDocumentPassages`, `readDocumentCard` |
| `documents/document-visibility.ts` | who may read a document, as SQL (`visibleDocuments`), and the documents' entry in the registry of restrictable resources, carried on kit-ai's unit |
| `documents/internal/contextualize.ts` | contextual prefixes (`knowledge-context` flag): `contextualizeDocument`, the body of the `document.contextualize` job (gates, then one call per passage still without a context, prompt key `knowledge-context`, the document or its 48,000-character window as the STABLE system prompt so it caches, the passage as the user turn, then `cleanContext`, re-embed with `storedEmbeddingInput`, and a write per window guarded on the content hash and the passage text); `enqueueContextualize` (from `afterTextIndexed`, never throws); `enqueueContextualizeBackfill` (the route's) |
| `documents/internal/platform-documents.ts` | platform documents (rules below) |
| `documents/reindex.ts` | upkeep: the health counts, the stale re-embed, the retry of a failed document (rules below) |
| `documents/internal/upload-target.ts` | kit-ai's upload target, `documents`: `prepare` checks the type, the fields and the visibility and answers every 503 before a URL is signed; `confirm` ingests the stored bytes; its `owner` tells kit-core's file service (`@rocketflare/kit-core/files/files`) that a stored original is as visible as its document and is deleted only with it (409 `owned_by_document`). The shared upload flow is kit-core's (`packages/kit-core/src/files/uploads.ts`) |
| `documents/document-index.ts` · `document-convert.ts` · `document-reembed.ts` · `document-contextualize.ts` | the four job handlers, named after their job types. The message carries ids only; each re-reads the row |
| `tools/index.ts` | the one tool list (below) |
| `tools/search-knowledge.ts` · `get-document.ts` · `list-documents.ts` · `lookup-facts.ts` | the four built-in tools |
| `tools/internal/tool-units.ts` | `installedToolUnits(units)`: `coreToolUnit` plus `pluginToolUnits(units)`, what the egress check reads |
| `tools/internal/event-summary.ts` | turns a tool's answer into the `tool.end` event a person reads in a run's timeline |

## The tools

`tools/index.ts` holds one tool list for chat, agent runs and the MCP server. `buildAgentTools(ctx)`
is the built-ins plus every plugin's `tools` (admitted by `admittedPluginTools`), UNFILTERED; a
caller asks `toolsFor(surface, ctx)` (`'chat' | 'agents' | 'mcp'`), which applies `offeredOn`
(`tool-loop/internal/surfaces.ts`: `Tool.surfaces`, and never a terminal or approval-gated tool on
`mcp`), refuses a chat set that holds the trifecta (`refuseChatTrifecta`) and guards egress tools on
MCP (`guardMcpEgress`). `unitOfTool` names the unit that built a tool. `assembleAgentTools` is the
same list unrefused, for readers that list tools (the egress check, the MCP settings listing).

An app's own tool is a domain's `tools(ctx)`, never an edit here, and never import `searchChunks`
into an agent. It keeps the same rules as a plugin's (`.claude/rules/kit/tools.md`; an MCP client
is a model outside the app). Every tool is bound to the caller's `AccessScope`, with `ctx.requester`
(`ToolRequester`: `userId`, `role`, `isAdmin`, `groups`; absent with nobody behind the run), and
answers JSON.

- `search_knowledge`: hybrid `searchChunks`, WHOLE passages (at most `PASSAGE_MAX_CHARS`) within a
  `RESPONSE_MAX_CHARS` budget, grouped by document with `passage` and `charOffset`. Every answer
  carries `note` (nearest-neighbour, NOT a relevance filter); nothing indexed answers
  `knowledgeBase` and `hint`; no embeddings answers `{ error: 'knowledge_search_unavailable', hint }`.
  `buildAgentTools` also passes the union of the plugins' `knowledgeSources(scope)`
  (`pluginKnowledgeSources`) as `platformSources`, and those documents come back `platform: true`
  (`get_document` cannot open them).
- `get_document`: an `{ offset, maxChars }` window. **The cap is the CALLER's**
  (`AgentToolContext.maxDocumentChars`: `GET_DOCUMENT_MAX_CHARS` for a run,
  `CHAT_GET_DOCUMENT_MAX_CHARS` from chat); an over-ask is CLAMPED, never rejected.
- `list_documents`: indexed documents only, newest first; `listKnowledgeDocuments` feeds the
  others' dead ends.
- A hidden id is answered exactly like an unknown one.
- With the tenant's `knowledge-facts` flag (`ctx.features`, else read from the tenant),
  `lookup_facts { entity?, type?, key?, asOf? }` is the fourth tool and `search_knowledge` adds a
  `facts` block for the entities the query names (`facts/internal/lookup.ts`). Both descriptions carry the
  conflict rule: every side is cited, never one picked silently.
- **A tool answer must be actionable:** never a bare "nothing found", but an `error` and a `hint`,
  and what does exist.

## Rules

- **Ingest** (`documents/ingest.ts`, `documents/internal/chunking.ts`). Chunks are about 800 tokens
  with 100 of overlap, at 4 characters per token. Every chunk is an EXACT slice
  `[charStart, charEnd)` of the stored text and begins and ends at a heading: whole sections that
  fit a window are packed together, and only a longer one is cut inside, with the shared
  `headingPath`. GFM tables are split between rows, with `tableHeader` on the later chunks, bounded
  to a quarter of the window, so a wide header is cut, never repeated whole. `embeddingInput`
  prefixes the situating context (`chunks.context`, at most `SITUATING_CONTEXT_MAX_CHARS`), then
  path and header (at most `EMBEDDING_CONTEXT_MAX_CHARS`), to what is EMBEDDED, never to the stored
  text. `indexDocument` carries a passage's context over a re-index of the SAME text (same hash,
  `seq` and text), never onto new text. Line classification is a linear scan: never add a
  backtracking regex on the upload path. Text is normalised (`normalizeDocumentText`: control
  characters and CRLF) before it is stored or chunked.
- `ingestText(db, cfg, platform, input, { jobs })` and `ingestFile(db, cfg, platform, input, { jobs,
  storage })`: the original goes to R2 as a `files` row of scope `documents`, with `fileId` on the
  document. `input.file` is a `Blob` to store, or a `StoredOriginal { key, size, read() }` the
  direct upload already put in R2; a dedupe or an unchanged hash then deletes that object again.
  Text-like types index inline up to 50 chunks, else a `document.index` job; PDF, Office and HTML
  enqueue `document.convert`. Everything that can 503 (`resolveEmbeddings`, `canConvert`) runs
  BEFORE any write: for an upload, in the `documents` target's `prepare`, before the URL is signed
  (503 `conversion_not_configured`).
- Inline indexing is ONE `ingest document` span (`IngestDeps.tracer`: the route's tracer, under the
  active span when one exists), so its `traceEmbed` batches nest; the span's output is the
  outcome, never the row (the row holds the text). A document records its `origin` (`upload`, or
  `integration` from the plugin API's `ingestDocument`) and an optional `reviewer_user_id`: the
  trust and the reviewer of the facts read from it.
- `afterTextIndexed` is the one place `knowledge.extract` and `document.contextualize` are
  enqueued, and only when the text changed (never on `unchanged` or a dedupe). It reaches
  `facts/internal/enqueue.ts` and `documents/internal/contextualize.ts` through a LAZY import, because
  kit-sdk loads `ingest.ts` and the knowledge registry reads the unit list
  (`packages/kit-core/tests/config/units-import-order.test.ts`).
- **An `externalId` makes ingest an upsert:** the same `(tenant, source, externalId)` updates the
  row in one `ON CONFLICT` (a partial unique index), replaces its grants, rebuilds its chunks and
  drops a replaced R2 original; `deleteExternalDocument` is the delete. **`contentHash`** (SHA-256
  of the normalised, trimmed text, Web Crypto): an upsert with the same hash on an `indexed` row
  whose chunks are all of today's model is `mode: 'unchanged'` (metadata and grants only; no chunk
  delete, no embed). A plain ingest or text upload matching a tenant-wide, non-failed document of
  the same tenant and source returns it (`deduplicated: true`, the route's `200`) and stores
  nothing. Plugins reach both only through the plugin API (`ingestDocument`,
  `deleteIngestedDocument`).
- **Upkeep** (`documents/reindex.ts`). Stale means an `indexed` document with text and a chunk
  whose `embedding_model` differs from `resolveEmbeddingsModel` (the resolved model WITHOUT a
  client or a decrypt: use it, never `resolveEmbeddings`, just to compare). `documentsHealth`;
  `reembedBatch` (`indexDocument(…, { markFailedOnError: false })`: a failed re-embed must not cost
  a document the lexical search it still has); `reembedAfterEmbeddingsChange` (called by
  `models/configs.ts` after the commit, never throws: the config write stands without a queue); and
  `retryFailedDocument` (queue proved first, a compare-and-set `failed → pending`, reverted if the
  send throws).
- **Strip NULs before storing:** every stored text (`documents.content`, `chunks.text`, every
  `ai_spans` string) goes through `stripControlChars` / `stripControlCharsDeep`
  (`packages/kit-core/src/db/internal/text.ts`). Postgres refuses a NUL in `text` (22021) and
  `jsonb` (22P05), and converted PDFs carry them.
- **Retrieval only through `searchChunks`.** Dense `<=>` over the chunks whose `embeddingModel` is
  the query vector's (every leg, tenant and platform), plus lexical over `chunks.search_vector`
  (generated, GIN) for ANY query word (`anyTermTsquery`; never `websearch_to_tsquery`, which ANDs
  filler words into zero hits), ranked by `ts_rank_cd`, fused by RRF with `k = 60`. Then the top
  `RERANK_CANDIDATES` (config, default 20) fused candidates go through the reranker
  `resolveRerank` picks, filtered by `RERANK_MIN_SCORE` when set, and cut to `limit` (hits carry
  `rerankScore`, 0 to 1, or null). No reranker, fewer than 2 candidates, `rerank: false`, a failure
  or a timeout give the fused order, and the retrieval span says which. What needs no query vector
  (the embeddings and reranker configs, the lexical leg and its terms check) starts alongside the
  embedding call; only the dense legs wait for the vector (`tests/api/retrieval-reads.test.ts`
  counts three round trips). **A document's TEXT only
  through `documents/document-content.ts`**, which `get_document` and
  `GET /api/ai/documents/:id/{content,passages,card}` both call: never a second slice in
  JavaScript, never a `select()` over `chunks` that could widen onto `embedding`.
- **Reading takes an `AccessScope`, not a tenant id.** `searchChunks` and the three readers all
  take one (built at EXECUTE time for an agent run, from `requestedByUserId`), so a restricted
  document is absent from search, `get_document` and the viewer alike; `documentId` narrows the
  tenant predicate, never replaces it. `fullAccessScope(tenantId)` is for maintenance paths only.
  The dense half sets `hnsw.iterative_scan = relaxed_order` (`SET LOCAL`, in a transaction) WHEN a
  visibility predicate is in play; otherwise the index can exhaust its candidates and return
  nothing.
- **Platform documents** (`documents/internal/platform-documents.ts`): `tenant_id` NULL, readable
  by every tenant. `ingestPlatformText` resolves `resolvePlatformEmbeddings`
  (`EMBEDDINGS_API_KEY`, then `[ai]`, then null; never a tenant's row) BEFORE anything else, so no
  embedder means `PlatformEmbeddingsError` and nothing written. It embeds every chunk before its
  transaction opens, so a provider failure leaves the old revision, and it is a no-op for the same
  title, text and model. `prunePlatformText` deletes what a sync no longer has. Only the plugin API
  calls them (job and cron contexts). `searchChunks(…, { sources?, platformSources?, signal? })`
  reaches them by named source only, with a platform dense leg ranked by the PLATFORM query vector
  and limited to chunks embedded by that model. It shares one leg with the tenant corpus when both
  models match, else uses one leg per model (`fuseDenseLegs`). Without those parameters
  `searchChunks` answers exactly as before.
- `DELETE /api/ai/documents/:id` deletes the R2 original too; `/api/files` refuses a
  `documents`-scope delete with 409 `owned_by_document`.

## Tests

Under `packages/kit-ai/tests/api/`: `ingest-retrieval.test.ts`, `document-upload.test.ts`,
`document-content.test.ts`, `document-index-job.test.ts`, `document-convert-job.test.ts`,
`document-reembed.test.ts`, `knowledge-rerank.test.ts`, `knowledge-document-rules.test.ts`,
`platform-knowledge.test.ts`, `agent-tools.test.ts` and `chat-tools.test.ts`. Chunking:
`packages/kit-ai/tests/config/chunking.test.ts`. Facts: `facts/README.md`. In an app the gate
never runs them; run them over an app with `pnpm test --kit kit-ai api packages/kit-ai/tests/api/document-upload.test.ts`.
