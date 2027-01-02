/**
 * The tenant knowledge base as a PERSON acts on it — everything `routes/ai-documents.ts` answers:
 * ingest, the list, search, facets, upkeep (health, re-embed, contextual-prefix backfill), one
 * document's reads, delete, retry and visibility. Each entry point applies the rules itself, so a
 * route that calls it cannot skip one:
 *
 * - its CASL action first, from the `auth.ability` it is handed (`assertCan`: `create`, `read` or
 *   `manage Document`), before any query — then a raw path id's shape (`requireUuid`), so the
 *   403-before-404 order is the route's old one;
 * - the tenant predicate (`tenantId` from the auth context, never the request) ANDed with the
 *   reader's visibility predicate (`visibleDocuments`, from `accessScopeOf(auth)`) on every read; a
 *   document this reader may not see is the SAME 404 as one that does not exist;
 * - who may delete, retry or re-share a document: its owner, or `delete` / `manage Document`.
 *
 * Effects are capabilities the caller passes: `defer` (activity rows, after the response),
 * `realtime` (the visibility nudge), the `JOBS_QUEUE` binding, R2 as a `StorageService` (or null
 * when the Worker has none), and the platform's hosted models (`platform.ai`) for the embedder. The raw text and the vectors
 * never leave through here: a read is one character window, a passage page or a card.
 */

import {
  CONTEXTUALIZE_BACKFILL_MAX,
  type ContextualizeBackfillResponse,
  type Document,
  type DocumentCard,
  type DocumentContent,
  type DocumentContentQuery,
  type DocumentDetail,
  type DocumentFacets,
  type DocumentListItem,
  type DocumentListQuery,
  type DocumentPassage,
  type DocumentSort,
  type DocumentsHealth,
  type DocumentsProgress,
  type IngestDocumentResponse,
  type IngestTextRequest,
  NO_DOCUMENT_OWNER,
  type ReembedResponse,
  type RetryDocumentResponse,
  type SearchRequest,
  type SearchResponse,
  type SetDocumentWrittenRequest,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { SetVisibilityRequest } from '@rocketflare/kit-contracts/org/groups'
import type { PaginationQuery } from '@rocketflare/kit-contracts/pagination'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { containsPattern } from '@rocketflare/kit-core/db/internal/like'
import { newestFirst } from '@rocketflare/kit-core/db/internal/order'
import { hasFeature } from '@rocketflare/kit-core/features/internal/flags'
import { deleteStoredFile, type StorageService } from '@rocketflare/kit-core/files/internal/storage'
import { files } from '@rocketflare/kit-core/files/internal/tables/files'
import { ConflictError, ForbiddenError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import { pageWindow } from '@rocketflare/kit-core/http/pagination'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import { requireJobsQueue, type ValidatedJobs } from '@rocketflare/kit-core/jobs/internal/producer'
import type { Tracer } from '@rocketflare/kit-core/observability/internal/tracer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import {
  type AccessScope,
  accessScopeOf,
  grantsOn,
  resolveRequestedVisibility,
  setGroupsOn,
} from '@rocketflare/kit-core/permissions/internal/access'
import { assertCan, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import {
  nudge,
  type Realtime,
  realtimeEvent,
} from '@rocketflare/kit-core/realtime/internal/realtime'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  ilike,
  inArray,
  isNotNull,
  max,
  min,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import type { AiConfig } from '../../config'
import { AiNotConfiguredError } from '../../models/internal/errors'
import { resolveEmbeddingsModel } from '../../models/internal/resolve'
import { KNOWLEDGE_FACTS_FEATURE } from '../facts/internal/extract'
import { documentHasOpenFact, readDocumentsFactsStatus } from '../facts/internal/facts-read'
import { type EntityTypeUnit, knowledgeEntityTypes } from '../facts/internal/registry'
import { currentReader } from '../facts/reader'
import { deleteDocumentsWithFacts } from '../facts/remove'
import { readingStands, redateDocument } from '../facts/unread'
import type { AiKnowledgeDatabase } from '../internal/database'
import { searchKnowledgeChunks } from '../internal/retrieval'
import { type DocumentRow, documents } from '../tables/documents'
import { listDocumentPassages, readDocumentCard, readDocumentWindow } from './document-content'
import { documentVisibility, visibleDocuments } from './document-visibility'
import { ingestText, toDocument, writtenAtOf } from './ingest'
import {
  countVisibleWithoutContext,
  enqueueContextualizeBackfill,
  KNOWLEDGE_CONTEXT_FEATURE,
} from './internal/contextualize'
import {
  countVisibleStaleDocuments,
  documentsHealth,
  enqueueReembed,
  retryFailedDocument,
} from './reindex'

/** Who acts, in which tenant. `tenantId` is the auth context's, never the request's. */
interface DocumentScope {
  db: AiKnowledgeDatabase
  tenantId: string
  /** The caller's auth context: its `ability` is asserted, its groups and units scope the reads. */
  auth: AuthContext
}

/** A read or write that also resolves the tenant's embedder (config and `platform.ai`). */
interface DocumentAiDeps extends DocumentScope {
  cfg: AiConfig
  platform: Pick<Platform, 'ai'>
}

/** The binding a job-enqueueing entry point is handed (`c.env.JOBS_QUEUE`); absent → its error. */
type DocumentJobs = ValidatedJobs | undefined | null

/** The document, or the 404 that an invisible one and an absent one share. */
async function findVisibleDocument(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  id: string
): Promise<DocumentRow> {
  const row = await db.query.documents.findFirst({
    where: and(
      eq(documents.id, id),
      eq(documents.tenantId, scope.tenantId),
      visibleDocuments(scope)
    ),
  })
  if (!row) throw new NotFoundError('Document not found')
  return row
}

/** These documents, those the reader may see. */
async function visibleDocumentsByIds(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  ids: string[]
): Promise<Document[]> {
  if (ids.length === 0) return []
  const { content: _content, ...columns } = getTableColumns(documents)
  const [rows, groups] = await Promise.all([
    db
      .select(columns)
      .from(documents)
      .where(
        and(
          inArray(documents.id, ids),
          eq(documents.tenantId, scope.tenantId),
          visibleDocuments(scope)
        )
      ),
    grantsOn(db, documentVisibility, scope.tenantId, ids),
  ])
  return rows.map(row => toDocument(row, groups.get(row.id)))
}

/** The groups one document is shared with — the list batches this instead. */
async function groupsOf(db: AiKnowledgeDatabase, tenantId: string, documentId: string) {
  return (await grantsOn(db, documentVisibility, tenantId, [documentId])).get(documentId) ?? []
}

// ---- ingest ---------------------------------------------------------------------------------------

/**
 * Ingest pasted text (`POST /ingest`): `create Document`, the requested visibility (a member may
 * name only groups they belong to), then `ingestText` — 503 `ai_not_configured` before any row
 * when no embedder resolves. A small text indexes inline, a large one returns `pending` with a
 * `document.index` job. The same text again as a tenant-wide document of the same source answers
 * the EXISTING one with `deduplicated: true` (the route's 200 rather than 201) and records nothing;
 * a new one records `document.ingested` through `defer`.
 */
export async function ingestDocumentText(
  deps: DocumentAiDeps & {
    defer: Defer
    jobs: DocumentJobs
    tracer?: Tracer
    logger?: Pick<Logger, 'warn'>
    /** The app's units (`unitsOf(c)`): what the index enqueues next (facts, a context). */
    units: readonly CoreUnit[]
    /** The app's contracts (`contractsOf(c)`): the flags that decide what is enqueued. */
    contracts: KitContracts
  },
  body: IngestTextRequest
): Promise<IngestDocumentResponse> {
  const { db, cfg, platform, units, contracts, tenantId, auth, defer, jobs, tracer } = deps
  assertCan(auth.ability, 'create', 'Document')
  const access = await resolveRequestedVisibility(db, accessScopeOf(auth), body)
  const { document, mode, deduplicated } = await ingestText(
    db,
    cfg,
    platform,
    {
      tenantId,
      userId: auth.user.id,
      title: body.title,
      text: body.text,
      source: body.source ?? 'upload',
      writtenAt: writtenAtOf(body.writtenOn),
      visibility: access.visibility,
      groupIds: access.groupIds,
    },
    { units, contracts, jobs, tracer, logger: deps.logger }
  )
  // A duplicate wrote nothing, so there is nothing to record: the document's own ingest was.
  if (!deduplicated) {
    defer(() =>
      recordActivityAs(
        db,
        {
          tenantId,
          userId: auth.user.id,
          type: 'document.ingested',
          subjectType: 'Document',
          subjectId: document.id,
          metadata: {
            mode,
            status: document.status,
            chunkCount: document.chunkCount,
            visibility: document.visibility,
          },
        },
        auth.actor
      )
    )
  }
  return {
    ...toDocument(document, await groupsOf(db, tenantId, document.id)),
    deduplicated,
  }
}

// ---- reads over the visible set --------------------------------------------------------------------

/**
 * A person added the outer document. An agent's output and an integration's sync carry an owner too
 * (who they acted for), and are listed by where they came from.
 */
const addedByPerson = sql`(${documents.ownerUserId} is not null and ${documents.origin} = 'upload' and coalesce(${documents.source}, '') not like 'agent:%')`

interface ReadingScope extends DocumentScope {
  /** What would read facts now; without it nothing says how a reading stands. */
  reading?: Omit<DocumentAiDeps, keyof DocumentScope> & { units: readonly EntityTypeUnit[] }
}

/** Whether facts are read here, and what would read them now, resolved at most once. */
function factsReader({ db, tenantId, auth, reading }: ReadingScope) {
  const on =
    reading !== undefined &&
    hasFeature(auth, KNOWLEDGE_FACTS_FEATURE) &&
    knowledgeEntityTypes(reading.units).length > 0
  const resolve = async () => {
    if (!reading || !on) return null
    const { cfg, platform, units } = reading
    return (await currentReader({ db, cfg, platform, host: { units }, tenantId }))?.using ?? null
  }
  let using: Promise<string | null> | undefined
  return {
    on,
    usingNow: () => {
      using ??= resolve()
      return using
    },
  }
}

/** Everything but the text, which can be a megabyte a row and which no list shows. */
const { content: _content, ...listedColumns } = getTableColumns(documents)

const ORDER: Record<DocumentSort, SQL> = {
  '-createdAt': newestFirst(documents.createdAt),
  createdAt: sql`${documents.createdAt} asc`,
  title: sql`lower(${documents.title}) asc`,
  '-title': sql`lower(${documents.title}) desc`,
}

/** The list's own filters, but for the facts one. Each only narrows. */
function listedWhere({ status, q, owner, type }: DocumentListQuery): SQL | undefined {
  const pattern = q && containsPattern(q)
  const people = owner?.filter(id => id !== NO_DOCUMENT_OWNER)
  return and(
    status ? eq(documents.status, status) : undefined,
    pattern ? or(ilike(documents.title, pattern), ilike(documents.source, pattern)) : undefined,
    owner?.length
      ? or(
          people?.length ? and(addedByPerson, inArray(documents.ownerUserId, people)) : undefined,
          owner.includes(NO_DOCUMENT_OWNER) ? sql`not ${addedByPerson}` : undefined
        )
      : undefined,
    type?.length ? inArray(documents.contentType, type) : undefined
  )
}

/**
 * One page of the documents this reader may see (`GET /`), newest first unless `sort`: `read
 * Document`, then tenant AND visibility on the page, the count and the work under way, with the
 * query's filters narrowing the first two. With `reading`, and facts on for the organisation, each
 * says where reading facts from it stands; without, a `facts` filter finds nothing.
 */
export async function listDocuments(
  scope: ReadingScope,
  query: DocumentListQuery
): Promise<{ items: DocumentListItem[]; total: number; progress: DocumentsProgress }> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'read', 'Document')
  const { limit, offset } = pageWindow(query)
  const access = accessScopeOf(auth)
  const visible = and(eq(documents.tenantId, tenantId), visibleDocuments(access))

  const { on: factsOn, usingNow } = factsReader(scope)

  const progressOf = async (): Promise<DocumentsProgress> => {
    const only = (condition: SQL | undefined) =>
      sql<number>`count(*) filter (where ${condition})`.mapWith(Number)
    const [row] = await db
      .select({
        indexing: only(eq(documents.status, 'pending')),
        reading: factsOn ? only(readingStands(tenantId, { waiting: true })) : sql<number>`0`,
      })
      .from(documents)
      .where(visible)
    return { indexing: row?.indexing ?? 0, reading: row?.reading ?? 0 }
  }

  const factsWhere = async (): Promise<SQL | undefined> => {
    if (!query.facts) return undefined
    if (!factsOn) return sql`false`
    if (query.facts === 'review') return documentHasOpenFact(access)
    if (query.facts === 'waiting') return readingStands(tenantId, { waiting: true })
    return readingStands(tenantId, { unreadFor: await usingNow() })
  }
  const page = async () => {
    const where = and(visible, listedWhere(query), await factsWhere())
    const [rows, [total]] = await Promise.all([
      db
        .select({
          doc: listedColumns,
          owner: { id: users.id, name: users.name, avatarUrl: users.avatarUrl },
        })
        .from(documents)
        .leftJoin(users, and(eq(users.id, documents.ownerUserId), addedByPerson))
        .where(where)
        // The id settles a tie, so no row is on two pages or none.
        .orderBy(ORDER[query.sort ?? '-createdAt'], asc(documents.id))
        .limit(limit)
        .offset(offset),
      db.select({ n: count() }).from(documents).where(where),
    ])
    // Asked once for the whole page, not per row.
    const ids = rows.map(r => r.doc.id)
    const [grants, facts] = await Promise.all([
      grantsOn(db, documentVisibility, tenantId, ids),
      factsOn ? readDocumentsFactsStatus(db, access, await usingNow(), ids) : null,
    ])
    return {
      items: rows.map(({ doc, owner }) => ({
        ...toDocument(doc, grants.get(doc.id) ?? []),
        owner,
        facts: facts?.get(doc.id),
      })),
      total: total?.n ?? 0,
    }
  }
  const [listed, progress] = await Promise.all([page(), progressOf()])
  return { ...listed, progress }
}

/**
 * Hybrid search over the passages this reader may see (`POST /search`): `read Document`, then
 * `searchKnowledgeChunks` under `accessScopeOf(auth)`. The usage rows (query embedding, rerank)
 * are written through `defer`. The provenance fields are for tools; the HTTP contract is
 * `SearchHit`, so they are stripped here.
 */
export async function searchDocuments(
  deps: Omit<DocumentAiDeps, 'tenantId'> & { defer: Defer; logger?: Pick<Logger, 'warn'> },
  request: SearchRequest
): Promise<SearchResponse> {
  const { db, cfg, platform, auth, defer } = deps
  assertCan(auth.ability, 'read', 'Document')
  // Facts that are off do not exist here, so a search by one is refused, never quietly widened.
  if (request.filters?.about && !hasFeature(auth, KNOWLEDGE_FACTS_FEATURE)) {
    throw new NotFoundError('Not found', ERROR_CODES.featureDisabled)
  }
  const { hits, lexical } = await searchKnowledgeChunks(db, cfg, platform, accessScopeOf(auth), {
    ...request,
    defer,
    logger: deps.logger,
  })
  const ids = [...new Set(hits.map(hit => hit.documentId))]
  return {
    query: request.query,
    documents: await visibleDocumentsByIds(db, accessScopeOf(auth), ids),
    hits: hits.map(({ source: _s, externalId: _e, platform: _p, ...hit }) => hit),
    lexical,
  }
}

/**
 * What the Search page's filters can offer (`GET /facets`): the distinct sources and content
 * types of the indexed documents THIS reader may see, with counts, the range of their dates, how
 * many are embedded by another model than today's (`staleEmbeddings`) and how many have no
 * contextual prefix yet (`withoutContext`, 0 without the `knowledge-context` flag). `list` is what
 * the documents list filters by: people and types over every visible document, indexed or not.
 * Never lists a value only an invisible document carries. `read Document`.
 */
export async function documentFacets(scope: DocumentAiDeps): Promise<DocumentFacets> {
  const { db, cfg, platform, tenantId, auth } = scope
  assertCan(auth.ability, 'read', 'Document')
  const access = accessScopeOf(auth)
  const where = and(
    eq(documents.tenantId, tenantId),
    visibleDocuments(access),
    eq(documents.status, 'indexed')
  )
  const n = count()
  const staleCount = async () => {
    const model = await resolveEmbeddingsModel(db, cfg, platform, tenantId)
    return model ? countVisibleStaleDocuments(db, access, model) : 0
  }
  const withoutContext = () =>
    hasFeature(auth, KNOWLEDGE_CONTEXT_FEATURE)
      ? countVisibleWithoutContext(db, access)
      : Promise.resolve(0)
  const everyDocument = and(eq(documents.tenantId, tenantId), visibleDocuments(access))
  const [
    sources,
    contentTypes,
    [span],
    staleEmbeddings,
    missingContext,
    owners,
    [unowned],
    listedTypes,
  ] = await Promise.all([
    db
      .select({ value: documents.source, count: n })
      .from(documents)
      .where(and(where, isNotNull(documents.source)))
      .groupBy(documents.source)
      .orderBy(desc(n), documents.source),
    db
      .select({ value: documents.contentType, count: n })
      .from(documents)
      .where(where)
      .groupBy(documents.contentType)
      .orderBy(desc(n), documents.contentType),
    db
      .select({ total: n, oldest: min(documents.createdAt), newest: max(documents.createdAt) })
      .from(documents)
      .where(where),
    staleCount(),
    withoutContext(),
    db
      .select({ id: users.id, name: users.name, avatarUrl: users.avatarUrl, count: n })
      .from(documents)
      .innerJoin(users, and(eq(users.id, documents.ownerUserId), addedByPerson))
      .where(everyDocument)
      .groupBy(users.id)
      .orderBy(desc(n), users.name),
    db
      .select({ n })
      .from(documents)
      .where(and(everyDocument, sql`not ${addedByPerson}`)),
    db
      .select({ value: documents.contentType, count: n })
      .from(documents)
      .where(everyDocument)
      .groupBy(documents.contentType)
      .orderBy(desc(n), documents.contentType),
  ])
  return {
    total: span?.total ?? 0,
    sources: sources.flatMap(r => (r.value === null ? [] : [{ value: r.value, count: r.count }])),
    contentTypes,
    oldest: span?.oldest ?? null,
    newest: span?.newest ?? null,
    staleEmbeddings,
    withoutContext: missingContext,
    list: { owners, unowned: unowned?.n ?? 0, contentTypes: listedTypes },
  }
}

/**
 * One visible document with the groups it is shared with, and as in the list how reading facts from
 * it stands (`GET /:id`). `read Document`.
 */
export async function getDocument(
  scope: ReadingScope,
  documentId: string | undefined
): Promise<DocumentDetail> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'read', 'Document')
  const id = requireUuid(documentId, 'id')
  const access = accessScopeOf(auth)
  const row = await findVisibleDocument(db, access, id)
  const { on, usingNow } = factsReader(scope)
  const [groups, facts] = await Promise.all([
    groupsOf(db, tenantId, row.id),
    on ? usingNow().then(using => readDocumentsFactsStatus(db, access, using, [id])) : null,
  ])
  return { ...toDocument(row, groups), facts: facts?.get(id) }
}

/**
 * A character window over a visible document's text (`GET /:id/content`), cut in Postgres. No
 * text yet is a 409 rather than an empty window — `document_not_converted`, or
 * `document_conversion_failed` with the recorded error — because "not converted" and "empty" are
 * different answers. Unknown, cross-tenant and hidden are the same 404. `read Document`.
 */
export async function readDocumentContent(
  scope: DocumentScope,
  documentId: string | undefined,
  query: DocumentContentQuery
): Promise<DocumentContent> {
  const { db, auth } = scope
  assertCan(auth.ability, 'read', 'Document')
  const window = await readDocumentWindow(db, accessScopeOf(auth), {
    documentId: requireUuid(documentId, 'id'),
    offset: query.offset,
    maxChars: query.maxChars,
  })
  if (window.ok) return window.content
  // Unknown and cross-tenant are the SAME body: the API is not an existence oracle.
  if (window.reason === 'document_not_found') throw new NotFoundError('Document not found')
  if (window.reason === 'conversion_failed') {
    throw new ConflictError(
      `This document could not be indexed (${window.error ?? 'unknown error'}), so it has no text`,
      'document_conversion_failed'
    )
  }
  throw new ConflictError(
    'This document is still being converted and has no text yet',
    'document_not_converted'
  )
}

/**
 * A visible document's stored passages in `seq` order (`GET /:id/passages`); the query names its
 * columns, so `embedding` never leaks. `read Document`; hidden or absent → 404.
 */
export async function listPassages(
  scope: DocumentScope,
  documentId: string | undefined,
  query: PaginationQuery
): Promise<{ items: DocumentPassage[]; total: number }> {
  const { db, auth } = scope
  assertCan(auth.ability, 'read', 'Document')
  const page = await listDocumentPassages(
    db,
    accessScopeOf(auth),
    requireUuid(documentId, 'id'),
    query
  )
  if (!page) throw new NotFoundError('Document not found')
  return { items: page.items, total: page.total }
}

/** The compact citation form (`GET /:id/card`): metadata plus an EXCERPT. `read Document`. */
export async function getDocumentCard(
  scope: DocumentScope,
  documentId: string | undefined
): Promise<DocumentCard> {
  const { db, auth } = scope
  assertCan(auth.ability, 'read', 'Document')
  const card = await readDocumentCard(db, accessScopeOf(auth), requireUuid(documentId, 'id'))
  if (!card) throw new NotFoundError('Document not found')
  return card
}

// ---- upkeep (admin+) -------------------------------------------------------------------------------

/** Documents by status, today's embeddings model and what is stale (`GET /health`). `manage`. */
export async function documentsHealthFor(deps: DocumentAiDeps): Promise<DocumentsHealth> {
  const { db, cfg, platform, tenantId, auth } = deps
  assertCan(auth.ability, 'manage', 'Document')
  return documentsHealth(db, cfg, platform, tenantId)
}

/**
 * Re-embed every stale document with today's model (`POST /reembed`): `manage Document`; no
 * embedder → 503 `ai_not_configured` before anything is enqueued; a `document.reembed` job and a
 * `document.reembed_requested` activity row only when something is stale (`enqueued`). No
 * `JOBS_QUEUE` → `JobsQueueNotConfiguredError`, as every other enqueue.
 */
export async function requestReembed(
  deps: DocumentAiDeps & { defer: Defer; jobs: DocumentJobs }
): Promise<ReembedResponse> {
  const { db, cfg, platform, tenantId, auth, defer, jobs } = deps
  assertCan(auth.ability, 'manage', 'Document')
  const model = await resolveEmbeddingsModel(db, cfg, platform, tenantId)
  if (!model) throw new AiNotConfiguredError('embeddings')
  const health = await documentsHealth(db, cfg, platform, tenantId)
  const enqueued = health.staleEmbeddings > 0
  if (enqueued) await enqueueReembed(jobs, tenantId, model)
  if (enqueued)
    defer(() =>
      recordActivityAs(
        db,
        {
          tenantId,
          userId: auth.user.id,
          type: 'document.reembed_requested',
          subjectType: 'Document',
          subjectId: null,
          metadata: { model, staleEmbeddings: health.staleEmbeddings },
        },
        auth.actor
      )
    )
  return {
    embeddingModel: model,
    staleEmbeddings: health.staleEmbeddings,
    staleChunks: health.staleChunks,
    enqueued,
  }
}

/**
 * Backfill contextual prefixes (`POST /contextualize`): `manage Document`; the
 * `knowledge-context` flag off → 404 `feature_disabled` with `Not found: <path>` (`path` is the
 * request's, so the body matches the mount gate's); no `JOBS_QUEUE` →
 * `JobsQueueNotConfiguredError` before anything is read. At most `CONTEXTUALIZE_BACKFILL_MAX`
 * `document.contextualize` jobs a call; a `document.contextualize_requested` row when any were.
 */
export async function requestContextualizeBackfill(
  deps: DocumentScope & { defer: Defer; jobs: DocumentJobs },
  request: { path: string }
): Promise<ContextualizeBackfillResponse> {
  const { db, tenantId, auth, defer } = deps
  assertCan(auth.ability, 'manage', 'Document')
  if (!hasFeature(auth, KNOWLEDGE_CONTEXT_FEATURE)) {
    throw new NotFoundError(`Not found: ${request.path}`, ERROR_CODES.featureDisabled)
  }
  const jobs = requireJobsQueue(deps.jobs)
  const body = await enqueueContextualizeBackfill(db, jobs, tenantId, CONTEXTUALIZE_BACKFILL_MAX)
  if (body.enqueued > 0)
    defer(() =>
      recordActivityAs(
        db,
        {
          tenantId,
          userId: auth.user.id,
          type: 'document.contextualize_requested',
          subjectType: 'Document',
          subjectId: null,
          metadata: { enqueued: body.enqueued, remaining: body.remaining },
        },
        auth.actor
      )
    )
  return body
}

// ---- acting on one document ------------------------------------------------------------------------

/**
 * Delete a visible document (`DELETE /:id`): `read Document`, the id, the visible row (404), then
 * `delete` on THIS document (403: by default its owner, or a role holding `delete Document`). Its facts go first, undoing what they did to other facts;
 * chunks cascade; the uploaded original (object + `files` row) goes with it — with `storage`
 * null the object is left behind and logged. One `document.deleted` row through `defer`.
 */
export async function deleteDocument(
  deps: DocumentScope & {
    defer: Defer
    logger: Pick<Logger, 'warn'>
    storage: StorageService | null
  },
  documentId: string | undefined
): Promise<void> {
  const { db, tenantId, auth, defer, logger, storage } = deps
  assertCan(auth.ability, 'read', 'Document')
  const id = requireUuid(documentId, 'id')
  const row = await findVisibleDocument(db, accessScopeOf(auth), id)
  if (!auth.ability.can('delete', tenantInstance('Document', row, auth.tenantId))) {
    throw new ForbiddenError('You can only delete documents you added')
  }
  await deleteDocumentsWithFacts(db, tenantId, eq(documents.id, id))
  if (row.fileId) {
    const file = await db.query.files.findFirst({
      where: and(eq(files.id, row.fileId), eq(files.tenantId, tenantId)),
    })
    if (file) {
      if (!storage) logger.warn({ key: file.key }, 'documents: FILES not bound, object left behind')
      await deleteStoredFile(db, storage, file)
    }
  }
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'document.deleted',
        subjectType: 'Document',
        subjectId: id,
        metadata: { title: row.title, fileId: row.fileId },
      },
      auth.actor
    )
  )
}

/**
 * Re-enqueue a `failed` document (`POST /:id/retry`): `read Document`, the id, the visible row
 * (404), `update` on THIS document (403: by default its owner, or `update Document`), then 409 `document_not_failed` unless it is failed
 * (also when a concurrent retry won the compare-and-set). No text yet → `document.convert`, text →
 * `document.index`; the row comes back `pending` with the `job`. One `document.retried` row.
 */
export async function retryDocument(
  deps: DocumentScope & { defer: Defer; jobs: DocumentJobs },
  documentId: string | undefined
): Promise<RetryDocumentResponse> {
  const { db, tenantId, auth, defer, jobs } = deps
  assertCan(auth.ability, 'read', 'Document')
  const id = requireUuid(documentId, 'id')
  const row = await findVisibleDocument(db, accessScopeOf(auth), id)
  if (!auth.ability.can('update', tenantInstance('Document', row, auth.tenantId))) {
    throw new ForbiddenError('You can only retry documents you added')
  }
  const notFailed = () =>
    new ConflictError(`This document is ${row.status}, not failed`, 'document_not_failed')
  if (row.status !== 'failed') throw notFailed()
  const result = await retryFailedDocument(db, jobs, row)
  if (!result) throw notFailed()
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'document.retried',
        subjectType: 'Document',
        subjectId: id,
        metadata: { job: result.job },
      },
      auth.actor
    )
  )
  return {
    ...toDocument(result.document, await groupsOf(db, tenantId, id)),
    job: result.job,
  }
}

/**
 * Who may read a document (`PUT /:id/visibility`): `read Document`, the id, the visible row (404),
 * then `update` on THIS document (403: by default its OWNER, or `update Document`). A member may only name
 * groups they belong to (`resolveRequestedVisibility`). It deliberately does NOT check that the
 * caller can still see the document afterwards: restricting one to a group you are not in is a
 * legitimate thing for an admin to do, and the UI warns rather than the API refusing. Records
 * `document.visibility_changed` through `defer`, nudges `entity.changed { entity: 'documents' }`
 * tenant-wide, and answers the row re-read past visibility (the caller may no longer see it).
 */
export async function setDocumentVisibility(
  deps: DocumentScope & { defer: Defer; realtime: Realtime },
  documentId: string | undefined,
  request: SetVisibilityRequest
): Promise<Document> {
  const { db, tenantId, auth, defer, realtime } = deps
  assertCan(auth.ability, 'read', 'Document')
  const scope = accessScopeOf(auth)
  const id = requireUuid(documentId, 'id')
  const row = await findVisibleDocument(db, scope, id)
  if (!auth.ability.can('update', tenantInstance('Document', row, auth.tenantId))) {
    throw new ForbiddenError('You can only change the visibility of documents you added')
  }
  const requested = await resolveRequestedVisibility(db, scope, request)
  await setGroupsOn(db, documentVisibility, scope, id, requested)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'document.visibility_changed',
        subjectType: 'Document',
        subjectId: id,
        metadata: { visibility: requested.visibility, groupIds: requested.groupIds },
      },
      auth.actor
    )
  )
  nudge(realtime, realtimeEvent('entity.changed', tenantId, { entity: 'documents', id }))
  const updated = await findVisibleDocument(db, { ...scope, bypass: true }, id)
  return toDocument(updated, await groupsOf(db, tenantId, id))
}

/**
 * When a document was written (`PUT /:id/written`): the checks of `setDocumentVisibility`, then
 * `redateDocument`, which moves its facts to that date. Records `document.dated` through `defer`,
 * and nudges `documents` and, for the facts, `knowledge`.
 */
export async function setDocumentWritten(
  deps: DocumentScope & { defer: Defer; realtime: Realtime },
  documentId: string | undefined,
  request: SetDocumentWrittenRequest
): Promise<Document> {
  const { db, tenantId, auth, defer, realtime } = deps
  assertCan(auth.ability, 'read', 'Document')
  const scope = accessScopeOf(auth)
  const id = requireUuid(documentId, 'id')
  const row = await findVisibleDocument(db, scope, id)
  if (!auth.ability.can('update', tenantInstance('Document', row, auth.tenantId))) {
    throw new ForbiddenError('You can only change the date of documents you added')
  }
  const writtenAt = writtenAtOf(request.writtenOn) ?? row.writtenAt
  await redateDocument(db, tenantId, id, writtenAt)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'document.dated',
        subjectType: 'Document',
        subjectId: id,
        metadata: { writtenOn: request.writtenOn },
      },
      auth.actor
    )
  )
  for (const entity of ['documents', 'knowledge'])
    nudge(realtime, realtimeEvent('entity.changed', tenantId, { entity, id }))
  return toDocument(await findVisibleDocument(db, scope, id), await groupsOf(db, tenantId, id))
}

// ---- reads for a unit over the documents it (or a sync) wrote ---------------------------------------

/** One document as a unit's list shows it: never its text. */
export interface SourceDocumentSummary {
  id: string
  title: string
  source: string | null
  externalId: string | null
  createdAt: Date
  updatedAt: Date
}

/**
 * The reader's tenant documents whose `source` starts with `sourcePrefix`, as its `AccessScope`
 * may read them (tenant AND `visibleDocuments`, so a hidden document is simply absent), by title.
 * For a unit presenting documents it or a sync wrote (a reader over a synced wiki); kit-sdk's
 * `listKnowledgeDocuments` is its entry.
 */
export async function listSourceDocuments(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  input: { sourcePrefix: string; limit: number }
): Promise<SourceDocumentSummary[]> {
  return db
    .select({
      id: documents.id,
      title: documents.title,
      source: documents.source,
      externalId: documents.externalId,
      createdAt: documents.createdAt,
      updatedAt: documents.updatedAt,
    })
    .from(documents)
    .where(
      and(
        eq(documents.tenantId, scope.tenantId),
        visibleDocuments(scope),
        sql`starts_with(${documents.source}, ${input.sourcePrefix})`
      )
    )
    .orderBy(asc(documents.title), asc(documents.createdAt))
    .limit(input.limit)
}

/**
 * One document's whole text under the reader's scope, window by window through the one reader
 * (`readDocumentWindow`), up to `maxChars`. `null` when it does not exist for this reader or has
 * no text yet: the same answer, so it is no existence oracle. kit-sdk's
 * `readKnowledgeDocumentText` is its entry.
 */
export async function readDocumentText(
  db: AiKnowledgeDatabase,
  scope: AccessScope,
  documentId: string,
  maxChars: number
): Promise<string | null> {
  let text = ''
  let offset: number | null = 0
  while (offset !== null && text.length < maxChars) {
    const window = await readDocumentWindow(db, scope, { documentId, offset })
    if (!window.ok) return null
    text += window.content.text
    offset = window.content.nextOffset
  }
  return text
}
