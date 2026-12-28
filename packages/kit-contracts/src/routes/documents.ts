/**
 * `/api/ai/documents` — the knowledge base (`route:documents`): list, read, search, ingest text,
 * retry, delete, who may read one, and the re-index and backfill an admin starts. A file is an
 * upload target of `/api/uploads` (`./uploads`), never a route here.
 */
import {
  contextualizeBackfillResponseSchema,
  documentCardSchema,
  documentContentQuerySchema,
  documentContentSchema,
  documentDetailSchema,
  documentFacetsSchema,
  documentListQuerySchema,
  documentListResponseSchema,
  documentPassageSchema,
  documentSchema,
  ingestDocumentResponseSchema,
  ingestTextRequestSchema,
  reembedResponseSchema,
  retryDocumentResponseSchema,
  searchRequestSchema,
  searchResponseSchema,
  setDocumentWrittenRequestSchema,
} from '../ai/embeddings'
import { setVisibilityRequestSchema } from '../org/groups'
import { paginatedResponse, paginationQuerySchema } from '../pagination'
import { defineRoute, type RouteError } from './contract'

const NO_DOCUMENT: RouteError = {
  status: 404,
  code: 'not_found',
  when: 'the caller can see no document with the id',
}

const MANAGER_ONLY: RouteError = {
  status: 403,
  code: 'forbidden',
  when: 'the caller is a member: only an admin may',
}

const NO_EMBEDDINGS = {
  status: 503,
  code: 'ai_not_configured',
  when: 'no embeddings provider resolves for the organisation',
}

/** `GET /api/ai/documents?q&owner&type&status&facts&sort&page&pageSize`: what the caller may see. */
export const listDocumentsRoute = defineRoute({
  id: 'documents.list',
  method: 'GET',
  path: '/api/ai/documents',
  query: documentListQuerySchema,
  response: documentListResponseSchema,
})

/** `POST /api/ai/documents/search`: the hybrid search chat uses, over what the caller may see. */
export const searchDocumentsRoute = defineRoute({
  id: 'documents.search',
  method: 'POST',
  path: '/api/ai/documents/search',
  body: searchRequestSchema,
  response: searchResponseSchema,
  errors: [NO_EMBEDDINGS],
})

/**
 * `POST /api/ai/documents/ingest`: text in, a document out — 201 new (indexed, or pending in the
 * background), 200 when the same text was already there (`deduplicated`).
 */
export const ingestDocumentRoute = defineRoute({
  id: 'documents.ingest',
  method: 'POST',
  path: '/api/ai/documents/ingest',
  body: ingestTextRequestSchema,
  response: ingestDocumentResponseSchema,
  status: [201, 200],
  errors: [NO_EMBEDDINGS],
})

/** `POST /api/ai/documents/:id/retry` → 202: a failed document indexed again. Owner or admin+. */
export const retryDocumentRoute = defineRoute({
  id: 'documents.retry',
  method: 'POST',
  path: '/api/ai/documents/:id/retry',
  response: retryDocumentResponseSchema,
  status: [202],
  errors: [NO_DOCUMENT],
})

/** `GET /api/ai/documents/:id`: one document the caller may see (never its text or vectors). */
export const getDocumentRoute = defineRoute({
  id: 'documents.get',
  method: 'GET',
  path: '/api/ai/documents/:id',
  response: documentDetailSchema,
  errors: [NO_DOCUMENT],
})

/**
 * `GET /api/ai/documents/:id/content?offset&maxChars`: a window of the document's text. No text
 * yet is a 409, not an empty window.
 */
export const documentContentRoute = defineRoute({
  id: 'documents.content',
  method: 'GET',
  path: '/api/ai/documents/:id/content',
  query: documentContentQuerySchema,
  response: documentContentSchema,
  errors: [
    NO_DOCUMENT,
    {
      status: 409,
      code: 'document_not_converted',
      when: 'the document is still being converted and has no text yet',
    },
    {
      status: 409,
      code: 'document_conversion_failed',
      when: 'the document could not be converted, so it has no text',
    },
  ],
})

/** `GET /api/ai/documents/:id/passages?page&pageSize`: the indexed passages, in order. */
export const documentPassagesRoute = defineRoute({
  id: 'documents.passages',
  method: 'GET',
  path: '/api/ai/documents/:id/passages',
  query: paginationQuerySchema,
  response: paginatedResponse(documentPassageSchema),
  errors: [NO_DOCUMENT],
})

/** `GET /api/ai/documents/:id/card`: what a citation of the document shows. */
export const documentCardRoute = defineRoute({
  id: 'documents.card',
  method: 'GET',
  path: '/api/ai/documents/:id/card',
  response: documentCardSchema,
  errors: [NO_DOCUMENT],
})

/** `GET /api/ai/documents/facets`: the sources and types search can filter by, and what is stale. */
export const documentFacetsRoute = defineRoute({
  id: 'documents.facets',
  method: 'GET',
  path: '/api/ai/documents/facets',
  response: documentFacetsSchema,
})

/** `DELETE /api/ai/documents/:id` → 204, the uploaded original with it. */
export const deleteDocumentRoute = defineRoute({
  id: 'documents.delete',
  method: 'DELETE',
  path: '/api/ai/documents/:id',
  response: null,
  status: [204],
  errors: [NO_DOCUMENT],
})

/** `PUT /api/ai/documents/:id/visibility`: who may read it. Its owner, or an admin. */
export const setDocumentVisibilityRoute = defineRoute({
  id: 'documents.visibility',
  method: 'PUT',
  path: '/api/ai/documents/:id/visibility',
  body: setVisibilityRequestSchema,
  response: documentSchema,
  errors: [NO_DOCUMENT],
})

/**
 * `PUT /api/ai/documents/:id/written`: when it was written. Its owner, or an admin. The facts read
 * from it move to that date, and it can be read again for the dates its text only implies.
 */
export const setDocumentWrittenRoute = defineRoute({
  id: 'documents.written',
  method: 'PUT',
  path: '/api/ai/documents/:id/written',
  body: setDocumentWrittenRequestSchema,
  response: documentSchema,
  errors: [NO_DOCUMENT],
})

/** `POST /api/ai/documents/reembed` → 202: every stale document embedded again. Admin+. */
export const reembedDocumentsRoute = defineRoute({
  id: 'documents.reembed',
  method: 'POST',
  path: '/api/ai/documents/reembed',
  response: reembedResponseSchema,
  status: [202],
  errors: [MANAGER_ONLY],
})

/**
 * `POST /api/ai/documents/contextualize` → 202: the contextual-prefix backfill, at most a batch a
 * call (`remaining` says whether to call again). Admin+, behind the `knowledge-context` flag.
 */
export const contextualizeDocumentsRoute = defineRoute({
  id: 'documents.contextualize',
  method: 'POST',
  path: '/api/ai/documents/contextualize',
  response: contextualizeBackfillResponseSchema,
  status: [202],
  errors: [
    MANAGER_ONLY,
    {
      status: 404,
      code: 'feature_disabled',
      when: 'the organisation does not have contextual prefixes turned on',
    },
  ],
})
