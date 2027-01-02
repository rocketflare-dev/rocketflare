/**
 * Request pins for the documents area's UI callers (`/api/ai/documents`): calls of
 * `useDocuments.ts`. A request the page's own test holds is not repeated here. Each case pins the
 * request (method, path and query, body, headers); the content window answers a 409 for text not
 * there yet, which the query does not retry.
 */
import { DOCUMENT_WINDOW_CHARS } from '@rocketflare/kit-contracts/ai/embeddings'
import { describe, expect } from 'vitest'
import {
  useDeleteDocument,
  useDocumentCard,
  useDocumentContent,
} from '../../src/hooks/useDocuments'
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
      name: 'useDocumentCard',
      hook: () => useDocumentCard(ID),
      sends: { method: 'GET', url: `/api/ai/documents/${ID_ENC}/card` },
    },
    {
      name: 'useDeleteDocument: a failure toasts',
      hook: () => useDeleteDocument(),
      run: mutate(ID),
      sends: { method: 'DELETE', url: `/api/ai/documents/${ID_ENC}` },
      answer: () => envelope(404, 'not_found', 'Gone'),
      after: (_m, { toasts }) => expect(toasts).toEqual(['error: Gone']),
    },
  ] as PinCase<unknown>[])
})
