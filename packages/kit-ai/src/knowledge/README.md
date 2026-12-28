# kit-ai: the knowledge base (`knowledge/`)

Documents (`documents/`), retrieval over them (`internal/retrieval.ts`), the built-in tools that read
them (`tools/`) and the facts read out of them (`packages/kit-ai/src/knowledge/facts/README.md`). Known
gaps: `docs/CONCEPTS.md` §9. Settings → Facts is `settings.ts`, mounted at `/api/ai/knowledge`: `/api/knowledge` is a 404
while facts are off.

## Reading

- **Search only through `searchChunks`, and a document's text only through
  `documents/document-content.ts`.** Never a second slice in JavaScript, never a `select()` over
  `chunks` that could take in `embedding`
- **Reading takes an `AccessScope`, and an agent run's is built when it executes, from its requester.**
  `fullAccessScope` is for maintenance only. `documentId` and the filters narrow the tenant and
  visibility predicates, never replace them
- **A hidden document, another organisation's and an unknown id get the same answer**
- Dense search reads only the chunks embedded by the query's own model. Keyword search matches any query
  word: never `websearch_to_tsquery`, which ANDs filler words into no hits
- Keep `hnsw.iterative_scan` (`SET LOCAL`, in a transaction) on every vector search, an admin's too: the
  index holds every organisation's chunks, and without it a search returns a few passages, not the best
- Order by score and then by `chunks.id`: ties left to the plan change the fused order between two
  identical searches
- Keep `internal/fusion.ts` free of imports: the plugin API re-exports it

## Ingest (`documents/ingest.ts`, `documents/internal/chunking.ts`)

- **Everything that can answer 503 (no embedder, no converter) runs before any write**, and for an upload
  before the URL is signed
- **A stored chunk is the exact slice `[charStart, charEnd)` of the stored text.** Heading path, table
  header and situating context go into what is embedded (`embeddingInput`), never into the text, and are
  never shown or quoted. Context is carried over a re-index of the same text only
- Recognise a line with a linear scan, never a backtracking regex: uploads choose the input
- Normalise text (`normalizeDocumentText`) before storing or chunking it
- **An `externalId` makes ingest an upsert**, which also replaces the grants. An unchanged hash touches
  metadata and grants only. Without one, identical text is deduplicated only between two documents the
  whole organisation can see, so a dedupe never reveals a restricted one
- `written_at` dates the facts, `created_at` never does. A given date wins; an upsert with a new text and no
  date is dated now, and an unchanged text keeps its date
- A dedupe or an unchanged hash deletes the original just stored; an upsert deletes the one it replaced
- `afterTextIndexed` is the only place extraction and contextualising are enqueued, and only when the text
  changed. Keep its imports lazy: the knowledge registry reads the unit list
- A job carries ids and re-reads the row
- A trace records an ingest's outcome, never the row, which holds the text
- **Delete a document through `deleteDocument` or `deleteDocumentsWithFacts`**: never a bare `DELETE`, which
  leaves the original in storage and the facts it caused unrepaired

## Upkeep (`documents/reindex.ts`)

- A failed re-embed keeps the old chunks (`markFailedOnError: false`): the document stays searchable by
  keyword
- Compare models with `resolveEmbeddingsModel`, never with a client
- The re-embed after a settings change never throws: the setting stands without a queue

## Platform documents (`documents/internal/platform-documents.ts`)

- **`tenant_id` null means every organisation reads it.** Only a job or a cron task writes one, through the
  plugin API, never a request and never organisation data
- Embedded only by the platform's embedder, never an organisation's. With none, nothing is written. Embed
  before the transaction opens, so a failure keeps the previous revision
- Search reaches them by named source only (`platformSources`), never by default

## The tools (`tools/`)

- One list serves chat, agent runs and MCP. A caller asks `toolsFor(surface, ctx)`, which applies the
  surface, egress and governance checks. `buildAgentTools` is unfiltered and `assembleAgentTools` is
  unrefused: neither goes to a model
- An app's own tool is a unit's `tools(ctx)`, never an edit here (`.claude/rules/kit/tools.md`)
- `get_document`'s size cap belongs to the caller (`maxDocumentChars`). Clamp an over-ask, never refuse it
- Search results are nearest neighbours, not a relevance filter, and the answer says so: keep its `note`.
  A dead end answers with an `error`, a `hint` and what does exist
- When facts disagree, every side is cited. Keep that rule in both descriptions. A rejected or replaced value goes
  in `settled`, never among the facts: its document still says it, and the passage alone reads as a disagreement
