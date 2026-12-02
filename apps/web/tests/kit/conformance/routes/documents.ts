/**
 * The documents routes' conformance suite (`route:documents`, `@rocketflare/shared/routes/documents`).
 *
 * - D1 PROMISED: `listDocumentsRoute` answers a member a page of documents, which parses.
 * - D2 PROMISED: `searchDocumentsRoute` answers hits that parse, and its declared 503 when no
 *   embeddings provider resolves.
 * - D3 PROMISED: `ingestDocumentRoute` answers a new document (201) and the same text again (200,
 *   `deduplicated`), both parsing; with no embeddings provider, its declared 503.
 * - D4 PROMISED: `retryDocumentRoute` answers 202 for a failed document of the caller's, and its
 *   declared 404 for one nobody can see.
 * - D5 PROMISED: every one of them refuses a request with no credentials.
 */
import {
  ingestDocumentRoute,
  listDocumentsRoute,
  retryDocumentRoute,
  searchDocumentsRoute,
} from '@rocketflare/shared/routes/documents'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import {
  callAs,
  declared,
  expectAnswer,
  expectRefusal,
  itRequiresSignIn,
  NO_SUCH_ID,
  once,
  type RouteHost,
} from './host'

export const describeDocumentsRoutes = conformance(
  'route:documents',
  (host: RouteHost) => `route:documents over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('D1 documents.list: a page of documents parses', async () => {
      const res = await callAs(host, listDocumentsRoute, (await org()).member, {
        query: { page: 1 },
      })
      await expectAnswer(host, listDocumentsRoute, res)
    })

    it('D2 documents.search: hits parse; no embeddings provider is 503', async () => {
      const { owner } = await org()
      const body = { query: 'conformance', limit: 3 }
      await expectAnswer(
        host,
        searchDocumentsRoute,
        await callAs(host, searchDocumentsRoute, owner, { body })
      )
      await expectRefusal(
        await callAs(host, searchDocumentsRoute, owner, { body }, { without: 'embeddings' }),
        declared(searchDocumentsRoute, 503)
      )
    })

    it('D3 documents.ingest: 201 new, 200 the same text again', async () => {
      const { owner } = await org()
      const body = { title: 'Conformance', text: 'Route conformance holds the contract.' }
      const first = await callAs(host, ingestDocumentRoute, owner, { body })
      expect(first.status).toBe(201)
      await expectAnswer(host, ingestDocumentRoute, first)
      const again = await callAs(host, ingestDocumentRoute, owner, { body })
      expect(again.status).toBe(200)
      expect(await expectAnswer(host, ingestDocumentRoute, again)).toMatchObject({
        deduplicated: true,
      })
      await expectRefusal(
        await callAs(
          host,
          ingestDocumentRoute,
          owner,
          { body: { title: 'Elsewhere', text: 'No provider to embed this.' } },
          { without: 'embeddings' }
        ),
        declared(ingestDocumentRoute, 503)
      )
    })

    it('D4 documents.retry: 202 for a failed document; an unknown one is 404', async () => {
      const o = await org()
      const id = await host.seed.failedDocument(o)
      await expectAnswer(
        host,
        retryDocumentRoute,
        await callAs(host, retryDocumentRoute, o.owner, { params: { id } })
      )
      await expectRefusal(
        await callAs(host, retryDocumentRoute, o.owner, { params: { id: NO_SUCH_ID } }),
        declared(retryDocumentRoute, 404)
      )
    })

    itRequiresSignIn(host, listDocumentsRoute)
    itRequiresSignIn(host, searchDocumentsRoute, () => ({ body: { query: 'x' } }))
    itRequiresSignIn(host, ingestDocumentRoute, () => ({ body: { title: 't', text: 'x' } }))
    itRequiresSignIn(host, retryDocumentRoute, () => ({ params: { id: NO_SUCH_ID } }))
  }
)
