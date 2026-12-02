/**
 * `/api/ai/documents` — the knowledge base (`route:documents`): list, search, ingest text, retry.
 */
import {
  documentListQuerySchema,
  documentSchema,
  ingestDocumentResponseSchema,
  ingestTextRequestSchema,
  retryDocumentResponseSchema,
  searchRequestSchema,
  searchResponseSchema,
} from '../ai/embeddings'
import { paginatedResponse } from '../pagination'
import { defineRoute } from './contract'

const NO_EMBEDDINGS = {
  status: 503,
  code: 'ai_not_configured',
  when: 'no embeddings provider resolves for the organisation',
}

/** `GET /api/ai/documents?status&page&pageSize`: the documents the caller may see, newest first. */
export const listDocumentsRoute = defineRoute({
  id: 'documents.list',
  method: 'GET',
  path: '/api/ai/documents',
  query: documentListQuerySchema,
  response: paginatedResponse(documentSchema),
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
  errors: [{ status: 404, code: 'not_found', when: 'the caller can see no document with the id' }],
})
