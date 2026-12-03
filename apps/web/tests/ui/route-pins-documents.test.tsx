/**
 * Request pins for the documents area's UI callers (`/api/ai/documents`): every route call in
 * `useDocuments.ts` (the upload goes through `api.upload`, the uploads area's). Each case pins the
 * request (method, path and query, body, headers); the content window answers a 409 for text not
 * there yet, which the query does not retry.
 */
import { DOCUMENT_WINDOW_CHARS } from '@rocketflare/kit-contracts/ai/embeddings'
import {
  useContextualizeDocuments,
  useDeleteDocument,
  useDocument,
  useDocumentCard,
  useDocumentContent,
  useDocumentFacets,
  useDocumentPassages,
  useDocuments,
  useIngestText,
  useReembedDocuments,
  useRetryDocument,
  useSearch,
} from '@rocketflare/kit-ui/hooks/useDocuments'
import { describe, expect } from 'vitest'
import { envelope, type PinCase, pinRequests } from './helpers/route-pins'

const ID = 'doc/1 ?'
const ID_ENC = encodeURIComponent(ID)

const mutate =
  (vars?: unknown) =>
  (m: unknown): void =>
    (m as { mutate: (v: unknown) => void }).mutate(vars)

describe('documents: what each hook requests', () => {
  pinRequests([
    {
      name: 'useDocuments: no filters',
      hook: () => useDocuments(),
      sends: { method: 'GET', url: '/api/ai/documents' },
    },
    {
      name: 'useDocuments: a page of one status',
      hook: () => useDocuments({ page: 2, pageSize: 50, status: 'failed' }),
      sends: { method: 'GET', url: '/api/ai/documents?page=2&pageSize=50&status=failed' },
    },
    {
      name: 'useDocument',
      hook: () => useDocument(ID),
      sends: { method: 'GET', url: `/api/ai/documents/${ID_ENC}` },
    },
    {
      name: 'useDocumentContent: the offset snapped to its window',
      hook: () => useDocumentContent(ID, DOCUMENT_WINDOW_CHARS + 41),
      sends: {
        method: 'GET',
        url: `/api/ai/documents/${ID_ENC}/content?offset=${DOCUMENT_WINDOW_CHARS}&maxChars=${DOCUMENT_WINDOW_CHARS}`,
      },
    },
    {
      name: 'useDocumentContent: a 409 is not retried',
      hook: () => useDocumentContent(ID),
      sends: {
        method: 'GET',
        url: `/api/ai/documents/${ID_ENC}/content?offset=0&maxChars=${DOCUMENT_WINDOW_CHARS}`,
      },
      answer: () => envelope(409, 'document_not_ready'),
      after: (_q, { sent }) => expect(sent).toHaveLength(1),
    },
    {
      name: 'useDocumentPassages',
      hook: () => useDocumentPassages(ID, { page: 2, pageSize: 5 }),
      sends: { method: 'GET', url: `/api/ai/documents/${ID_ENC}/passages?page=2&pageSize=5` },
    },
    {
      name: 'useDocumentCard',
      hook: () => useDocumentCard(ID),
      sends: { method: 'GET', url: `/api/ai/documents/${ID_ENC}/card` },
    },
    {
      name: 'useDocumentFacets',
      hook: () => useDocumentFacets(),
      sends: { method: 'GET', url: '/api/ai/documents/facets' },
    },
    {
      name: 'useIngestText',
      hook: () => useIngestText(),
      run: mutate({ title: 'T', text: 'Body' }),
      sends: {
        method: 'POST',
        url: '/api/ai/documents/ingest',
        body: { title: 'T', text: 'Body' },
      },
    },
    {
      name: 'useDeleteDocument',
      hook: () => useDeleteDocument(),
      run: mutate(ID),
      sends: { method: 'DELETE', url: `/api/ai/documents/${ID_ENC}` },
    },
    {
      name: 'useDeleteDocument: a failure toasts',
      hook: () => useDeleteDocument(),
      run: mutate(ID),
      sends: { method: 'DELETE', url: `/api/ai/documents/${ID_ENC}` },
      answer: () => envelope(404, 'not_found', 'Gone'),
      after: (_m, { toasts }) => expect(toasts).toEqual(['error: Gone']),
    },
    {
      name: 'useRetryDocument',
      hook: () => useRetryDocument(),
      run: mutate(ID),
      sends: { method: 'POST', url: `/api/ai/documents/${ID_ENC}/retry` },
    },
    {
      name: 'useContextualizeDocuments',
      hook: () => useContextualizeDocuments(),
      run: mutate(),
      sends: { method: 'POST', url: '/api/ai/documents/contextualize' },
    },
    {
      name: 'useReembedDocuments',
      hook: () => useReembedDocuments(),
      run: mutate(),
      sends: { method: 'POST', url: '/api/ai/documents/reembed' },
    },
    {
      name: 'useSearch',
      hook: () => useSearch(),
      run: mutate({ query: 'pricing', limit: 5 }),
      sends: {
        method: 'POST',
        url: '/api/ai/documents/search',
        body: { query: 'pricing', limit: 5 },
      },
    },
  ] as PinCase<unknown>[])
})
