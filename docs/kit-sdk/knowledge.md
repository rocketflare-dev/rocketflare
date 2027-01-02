# `@rocketflare/kit-sdk/knowledge`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/knowledge.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Putting text into the knowledge base from a plugin — how a connector makes a synced message, event or file something chat and agents can retrieve.

**Functions:** [`defaultEntityResolver`](#defaultentityresolver) · [`deleteIngestedDocument`](#deleteingesteddocument) · [`ingestDocument`](#ingestdocument) · [`ingestDocumentFile`](#ingestdocumentfile) · [`ingestPlatformDocument`](#ingestplatformdocument) · [`knowledgeSearchTool`](#knowledgesearchtool) · [`listKnowledgeDocuments`](#listknowledgedocuments) · [`prunePlatformDocuments`](#pruneplatformdocuments) · [`readKnowledgeDocumentText`](#readknowledgedocumenttext) · [`searchKnowledge`](#searchknowledge)

**Constants:** [`DEFAULT_RESOLVE_MIN_SCORE`](#default_resolve_min_score)

**Classes:** [`PlatformEmbeddingsError`](#platformembeddingserror)

**Interfaces:** [`EntityResolveScope`](#entityresolvescope) · [`EntityTypeRegistration`](#entitytyperegistration) · [`KnowledgeDocumentSummary`](#knowledgedocumentsummary) · [`KnowledgeFilter`](#knowledgefilter) · [`KnowledgeSearchToolOptions`](#knowledgesearchtooloptions) · [`ListKnowledgeDocumentsInput`](#listknowledgedocumentsinput) · [`PlatformDocumentInput`](#platformdocumentinput) · [`PlatformDocumentResult`](#platformdocumentresult) · [`PluginIngestFileInput`](#pluginingestfileinput) · [`PluginIngestResult`](#pluginingestresult) · [`PluginIngestTextInput`](#pluginingesttextinput) · [`SearchKnowledgeHit`](#searchknowledgehit) · [`SearchKnowledgeInput`](#searchknowledgeinput) · [`SearchKnowledgeResult`](#searchknowledgeresult)

**Types:** [`EntityResolver`](#entityresolver) · [`SearchKnowledgeContext`](#searchknowledgecontext)

## DEFAULT_RESOLVE_MIN_SCORE

const. Declared in `packages/kit-ai/src/knowledge/facts/internal/resolve.ts`.

`pg_trgm`'s own default `similarity_threshold`.

```ts
const DEFAULT_RESOLVE_MIN_SCORE = 0.3
```

## defaultEntityResolver

function. Declared in `packages/kit-ai/src/knowledge/facts/internal/resolve.ts`.

The resolver a registration with a table gets when it brings none.

```ts
function defaultEntityResolver( reg: EntityTypeRegistration, minScore = DEFAULT_RESOLVE_MIN_SCORE ): EntityResolver
```

## deleteIngestedDocument

function.

The item is gone upstream.

```ts
async function deleteIngestedDocument( ctx: PluginContext, input: { tenantId: string; source: string; externalId: string } ): Promise<boolean>
```

## EntityResolver

type. Declared in `packages/kit-ai/src/knowledge/facts/types.ts`.

Maps a mention ("Brightside", "order 1042") to candidate rows of the type, best first, every one in `scope.access.tenantId`.

```ts
type EntityResolver = ( name: string, scope: EntityResolveScope ) => Promise<readonly EntityCandidate[]>
```

## EntityResolveScope

interface. Declared in `packages/kit-ai/src/knowledge/facts/types.ts`.

What a resolver is given besides the mention.

```ts
interface EntityResolveScope
```

- `db: Database`
- `access: AccessScope` — The tenant is `access.tenantId` — a resolver never takes one from anywhere else.
- `limit: number` — At most this many candidates, best first.

## EntityTypeRegistration

interface. Declared in `packages/kit-ai/src/knowledge/facts/types.ts`.

One registered entity type.

```ts
interface EntityTypeRegistration<F extends EntityFactsSchema = EntityFactsSchema> extends EntityTypeDeclaration<F>
```

- `table?: PgTable`
- `idColumn?: AnyPgColumn`
- `labelColumn?: AnyPgColumn`
- `aliasColumns?: readonly AnyPgColumn[]`
- `resolve?: EntityResolver`
- `mentions?: EntityResolver`

Inherited from `EntityTypeDeclaration` (`packages/kit-contracts/src/ai/knowledge-facts.ts`):

- `type: string`
- `label: string` — Shown to people.
- `facts: F`
- `refs?: Partial<Record<keyof F['shape'] & string, string>>` — Keys whose value NAMES an entity of another registered type — `{ account_manager: 'sales.person' }`.

## ingestDocument

function.

Index text.

```ts
async function ingestDocument( ctx: IngestContext, input: PluginIngestTextInput ): Promise<PluginIngestResult>
```

## ingestDocumentFile

function.

Store a file in R2 and index it — text-like types now, binary ones (PDF, Office…) through the `document.convert` job.

```ts
async function ingestDocumentFile( ctx: PluginContext, input: PluginIngestFileInput ): Promise<PluginIngestResult>
```

## ingestPlatformDocument

function.

Write (or re-write) a PLATFORM document — one every tenant can read, describing the app itself.

```ts
async function ingestPlatformDocument( ctx: JobCtx | CronCtx, input: PlatformDocumentInput ): Promise<PlatformDocumentResult>
```

## KnowledgeDocumentSummary

interface.

One knowledge document as a list shows it.

```ts
interface KnowledgeDocumentSummary
```

- `id: string`
- `title: string`
- `source: string | null`
- `externalId: string | null`
- `createdAt: Date`
- `updatedAt: Date`

## KnowledgeFilter

interface. Declared in `packages/kit-ai/src/knowledge/internal/retrieval.ts`.

What a caller on the server may narrow a search by.

```ts
interface KnowledgeFilter extends SearchFilters
```

- `sourcePrefixes?: readonly string[]`

## knowledgeSearchTool

function.

The kit's `search_knowledge` tool, narrowed to the documents `filters` matches on every call.

```ts
async function knowledgeSearchTool( ctx: AgentToolContext, options: KnowledgeSearchToolOptions ): Promise<Tool>
```

## KnowledgeSearchToolOptions

interface.

What `knowledgeSearchTool` builds a tool from.

```ts
interface KnowledgeSearchToolOptions
```

- `name: string` — The tool's name, in the unit's namespace (`orders_search_policies`).
- `description: string` — One sentence telling the model what it searches ("Search the HR policies.").
- `filters: KnowledgeFilter` — The documents it searches; at least one field must narrow.

## listKnowledgeDocuments

function.

The caller's tenant documents whose `source` starts with `sourcePrefix`, as its `AccessScope` may read them (the same predicate as the document viewer, so a hidden document is simply absent), by title.

```ts
async function listKnowledgeDocuments( ctx: Pick<PluginContext, 'db'> & { scope: AccessScope }, input: ListKnowledgeDocumentsInput ): Promise<KnowledgeDocumentSummary[]>
```

## ListKnowledgeDocumentsInput

interface.

```ts
interface ListKnowledgeDocumentsInput
```

- `sourcePrefix: string` — Only documents whose `source` starts with this (`wiki:`).
- `limit?: number` — Most rows answered (default and ceiling 500).

## PlatformDocumentInput

interface.

```ts
interface PlatformDocumentInput
```

- `source: string` — `<plugin id>:<kind>` — the plugin's own id; refused otherwise.
- `externalId: string` — The document's stable id within `source` (a guide page's path).
- `title: string`
- `text: string` — Markdown or plain text.

## PlatformDocumentResult

interface. Declared in `packages/kit-ai/src/knowledge/documents/internal/platform-documents.ts`.

```ts
interface PlatformDocumentResult
```

- `documentId: string`
- `status: 'created' | 'updated' | 'unchanged'` — `unchanged` = same title and text, already embedded by today's platform model.
- `chunkCount: number`

## PlatformEmbeddingsError

class. Declared in `packages/kit-ai/src/knowledge/documents/internal/platform-documents.ts`.

503 `platform_embeddings_not_configured`.

```ts
class PlatformEmbeddingsError extends ServiceUnavailableError
```

- `constructor()`

## PluginIngestFileInput

interface.

```ts
interface PluginIngestFileInput extends IngestCommon
```

- `userId: string` — Required for a file.
- `file: Blob`
- `filename: string` — Drives the media type (with `file.type`), the default title and the storage key.

Inherited from `IngestCommon` (`packages/kit-sdk/src/knowledge.ts`):

- `tenantId: string` — The organisation the document belongs to.
- `source: string` — `<plugin id>:<kind>` — `m365:mail`.
- `externalId?: string` — The item's id upstream.
- `title?: string` — The document's title, shown in search results and citations.
- `visibility?: ResourceVisibility` — Defaults to `tenant`.
- `groupIds?: readonly string[]` — Only with `visibility: 'groups'`; each must be a group of `tenantId`.
- `domain?: string` — Put the document in this UNIT's collection rather than the organisation's.
- `reviewerUserId?: string | null` — The person who connected the integration.
- `writtenAt?: Date` — When the item was written upstream.

## PluginIngestResult

interface.

What an ingest answers.

```ts
interface PluginIngestResult
```

- `documentId: string`
- `mode: IngestResult['mode']`
- `status: IngestResult['document']['status']`
- `deduplicated: boolean` — An ingest without `externalId` found the same text already indexed as a tenant-wide document of the same source, and `documentId` is THAT document (nothing was written).

## PluginIngestTextInput

interface.

```ts
interface PluginIngestTextInput extends IngestCommon
```

- `userId: string | null` — The app user this belongs to (matched from the upstream owner), or null for the organisation.
- `title: string` — The document's title, shown in search results and citations.
- `text: string` — The plain text to chunk, embed and index.
- `contentType?: string` — The type the text came from (`text/markdown`, say), recorded on the document.

Inherited from `IngestCommon` (`packages/kit-sdk/src/knowledge.ts`):

- `tenantId: string` — The organisation the document belongs to.
- `source: string` — `<plugin id>:<kind>` — `m365:mail`.
- `externalId?: string` — The item's id upstream.
- `title?: string` — The document's title, shown in search results and citations.
- `visibility?: ResourceVisibility` — Defaults to `tenant`.
- `groupIds?: readonly string[]` — Only with `visibility: 'groups'`; each must be a group of `tenantId`.
- `domain?: string` — Put the document in this UNIT's collection rather than the organisation's.
- `reviewerUserId?: string | null` — The person who connected the integration.
- `writtenAt?: Date` — When the item was written upstream.

## prunePlatformDocuments

function.

Delete the platform documents of `source` whose `externalId` is not in `keepExternalIds` — what a sync calls after ingesting the current set.

```ts
async function prunePlatformDocuments( ctx: JobCtx | CronCtx, input: { source: string; keepExternalIds: readonly string[] } ): Promise<number>
```

## readKnowledgeDocumentText

function.

One document's whole text, read window by window through the kit's one reader under the caller's scope.

```ts
async function readKnowledgeDocumentText( ctx: Pick<PluginContext, 'db'> & { scope: AccessScope }, documentId: string ): Promise<string | null>
```

## searchKnowledge

function.

The kit's hybrid knowledge search, for a plugin.

```ts
async function searchKnowledge( ctx: Pick<PluginContext, 'db' | 'config' | 'actor'> & { scope: AccessScope platform: Pick<PluginPlatform, 'ai'> } & Partial<Pick<PluginContext, 'logger'>>, input: SearchKnowledgeInput ): Promise<SearchKnowledgeResult>
```

## SearchKnowledgeContext

type.

What `searchKnowledge` reads of its context.

```ts
type SearchKnowledgeContext = Pick<PluginContext, 'db' | 'config' | 'env' | 'actor'> & Partial<Pick<PluginContext, 'platform'>> & { scope: AccessScope }
```

From [`PluginContext`](types.md#plugincontext), only `db`, `config`, `env`, `actor`.

Also:

- `scope: AccessScope`

## SearchKnowledgeHit

interface.

```ts
interface SearchKnowledgeHit
```

- `documentId: string`
- `source: string | null`
- `externalId: string | null`
- `title: string`
- `text: string` — The whole passage.
- `seq: number` — Passage n of its document, from 0.
- `charOffset: number | null`
- `headingPath: string | null` — The headings the passage sits under, joined with ` › `; null when none.
- `page: number | null` — Page of the source document; null when unknown.
- `score: number` — RRF score — higher is better, not a similarity.
- `denseRank: number | null`
- `lexicalRank: number | null`
- `rerankScore: number | null` — The reranker's relevance score (0–1, its scale per model) when one ordered the hits, else null.
- `platform: boolean` — A platform document (readable by every tenant), not one of this organisation's.

## SearchKnowledgeInput

interface.

```ts
interface SearchKnowledgeInput
```

- `query: string`
- `limit?: number` — Passages to return, 1..`SEARCH_MAX_LIMIT` (default 10).
- `sources?: readonly string[]` — Narrow the caller's TENANT documents to these sources; `[]` = no tenant documents.
- `platformSources?: readonly string[]` — Also search these PLATFORM sources (each `<plugin id>:<kind>`).
- `filters?: KnowledgeFilter` — Narrow further, by what a document records (`KnowledgeFilter`: exact sources, source prefixes, content types, the dates added).
- `signal?: AbortSignal`

## SearchKnowledgeResult

interface.

```ts
interface SearchKnowledgeResult
```

- `hits: SearchKnowledgeHit[]`
- `semantic: 'used' | 'unavailable'` — `unavailable` = some corpus was searched by keyword only (no embedder for it).
- `rerank: { applied: boolean; model?: string; reason?: string; dropped?: number }` — Whether a reranker ordered `hits` (then they are in its order), on which model — or why not (`not_configured`, `too_few`, `timeout`, `error`…).
