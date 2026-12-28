/**
 * Embeddings / retrieval contracts: the `documents` row the API returns (never the raw
 * text or vectors), the text-ingest request, and the hybrid search request/response. Retrieval
 * ships WITH this ingest path so `searchChunks` is never dead code. File uploads (the
 * `documents` target of `/api/uploads`) share the same `documents` row: the allowlist below is what the UI's
 * `<input accept>` offers and what the route answers 415 to.
 */
import { z } from 'zod'
import { groupRefSchema, resourceVisibilitySchema } from '../org/groups'
import { paginatedResponse, paginationQuerySchema } from '../pagination'

const documentStatusSchema = z.enum(['pending', 'indexed', 'failed'])
export type DocumentStatus = z.infer<typeof documentStatusSchema>

/**
 * The day a document was written (`YYYY-MM-DD`), as a person or a caller gives it. Tomorrow is let
 * through: it may already be that day where they are.
 */
export const writtenOnSchema = z.iso
  .date()
  .refine(day => Date.parse(day) <= Date.now() + 24 * 60 * 60 * 1000, 'This date is in the future')

export const documentSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  ownerUserId: z.string().uuid().nullable(),
  title: z.string(),
  /** Where the text came from: `upload`, `agent:summarize-text`, a URL … free text. */
  source: z.string().nullable(),
  /** The ORIGINAL media type: `text/plain` for pasted text, `application/pdf` for an uploaded PDF … */
  contentType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  /** The `files` row holding the uploaded original (download at `filePath(fileId)`), null for pasted text. */
  fileId: z.string().uuid().nullable(),
  chunkCount: z.number().int().nonnegative(),
  status: documentStatusSchema,
  error: z.string().nullable(),
  /** `tenant` = every member; `groups` = only `groups` below, plus the owner and admins. */
  visibility: resourceVisibilitySchema,
  /** The groups it is shared with — empty under `tenant`, and empty under `groups` means private. */
  groups: z.array(groupRefSchema),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  /**
   * When it was written: what its author, its source or a person said, else when this text was added.
   * Facts read from it count as learned then. Absent: an older server.
   */
  writtenAt: z.coerce.date().optional(),
})
export type Document = z.infer<typeof documentSchema>

/** Where reading facts from a document stands, for the person asking. */
export const documentFactsStatusSchema = z.object({
  /**
   * `outdated`: read once, but its text, the model or the fact types changed since; its facts stand.
   * `unfinished`: somebody asked for it to be read again, and that reading ended without an answer.
   */
  state: z.enum(['read', 'waiting', 'unread', 'outdated', 'unfinished']),
  /** The current facts read from it: not a replaced or rejected one. */
  count: z.number().int().nonnegative(),
  /** How many of them a person still has to check. */
  review: z.number().int().nonnegative(),
})
export type DocumentFactsStatus = z.infer<typeof documentFactsStatusSchema>

/** Who added a document. */
const documentOwnerSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
})
export type DocumentOwner = z.infer<typeof documentOwnerSchema>

/** A document in the list. `facts` is absent while facts are off, and until it is indexed. */
export const documentListItemSchema = documentSchema.extend({
  facts: documentFactsStatusSchema.optional(),
  /**
   * The person who added it; null when an agent or an integration did, or the person is gone.
   * Absent: an older server.
   */
  owner: documentOwnerSchema.nullable().optional(),
})
export type DocumentListItem = z.infer<typeof documentListItemSchema>

/** One document (`GET /:id`), with how reading facts from it stands; absent as in the list. */
export const documentDetailSchema = documentSchema.extend({
  facts: documentFactsStatusSchema.optional(),
})
export type DocumentDetail = z.infer<typeof documentDetailSchema>

/**
 * What `POST /ingest` and `POST /upload` answer: the document, and whether it is one that ALREADY
 * existed. `deduplicated: true` (status `200`, not `201`) = the same text was already a
 * tenant-wide document of the same source, and that document is returned instead of a second one.
 */
export const ingestDocumentResponseSchema = documentSchema.extend({
  deduplicated: z.boolean(),
})
export type IngestDocumentResponse = z.infer<typeof ingestDocumentResponseSchema>

/** Longest text `POST /api/ai/documents/ingest` accepts (characters; ~ the 1 MB JSON body cap). */
export const INGEST_TEXT_MAX_CHARS = 500_000

/**
 * `GET /api/ai/documents/health` (admin+): the tenant's knowledge base at a glance. A document's
 * embeddings are STALE when it is `indexed`, has stored text, and at least one of its chunks was
 * embedded by a model other than `embeddingModel` (the one `resolveEmbeddings` picks today) — or by
 * no recorded model. Such a document is still found lexically but is absent from dense search
 * until `POST /reembed` (or the automatic re-embed after an embeddings-default change) rebuilds it.
 * `embeddingModel` is null when no embedder resolves, and then nothing counts as stale.
 */
export const documentsHealthSchema = z.object({
  documents: z.object({
    total: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
    indexed: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
  }),
  embeddingModel: z.string().nullable(),
  /** Documents with at least one stale chunk — the unit `document.reembed` rebuilds. */
  staleEmbeddings: z.number().int().nonnegative(),
  /** The stale chunks themselves, across those documents. */
  staleChunks: z.number().int().nonnegative(),
})
export type DocumentsHealth = z.infer<typeof documentsHealthSchema>

/**
 * `POST /api/ai/documents/reembed` (admin+) → `202`: how much is stale and whether a
 * `document.reembed` job was enqueued (`false` when nothing is stale).
 */
export const reembedResponseSchema = z.object({
  embeddingModel: z.string(),
  staleEmbeddings: z.number().int().nonnegative(),
  staleChunks: z.number().int().nonnegative(),
  enqueued: z.boolean(),
})
export type ReembedResponse = z.infer<typeof reembedResponseSchema>

/** Documents one `POST /api/ai/documents/contextualize` enqueues at most; call again for more. */
export const CONTEXTUALIZE_BACKFILL_MAX = 200

/**
 * `POST /api/ai/documents/contextualize` (admin+, `knowledge-context` flag) → `202`: one
 * `document.contextualize` job per indexed document that has a passage with no context yet, at most
 * `CONTEXTUALIZE_BACKFILL_MAX`. `remaining` counts the ones left for the next call.
 */
export const contextualizeBackfillResponseSchema = z.object({
  enqueued: z.number().int().nonnegative(),
  remaining: z.number().int().nonnegative(),
})
export type ContextualizeBackfillResponse = z.infer<typeof contextualizeBackfillResponseSchema>

/**
 * `POST /api/ai/documents/:id/retry` (owner or admin+) → `202` with the document, now `pending`:
 * an upload with no text yet goes back to `document.convert`, anything with text to
 * `document.index`. A document that is not `failed` is a `409 document_not_failed`.
 */
export const retryDocumentResponseSchema = documentSchema.extend({
  job: z.enum(['document.convert', 'document.index']),
})
export type RetryDocumentResponse = z.infer<typeof retryDocumentResponseSchema>

export const ingestTextRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  text: z.string().min(1).max(INGEST_TEXT_MAX_CHARS),
  source: z.string().trim().min(1).max(200).optional(),
  /** When it was written; today unless given. */
  writtenOn: writtenOnSchema.optional(),
  /** Defaults to `tenant`, so an ingest that says nothing is shared with the organisation. */
  visibility: resourceVisibilitySchema.optional(),
  groupIds: z.array(z.string().uuid()).max(200).optional(),
})
export type IngestTextRequest = z.infer<typeof ingestTextRequestSchema>

/** `PUT /api/ai/documents/:id/written`: correct when it was written. */
export const setDocumentWrittenRequestSchema = z.object({ writtenOn: writtenOnSchema })
export type SetDocumentWrittenRequest = z.infer<typeof setDocumentWrittenRequestSchema>

/** A comma-separated query value (`a,b`) as its de-duplicated, non-blank parts. */
const csv = z
  .string()
  .max(4000)
  .transform(v => [
    ...new Set(
      v
        .split(',')
        .map(part => part.trim())
        .filter(Boolean)
    ),
  ])

/** An `owner` filter value: the documents no person added (`owner: null` in the list). */
export const NO_DOCUMENT_OWNER = 'none'

export const DOCUMENT_SORTS = ['-createdAt', 'createdAt', 'title', '-title'] as const
export type DocumentSort = (typeof DOCUMENT_SORTS)[number]

/**
 * `review`: a fact read from it waits for a person. `unread`: every other state but
 * `read`: never read, `outdated` or `unfinished`. `waiting`: being read now.
 */
const documentFactsFilterSchema = z.enum(['review', 'unread', 'waiting'])
export type DocumentFactsFilter = z.infer<typeof documentFactsFilterSchema>

/**
 * `GET /api/ai/documents`: every filter only narrows what the reader may see. `q` matches the title
 * or the source (an upload's file name); `owner` takes people's ids and `none`, `type` media types,
 * both comma-separated; `facts` answers nothing while facts are off. Newest first unless `sort`.
 */
export const documentListQuerySchema = paginationQuerySchema.extend({
  status: documentStatusSchema.optional(),
  q: z.string().trim().min(1).max(200).optional(),
  owner: csv
    .pipe(z.array(z.union([z.string().uuid(), z.literal(NO_DOCUMENT_OWNER)])).max(50))
    .optional(),
  type: csv.pipe(z.array(z.string().max(200)).max(50)).optional(),
  facts: documentFactsFilterSchema.optional(),
  sort: z.enum(DOCUMENT_SORTS).optional(),
})
export type DocumentListQuery = z.infer<typeof documentListQuerySchema>

/** The work under way over every document the reader may see, whatever the filters and the page. */
const documentsProgressSchema = z.object({
  indexing: z.number().int().nonnegative(),
  /** Being read for facts, or waiting to be; 0 while facts are off. */
  reading: z.number().int().nonnegative(),
})
export type DocumentsProgress = z.infer<typeof documentsProgressSchema>

export const documentListResponseSchema = paginatedResponse(documentListItemSchema).extend({
  /** Absent: an older server. */
  progress: documentsProgressSchema.optional(),
})
export type DocumentListResponse = z.infer<typeof documentListResponseSchema>

export const SEARCH_MAX_LIMIT = 20

/** Most values one search filter list (`sources`, `contentTypes`) takes. */
const SEARCH_FILTER_MAX_VALUES = 50

const filterValues = z
  .array(z.string().trim().min(1).max(200))
  .min(1)
  .max(SEARCH_FILTER_MAX_VALUES)
  .optional()

/**
 * Narrowing a search by what the DOCUMENT is — every filter only ever removes hits from what the
 * reader may already see; none widens it. `sources` / `contentTypes` match `documents.source` /
 * `documents.content_type` exactly (any of the listed values); `createdFrom` / `createdTo` are
 * UTC calendar days, both inclusive. The values worth offering are `GET /facets`.
 */
const searchFiltersSchema = z
  .object({
    sources: filterValues,
    contentTypes: filterValues,
    createdFrom: z.iso.date().optional(),
    createdTo: z.iso.date().optional(),
    /** The days the documents were written, both ends included. */
    writtenFrom: z.iso.date().optional(),
    writtenTo: z.iso.date().optional(),
    /** Only documents a fact about this entity was read from. */
    about: z.object({ type: z.string().min(1).max(200), id: z.uuid() }).optional(),
  })
  .refine(f => !f.writtenFrom || !f.writtenTo || f.writtenFrom <= f.writtenTo, {
    message: 'The start date must be on or before the end date',
    path: ['writtenTo'],
  })
  .refine(f => !f.createdFrom || !f.createdTo || f.createdFrom <= f.createdTo, {
    message: 'The start date must be on or before the end date',
    path: ['createdTo'],
  })
export type SearchFilters = z.infer<typeof searchFiltersSchema>

export const searchRequestSchema = z.object({
  query: z.string().trim().min(1).max(2000),
  limit: z.number().int().min(1).max(SEARCH_MAX_LIMIT).default(10),
  /** Restrict to one document. */
  documentId: z.string().uuid().optional(),
  /** Restrict by the documents' source, type and date added. */
  filters: searchFiltersSchema.optional(),
})
export type SearchRequest = z.infer<typeof searchRequestSchema>

/** One value of a facet and how many indexed documents the reader can see carry it. */
const documentFacetValueSchema = z.object({
  value: z.string(),
  count: z.number().int().nonnegative(),
})
export type DocumentFacetValue = z.infer<typeof documentFacetValueSchema>

/**
 * `GET /api/ai/documents/facets`: what the search filters can offer — the distinct `source` and
 * `contentType` values among the INDEXED documents this reader may see, most common first, and
 * the date range they span (null with no documents). A document with no source is not listed.
 * `staleEmbeddings` is the reader-scoped counterpart of `/health`'s (which is admin-only).
 */
export const documentFacetsSchema = z.object({
  total: z.number().int().nonnegative(),
  sources: z.array(documentFacetValueSchema),
  contentTypes: z.array(documentFacetValueSchema),
  oldest: z.coerce.date().nullable(),
  newest: z.coerce.date().nullable(),
  /**
   * Of those documents, how many hold chunks embedded by a model other than the one the tenant
   * resolves today — found by keyword only until `POST /reembed` rebuilds them. 0 with no embedder.
   */
  staleEmbeddings: z.number().int().nonnegative(),
  /**
   * Of those documents, how many have no passage with a contextual prefix yet — what
   * `POST /contextualize` would fill. 0 unless the tenant has the `knowledge-context` flag.
   */
  withoutContext: z.number().int().nonnegative(),
  /**
   * What the documents list can filter by: over EVERY document the reader may see, not only the
   * indexed ones. `owners` most documents first; `unowned` counts what no person added. Absent: an
   * older server.
   */
  list: z
    .object({
      owners: z.array(documentOwnerSchema.extend({ count: z.number().int().nonnegative() })),
      unowned: z.number().int().nonnegative(),
      contentTypes: z.array(documentFacetValueSchema),
    })
    .optional(),
})
export type DocumentFacets = z.infer<typeof documentFacetsSchema>

/**
 * A `documents.source` as a person reads it: `upload` → "Uploaded or pasted", `text` → "Pasted",
 * `agent:<key>` → "<Key in words> agent" ("Summarize text agent"), a plugin's `<id>:<kind>` → its
 * kind in words, then the id (`m365:mail` → "Mail (m365)"), anything else as it is (a file name, a
 * URL).
 */
export function documentSourceLabel(source: string): string {
  if (source === 'upload') return 'Uploaded or pasted'
  if (source === 'text') return 'Pasted'
  if (source.startsWith('agent:')) {
    const words = inWords(source.slice('agent:'.length))
    return words ? `${words} agent` : 'Agent'
  }
  const [, unit, kind] = /^([a-z][a-z0-9-]*):([a-z][a-z0-9_-]*)$/i.exec(source) ?? []
  return unit && kind ? `${inWords(kind)} (${unit})` : source
}

/** `summarize-text` → "Summarize text". */
function inWords(key: string): string {
  const words = key.replace(/[-_]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const searchHitSchema = z.object({
  chunkId: z.string().uuid(),
  documentId: z.string().uuid(),
  title: z.string(),
  text: z.string(),
  /** The passage's position in its document, from 0 ("passage seq+1 of documentPassages"). */
  seq: z.number().int().nonnegative(),
  /** How many passages the document has in total. */
  documentPassages: z.number().int().nonnegative(),
  /** The markdown headings the passage sits under, joined with ` › `; null when none. */
  headingPath: z.string().nullable(),
  /** Page of the source document — null when unknown (today: always). */
  page: z.number().int().positive().nullable(),
  /**
   * Character offset of the passage in the document's text — read around it with
   * `GET`/`get_document` at this offset. Null when it cannot be located (re-chunked since).
   */
  charOffset: z.number().int().nonnegative().nullable(),
  /** Reciprocal-rank-fusion score — higher is better; NOT a cosine similarity. */
  score: z.number(),
  /** 1-based position in the answer — the reranked order when a reranker ran, else the fused one. */
  rank: z.number().int().positive(),
  /** Which signal(s) found it: 1-based rank in that list, or null. */
  denseRank: z.number().int().positive().nullable(),
  lexicalRank: z.number().int().positive().nullable(),
  /**
   * The reranker's relevance score in [0, 1] (every reranker is mapped onto that scale); null
   * when no reranker ran — none configured, too few candidates, or it failed or timed out.
   */
  rerankScore: z.number().min(0).max(1).nullable(),
})
export type SearchHit = z.infer<typeof searchHitSchema>

/**
 * Whether the keyword half of a search had anything to look for: `no_terms` = every word of the
 * query is a stopword of the search's text configuration (or there was no word at all), so only
 * meaning-based search could answer. Decided by Postgres, never by a word list in a client.
 */
const searchLexicalSchema = z.enum(['used', 'no_terms'])
export type SearchLexical = z.infer<typeof searchLexicalSchema>

export const searchResponseSchema = z.object({
  query: z.string(),
  hits: z.array(searchHitSchema),
  lexical: searchLexicalSchema,
  /** The documents the hits are from, each once. Absent: an older server. */
  documents: z.array(documentSchema).optional(),
})
export type SearchResponse = z.infer<typeof searchResponseSchema>

// ---- File upload -----------------------------------------------------------------------------

/**
 * What the `documents` upload target accepts. `text` types are decoded as UTF-8 and indexed like
 * pasted text; `convert` types go through Workers AI Markdown Conversion (`env.AI.toMarkdown`) in
 * the `document.convert` job. Images are deliberately absent: their conversion runs two AI models
 * and bills, and OCR is not a v1 promise. Extend per app.
 */
export const DOCUMENT_UPLOAD_TYPES = {
  'text/plain': { extensions: ['.txt', '.text'], kind: 'text', label: 'Text' },
  'text/markdown': { extensions: ['.md', '.markdown'], kind: 'text', label: 'Markdown' },
  'text/csv': { extensions: ['.csv'], kind: 'text', label: 'CSV' },
  'application/json': { extensions: ['.json'], kind: 'text', label: 'JSON' },
  'application/pdf': { extensions: ['.pdf'], kind: 'convert', label: 'PDF' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    extensions: ['.docx'],
    kind: 'convert',
    label: 'Word',
  },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    extensions: ['.xlsx'],
    kind: 'convert',
    label: 'Excel',
  },
  'application/vnd.ms-excel': { extensions: ['.xls'], kind: 'convert', label: 'Excel' },
  'application/vnd.oasis.opendocument.text': {
    extensions: ['.odt'],
    kind: 'convert',
    label: 'OpenDocument',
  },
  'application/vnd.oasis.opendocument.spreadsheet': {
    extensions: ['.ods'],
    kind: 'convert',
    label: 'OpenDocument',
  },
  'text/html': { extensions: ['.html', '.htm'], kind: 'convert', label: 'HTML' },
  'application/xml': { extensions: ['.xml'], kind: 'convert', label: 'XML' },
} as const satisfies Record<
  string,
  { extensions: readonly string[]; kind: 'text' | 'convert'; label: string }
>

type DocumentUploadMimeType = keyof typeof DOCUMENT_UPLOAD_TYPES
type DocumentUploadKind = (typeof DOCUMENT_UPLOAD_TYPES)[DocumentUploadMimeType]['kind']

export interface DocumentUploadType {
  contentType: DocumentUploadMimeType
  kind: DocumentUploadKind
  label: string
}

/** Every extension in the allowlist — the `<input accept>` value. */
export const DOCUMENT_UPLOAD_ACCEPT = Object.values(DOCUMENT_UPLOAD_TYPES)
  .flatMap(t => t.extensions)
  .join(',')

export function isDocumentUploadMimeType(type: string): type is DocumentUploadMimeType {
  return Object.hasOwn(DOCUMENT_UPLOAD_TYPES, type)
}

/** Declared types a browser sends when it does not know better — fall back to the extension. */
const UNKNOWN_TYPES = new Set(['', 'application/octet-stream'])

/** `text/xml` is how some browsers declare `.xml`; the converter wants `application/xml`. */
const TYPE_ALIASES: Record<string, DocumentUploadMimeType> = {
  'text/xml': 'application/xml',
  'application/x-markdown': 'text/markdown',
}

/**
 * Resolve the accepted media type of an upload from the client's declared `Content-Type` and the
 * filename. Browsers send `''` for `.md` and `application/octet-stream` for anything unfamiliar,
 * so the extension decides in those cases; a declared type must otherwise be on the allowlist.
 * `null` = not accepted (the route answers 415).
 */
export function resolveDocumentUploadType(
  filename: string,
  declaredType: string | null | undefined
): DocumentUploadType | null {
  const declared = (declaredType ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  const aliased = TYPE_ALIASES[declared] ?? declared
  if (!UNKNOWN_TYPES.has(aliased)) {
    if (!isDocumentUploadMimeType(aliased)) return null
    const entry = DOCUMENT_UPLOAD_TYPES[aliased]
    return { contentType: aliased, kind: entry.kind, label: entry.label }
  }
  const dot = filename.lastIndexOf('.')
  const ext = dot >= 0 ? filename.slice(dot).toLowerCase() : ''
  for (const [contentType, entry] of Object.entries(DOCUMENT_UPLOAD_TYPES)) {
    if ((entry.extensions as readonly string[]).includes(ext)) {
      return {
        contentType: contentType as DocumentUploadMimeType,
        kind: entry.kind,
        label: entry.label,
      }
    }
  }
  return null
}

/** The label the UI shows for a document's `contentType` (`PDF`, `Markdown`, …); `Text` when unknown. */
export function documentTypeLabel(contentType: string): string {
  const base = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
  return isDocumentUploadMimeType(base) ? DOCUMENT_UPLOAD_TYPES[base].label : 'Text'
}

/** The `fields` of a `documents` upload (`POST /api/uploads`), checked before the URL is signed. */
export const uploadDocumentFieldsSchema = z.object({
  /** Defaults to the filename without its extension. */
  title: z.string().trim().min(1).max(200).optional(),
  /** Defaults to the sanitised filename. */
  source: z.string().trim().min(1).max(200).optional(),
  /** When it was written; today unless given. */
  writtenOn: writtenOnSchema.optional(),
  visibility: resourceVisibilitySchema.optional(),
  groupIds: z.array(z.string().uuid()).max(200).optional(),
})
export type UploadDocumentFields = z.infer<typeof uploadDocumentFieldsSchema>

/** Client-side mirror of the route's 415/413/400 — a message to show, or null when acceptable. */
export function validateDocumentFile(
  file: { name: string; type: string; size: number },
  maxBytes: number
): string | null {
  if (!resolveDocumentUploadType(file.name, file.type)) {
    return 'Choose a PDF, Word, Excel, OpenDocument, HTML, XML, CSV, JSON, Markdown or text file'
  }
  if (file.size === 0) return 'That file is empty'
  if (file.size > maxBytes) {
    return `Files must be ${Math.round(maxBytes / (1024 * 1024))} MB or smaller`
  }
  return null
}

// ---- Reading a document ------------------------------------------------------------------------

/**
 * `GET /api/ai/documents/:id/content?offset=&maxChars=` — a character window over the document's
 * text (pasted text, or the converted markdown of an upload). The same shape the `get_document`
 * agent tool returns, minus its `hint`: one service builds both
 * (`packages/kit-ai/src/knowledge/documents/document-content.ts`). A document with no text yet is a
 * 409 (`document_not_converted` / `document_conversion_failed`), never an empty window — "no text"
 * and "an empty document" are different answers.
 */
export const documentContentSchema = z.object({
  documentId: z.string().uuid(),
  title: z.string(),
  source: z.string().nullable(),
  contentType: z.string(),
  status: documentStatusSchema,
  /** Characters in the WHOLE document, not this window. */
  totalChars: z.number().int().nonnegative(),
  /** How many passages the document was split into. */
  passages: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  returnedChars: z.number().int().nonnegative(),
  text: z.string(),
  hasMore: z.boolean(),
  nextOffset: z.number().int().nonnegative().nullable(),
})
export type DocumentContent = z.infer<typeof documentContentSchema>

/** Characters per window when the caller does not say (~5 000 tokens at 4 chars per token). */
export const DOCUMENT_WINDOW_CHARS = 20_000
/** The ceiling one `GET /:id/content` may return (~12 500 tokens; the same cap as an agent run). */
export const DOCUMENT_WINDOW_MAX_CHARS = 50_000

export const documentContentQuerySchema = z.object({
  offset: z.coerce.number().int().min(0).default(0),
  maxChars: z.coerce
    .number()
    .int()
    .min(1)
    .max(DOCUMENT_WINDOW_MAX_CHARS)
    .default(DOCUMENT_WINDOW_CHARS),
})
export type DocumentContentQuery = z.infer<typeof documentContentQuerySchema>

/**
 * Where a window starts: an arbitrary offset snapped DOWN to a multiple of the window size, so a
 * deep link (`?offset=41207`) and a reader paging with Previous/Next land on the same window and
 * share one cache entry instead of fetching a near-duplicate. Pure.
 */
export function windowStart(offset: number, size = DOCUMENT_WINDOW_CHARS): number {
  if (!Number.isFinite(offset) || offset <= 0) return 0
  return Math.floor(offset / size) * size
}

/**
 * `GET /api/ai/documents/:id/passages` — the stored chunks, ordered by `seq`. The embedding is
 * never on the wire: the route names its columns so a later `select()` widening cannot leak it.
 */
export const documentPassageSchema = z.object({
  id: z.string().uuid(),
  documentId: z.string().uuid(),
  seq: z.number().int().nonnegative(),
  tokenCount: z.number().int().nonnegative(),
  /** Where the passage sits in the document's text; null when it cannot be located (re-chunked). */
  charOffset: z.number().int().nonnegative().nullable(),
  text: z.string(),
})
export type DocumentPassage = z.infer<typeof documentPassageSchema>

// ---- The document card -------------------------------------------------------------------------

/** How much of a document's text the card shows. */
export const DOCUMENT_EXCERPT_CHARS = 320

/**
 * The compact representation of a document — the Knowledge list, a Search result header, a chat
 * or agent citation. **`excerpt` is the first `DOCUMENT_EXCERPT_CHARS` characters of the text,
 * whitespace-collapsed — not a summary and not a thumbnail**: there is no `documents.summary`
 * column and no server-side rasterisation on Workers, so a converted PDF's excerpt is usually its
 * cover page, and it is `null` while a document is `pending` or `failed`.
 */
export const documentCardSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  /**
   * `documentTypeLabel(contentType)` — "PDF", "Markdown", … **Null when the builder does not know**:
   * a card derived from a `search_knowledge` result has the title and the passage count and nothing
   * else, and guessing "Text" for a PDF is worse than saying nothing. Same for `contentType` and
   * `sizeBytes`; the card omits what it is not told.
   */
  typeLabel: z.string().nullable(),
  contentType: z.string().nullable(),
  status: documentStatusSchema,
  excerpt: z.string().nullable(),
  passages: z.number().int().nonnegative(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  /** The uploaded original, downloadable at `filePath(fileId)`; null for pasted text. */
  fileId: z.string().uuid().nullable(),
  /** `documentPath(id)` — so a consumer never has to know the viewer's route. */
  href: z.string(),
})
export type DocumentCard = z.infer<typeof documentCardSchema>

/** The ONE place the viewer's route is written. Deep links carry the passage they came from. */
export function documentPath(
  id: string,
  options: {
    offset?: number | null
    /** Where the linked span ENDS (a fact's quote): the viewer marks `offset`…`end` only. */
    end?: number | null
    chunk?: string | null
    q?: string | null
    tab?: string
  } = {}
): string {
  const params = new URLSearchParams()
  if (options.tab) params.set('tab', options.tab)
  if (typeof options.offset === 'number' && options.offset >= 0) {
    params.set('offset', String(options.offset))
    if (typeof options.end === 'number' && options.end > options.offset) {
      params.set('end', String(options.end))
    }
  }
  if (options.chunk) params.set('chunk', options.chunk)
  if (options.q) params.set('q', options.q)
  const query = params.toString()
  return `/documents/${id}${query ? `?${query}` : ''}`
}

/** Build a card from a `documents` row the caller already has (no request). */
export function documentCardFromDocument(
  doc: Document,
  excerpt: string | null = null
): DocumentCard {
  return {
    id: doc.id,
    title: doc.title,
    typeLabel: documentTypeLabel(doc.contentType),
    contentType: doc.contentType,
    status: doc.status,
    excerpt,
    passages: doc.chunkCount,
    sizeBytes: doc.sizeBytes,
    fileId: doc.fileId,
    href: documentPath(doc.id),
  }
}

// ---- Document cards from a knowledge tool's answer ---------------------------------------

/**
 * The built-in knowledge tools, named ONCE. The server's tool modules and the chat UI's
 * labels both read these, so a rename cannot leave one of them behind.
 */
export const KNOWLEDGE_TOOLS = {
  search: 'search_knowledge',
  get: 'get_document',
  list: 'list_documents',
  /** Knowledge facts — offered only to a tenant with the `knowledge-facts` flag. */
  facts: 'lookup_facts',
} as const

/** Whitespace-collapsed head of a text, ellipsised. Pure; `null` in, `null` out. */
export function documentExcerpt(
  text: string | null | undefined,
  max = DOCUMENT_EXCERPT_CHARS
): string | null {
  if (!text) return null
  const collapsed = text.replace(/\s+/g, ' ').trim()
  if (!collapsed) return null
  return collapsed.length <= max ? collapsed : `${collapsed.slice(0, max - 1).trimEnd()}…`
}

/**
 * The three tools' answers, read loosely enough to survive a retune. Only the fields a card needs
 * are named; everything else is ignored on purpose, because `search-knowledge.ts` reserves the
 * right to change the rest for context budgets.
 */
const searchToolResultShape = z.object({
  documents: z.array(
    z.object({
      documentId: z.string().uuid(),
      title: z.string(),
      totalPassages: z.number().int().nonnegative().optional(),
      /** A platform document (a plugin's user guide): no card, the documents page cannot open it. */
      platform: z.literal(true).optional(),
    })
  ),
})

/** The facts a `lookup_facts` answer (or `search_knowledge`'s `facts` block) cited — their sources. */
const factGroupsShape = z.array(
  z.object({
    facts: z.array(z.object({ documentId: z.string().uuid(), documentTitle: z.string() })),
  })
)
const factsToolResultShape = z.object({
  entities: factGroupsShape,
  referencedBy: factGroupsShape.optional(),
})
const searchFactsShape = z.object({ facts: factGroupsShape })

const listToolResultShape = z.object({
  documents: z.array(
    z.object({
      documentId: z.string().uuid(),
      title: z.string(),
      contentType: z.string().optional(),
      passages: z.number().int().nonnegative().optional(),
    })
  ),
})

const getToolResultShape = z.object({
  documentId: z.string().uuid(),
  title: z.string(),
  contentType: z.string().optional(),
  status: documentStatusSchema.optional(),
  passages: z.number().int().nonnegative().optional(),
  text: z.string().optional(),
})

function cardFromTool(input: {
  id: string
  title: string
  contentType?: string
  status?: DocumentStatus
  passages?: number
  excerpt?: string | null
}): DocumentCard {
  return {
    id: input.id,
    title: input.title,
    // Unknown rather than guessed: labelling a PDF "Text" is worse than labelling it nothing.
    typeLabel: input.contentType ? documentTypeLabel(input.contentType) : null,
    contentType: input.contentType ?? null,
    // Only indexed documents are searchable or readable, so that is the honest default here.
    status: input.status ?? 'indexed',
    excerpt: documentExcerpt(input.excerpt ?? null),
    passages: input.passages ?? 0,
    // A tool result carries no size and no original; the card omits both rather than render zero.
    sizeBytes: null,
    fileId: null,
    href: documentPath(input.id),
  }
}

/**
 * The documents a knowledge tool's answer named, as cards — the payload of `CUSTOM kit.document`.
 * PURE: it reads JSON the tool already returned and NEVER queries, so it cannot widen tenant
 * scope, and `safeParse` means a retuned tool degrades to "no cards" rather than a crash.
 *
 * It lives here because FOUR callers need the same answer: the chat stream (the tool's JSON
 * string), the agent-run projection (the already-parsed, summarised object stored on the event
 * row), and the UI rendering a PERSISTED message from `messages.toolCalls`. One function is what
 * makes a live chat, a reloaded thread and a finished run show the same cards. Duplicate ids
 * within one result collapse — a document with three matching passages is one card.
 */
export function documentCardsFromToolResult(toolName: string, result: unknown): DocumentCard[] {
  let parsed: unknown = result
  if (typeof result === 'string') {
    try {
      parsed = JSON.parse(result)
    } catch {
      return []
    }
  }
  if (parsed === null || parsed === undefined) return []
  const cards: DocumentCard[] = []
  if (toolName === KNOWLEDGE_TOOLS.search) {
    const search = searchToolResultShape.safeParse(parsed)
    if (!search.success) return []
    for (const doc of search.data.documents) {
      // A platform document is shared by every workspace and lives outside the documents page,
      // so a card would link to a 404. Its passages still reach the model through the result.
      if (doc.platform) continue
      cards.push(
        cardFromTool({ id: doc.documentId, title: doc.title, passages: doc.totalPassages })
      )
    }
    // The facts block cites documents too — the source of each fact.
    const facts = searchFactsShape.safeParse(parsed)
    if (facts.success) {
      for (const group of facts.data.facts) {
        for (const f of group.facts)
          cards.push(cardFromTool({ id: f.documentId, title: f.documentTitle }))
      }
    }
  } else if (toolName === KNOWLEDGE_TOOLS.facts) {
    const result = factsToolResultShape.safeParse(parsed)
    if (!result.success) return []
    for (const group of [...result.data.entities, ...(result.data.referencedBy ?? [])]) {
      for (const f of group.facts)
        cards.push(cardFromTool({ id: f.documentId, title: f.documentTitle }))
    }
  } else if (toolName === KNOWLEDGE_TOOLS.list) {
    const list = listToolResultShape.safeParse(parsed)
    if (!list.success) return []
    for (const doc of list.data.documents) {
      cards.push(
        cardFromTool({
          id: doc.documentId,
          title: doc.title,
          contentType: doc.contentType,
          passages: doc.passages,
        })
      )
    }
  } else if (toolName === KNOWLEDGE_TOOLS.get) {
    const doc = getToolResultShape.safeParse(parsed)
    if (!doc.success) return []
    cards.push(
      cardFromTool({
        id: doc.data.documentId,
        title: doc.data.title,
        contentType: doc.data.contentType,
        status: doc.data.status,
        passages: doc.data.passages,
        // The window the model was shown IS the honest excerpt for this card.
        excerpt: doc.data.text ?? null,
      })
    )
  }
  const seen = new Set<string>()
  return cards.filter(c => {
    if (seen.has(c.id)) return false
    seen.add(c.id)
    return true
  })
}

/** Every card a persisted assistant message's `toolCalls` imply, in call order. */
export function documentCardsFromToolCalls(
  calls: readonly { name: string; result?: string }[] | null | undefined
): DocumentCard[] {
  const cards: DocumentCard[] = []
  const seen = new Set<string>()
  for (const call of calls ?? []) {
    for (const card of documentCardsFromToolResult(call.name, call.result)) {
      if (seen.has(card.id)) continue
      seen.add(card.id)
      cards.push(card)
    }
  }
  return cards
}
