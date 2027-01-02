// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/ai-documents.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/ai/documents`: the tenant knowledge base — ingest text, list/read/delete documents, hybrid
 * search, upkeep. Thin: each handler validates, calls ONE service in `services/ai/documents.ts`
 * with the caller's `auth` (its CASL `ability` included) and answers. It guards nothing itself:
 * every check — the CASL action, a path id's shape, the tenant AND visibility predicate on every
 * read (a document the caller may not see is the same 404 as one that does not exist), who may
 * delete, retry or re-share a document — is made by that service, first thing, so rewriting a
 * handler here cannot weaken one. Path ids go in RAW (`c.req.param`), so a caller without the
 * permission sees the 403 before a malformed id's 404.
 *
 * Two ways in, one path: `POST /ingest` (JSON text) and the `documents` upload target
 * (`/api/uploads`). Small texts index inline (201 `indexed`); the same text again as a tenant-wide
 * document of the same source answers the existing one (200, `deduplicated: true`); large texts
 * return `pending` and a `document.index` job finishes them. `/facets`, `/health`, `/reembed` and
 * `/contextualize` are registered BEFORE `GET /:id`.
 */

import {
  deleteDocument,
  documentFacets,
  documentsHealthFor,
  getDocument,
  getDocumentCard,
  ingestDocumentText,
  listDocuments,
  listPassages,
  readDocumentContent,
  requestContextualizeBackfill,
  requestReembed,
  retryDocument,
  searchDocuments,
  setDocumentVisibility,
  setDocumentWritten,
} from '@rocketflare/kit-ai/knowledge/documents/documents'
import {
  documentContentQuerySchema,
  documentListQuerySchema,
  ingestTextRequestSchema,
  searchRequestSchema,
  setDocumentWrittenRequestSchema,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { setVisibilityRequestSchema } from '@rocketflare/kit-contracts/org/groups'
import { paginationQuerySchema } from '@rocketflare/kit-contracts/pagination'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { paginated } from '@rocketflare/kit-core/http/pagination'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'

export const aiDocumentsRouter = createRouter()

// ---- POST /api/ai/documents/ingest ----------------------------------------------------------------

aiDocumentsRouter.post('/ingest', validate('json', ingestTextRequestSchema), async c => {
  const { db, tenantId, cfg, auth, defer, tracer, logger } = withAuthAndDb(c)
  const body = await ingestDocumentText(
    {
      db,
      cfg,
      platform: platformOf(c),
      ...hostOf(c),
      tenantId,
      auth,
      defer,
      jobs: platformOf(c).jobs,
      tracer,
      logger,
    },
    c.req.valid('json')
  )
  // 201 with the new document, or 200 with the EXISTING one (`deduplicated: true`).
  return c.json(body, body.deduplicated ? 200 : 201)
})

// ---- GET /api/ai/documents ------------------------------------------------------------------------

aiDocumentsRouter.get('/', validate('query', documentListQuerySchema), async c => {
  const { db, tenantId, cfg, auth } = withAuthAndDb(c)
  const query = c.req.valid('query')
  const reading = { cfg, platform: platformOf(c), units: hostOf(c).units }
  const { items, total, progress } = await listDocuments({ db, tenantId, auth, reading }, query)
  return c.json({ ...paginated(items, total, query), progress })
})

// ---- POST /api/ai/documents/search ----------------------------------------------------------------

aiDocumentsRouter.post('/search', validate('json', searchRequestSchema), async c => {
  const { db, cfg, auth, defer, logger } = withAuthAndDb(c)
  return c.json(
    await searchDocuments(
      { db, cfg, platform: platformOf(c), auth, defer, logger },
      c.req.valid('json')
    )
  )
})

// ---- GET /api/ai/documents/facets ----------------------------------------------------------------

/** What the Search page's filters can offer, over the documents THIS reader may see. */
aiDocumentsRouter.get('/facets', async c => {
  const { db, tenantId, auth, cfg } = withAuthAndDb(c)
  return c.json(await documentFacets({ db, cfg, platform: platformOf(c), tenantId, auth }))
})

// ---- GET /api/ai/documents/health -----------------------------------------------------------------

/** Documents by status, the embeddings model today and how much is stale against it (admin+). */
aiDocumentsRouter.get('/health', async c => {
  const { db, tenantId, cfg, auth } = withAuthAndDb(c)
  return c.json(await documentsHealthFor({ db, cfg, platform: platformOf(c), tenantId, auth }))
})

// ---- POST /api/ai/documents/reembed ---------------------------------------------------------------

/** Re-embed every stale document with today's model: 202, a job only when something is stale. */
aiDocumentsRouter.post('/reembed', async c => {
  const { db, tenantId, cfg, auth, defer } = withAuthAndDb(c)
  const body = await requestReembed({
    db,
    cfg,
    platform: platformOf(c),
    tenantId,
    auth,
    defer,
    jobs: platformOf(c).jobs,
  })
  return c.json(body, 202)
})

// ---- POST /api/ai/documents/contextualize ---------------------------------------------------------

/** Backfill contextual prefixes (`knowledge-context` flag): 202 `{ enqueued, remaining }`. */
aiDocumentsRouter.post('/contextualize', async c => {
  const { db, tenantId, auth, defer } = withAuthAndDb(c)
  const body = await requestContextualizeBackfill(
    { db, tenantId, auth, defer, jobs: platformOf(c).jobs },
    { path: new URL(c.req.url).pathname }
  )
  return c.json(body, 202)
})

// ---- GET /api/ai/documents/:id --------------------------------------------------------------------

aiDocumentsRouter.get('/:id', async c => {
  const { db, tenantId, cfg, auth } = withAuthAndDb(c)
  const reading = { cfg, platform: platformOf(c), units: hostOf(c).units }
  return c.json(await getDocument({ db, tenantId, auth, reading }, c.req.param('id')))
})

// ---- GET /api/ai/documents/:id/content ------------------------------------------------------------

/** A character window over the document's text, cut in Postgres; no text yet is a 409. */
aiDocumentsRouter.get('/:id/content', validate('query', documentContentQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(
    await readDocumentContent({ db, tenantId, auth }, c.req.param('id'), c.req.valid('query'))
  )
})

// ---- GET /api/ai/documents/:id/passages -----------------------------------------------------------

/** The stored passages in `seq` order; `embedding` never leaves. */
aiDocumentsRouter.get('/:id/passages', validate('query', paginationQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const query = c.req.valid('query')
  const { items, total } = await listPassages({ db, tenantId, auth }, c.req.param('id'), query)
  return c.json(paginated(items, total, query))
})

// ---- GET /api/ai/documents/:id/card ---------------------------------------------------------------

/** The compact citation form: metadata plus an EXCERPT of the text — never a summary. */
aiDocumentsRouter.get('/:id/card', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await getDocumentCard({ db, tenantId, auth }, c.req.param('id')))
})

// ---- DELETE /api/ai/documents/:id -----------------------------------------------------------------

/** Owner or `delete Document`; its facts, chunks and uploaded original go with it. */
aiDocumentsRouter.delete('/:id', async c => {
  const { db, tenantId, auth, defer, logger } = withAuthAndDb(c)
  // The store may be absent: the delete still succeeds, and the object is logged as left behind.
  const storage = platformOf(c).storage
  await deleteDocument({ db, tenantId, auth, defer, logger, storage }, c.req.param('id'))
  return c.body(null, 204)
})

// ---- POST /api/ai/documents/:id/retry -------------------------------------------------------------

/** Re-enqueue a `failed` document (owner or `manage Document`): 202 with the row, now `pending`. */
aiDocumentsRouter.post('/:id/retry', async c => {
  const { db, tenantId, auth, defer } = withAuthAndDb(c)
  const body = await retryDocument(
    { db, tenantId, auth, defer, jobs: platformOf(c).jobs },
    c.req.param('id')
  )
  return c.json(body, 202)
})

// ---- PUT /api/ai/documents/:id/visibility ----------------------------------------------------

/** Who may read this document: its OWNER or `manage Document` (admin+). */
aiDocumentsRouter.put('/:id/visibility', validate('json', setVisibilityRequestSchema), async c => {
  const { db, tenantId, auth, realtime, defer } = withAuthAndDb(c)
  return c.json(
    await setDocumentVisibility(
      { db, tenantId, auth, defer, realtime },
      c.req.param('id'),
      c.req.valid('json')
    )
  )
})

// ---- PUT /api/ai/documents/:id/written -------------------------------------------------------

/** When it was written: its OWNER or `manage Document` (admin+). */
aiDocumentsRouter.put(
  '/:id/written',
  validate('json', setDocumentWrittenRequestSchema),
  async c => {
    const { db, tenantId, auth, realtime, defer } = withAuthAndDb(c)
    return c.json(
      await setDocumentWritten(
        { db, tenantId, auth, defer, realtime },
        c.req.param('id'),
        c.req.valid('json')
      )
    )
  }
)
