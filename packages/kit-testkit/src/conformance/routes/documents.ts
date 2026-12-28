/**
 * The documents routes' conformance suite (`route:documents`, `@rocketflare/kit-contracts/routes/documents`).
 *
 * - D1 PROMISED: `listDocumentsRoute` answers a member a page of documents, which parses.
 * - D2 PROMISED: `searchDocumentsRoute` answers hits that parse, and its declared 503 when no
 *   embeddings provider resolves.
 * - D3 PROMISED: `ingestDocumentRoute` answers a new document (201) and the same text again (200,
 *   `deduplicated`), both parsing; with no embeddings provider, its declared 503.
 * - D4 PROMISED: `retryDocumentRoute` answers 202 for a failed document of the caller's, and its
 *   declared 404 for one nobody can see.
 * - D5 PROMISED: every one of them refuses a request with no credentials.
 * - D6 PROMISED: `getDocumentRoute`, `documentCardRoute`, `documentContentRoute` and
 *   `documentPassagesRoute` answer an indexed document of the caller's, each parsing, and their
 *   declared 404 for a document nobody can see.
 * - D7 PROMISED: `documentContentRoute` answers a document with no text its declared 409
 *   `document_not_converted` while converting and `document_conversion_failed` once it failed.
 * - D8 PROMISED: `documentFacetsRoute` answers a member the facets, which parse.
 * - D9 PROMISED: `setDocumentVisibilityRoute` answers the owner the document, which parses; an
 *   unknown one is its 404.
 * - D10 PROMISED: `reembedDocumentsRoute` answers an admin 202 and a member its declared 403.
 * - D11 PROMISED: `contextualizeDocumentsRoute` answers its declared 404 `feature_disabled` with
 *   contextual prefixes off — by default, or to a role the app runs ahead of rollout (which
 *   reaches it while the organisation has not decided) by the organisation's override; on, an
 *   admin 202 and a member its declared 403.
 * - D12 PROMISED: `deleteDocumentRoute` answers 204, and its 404 for a document nobody can see.
 * - D14 PROMISED: `setDocumentWrittenRoute` answers the owner the document with its new date; an
 *   unknown one is its 404.
 * - D13 PROMISED: D6 to D12's and D14's routes refuse a request with no credentials.
 */
import {
  contextualizeDocumentsRoute,
  deleteDocumentRoute,
  documentCardRoute,
  documentContentRoute,
  documentFacetsRoute,
  documentPassagesRoute,
  getDocumentRoute,
  ingestDocumentRoute,
  listDocumentsRoute,
  reembedDocumentsRoute,
  retryDocumentRoute,
  searchDocumentsRoute,
  setDocumentVisibilityRoute,
  setDocumentWrittenRoute,
} from '@rocketflare/kit-contracts/routes/documents'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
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
  runsAheadOfRollout,
} from './host'

export const describeDocumentsRoutes = conformance(
  'route:documents',
  (host: RouteHost) => `route:documents over ${host.name}`,
  host => {
    const org = once(() => host.organisation())
    /** An indexed text document of the owner's. */
    const indexed = once(async () => {
      const { owner } = await org()
      const doc = (await expectAnswer(
        host,
        ingestDocumentRoute,
        await callAs(host, ingestDocumentRoute, owner, {
          body: { title: 'Indexed', text: 'A document the conformance suite reads back.' },
        })
      )) as { id: string }
      return doc.id
    })
    const unknown = { params: { id: NO_SUCH_ID } }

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

    for (const route of [
      getDocumentRoute,
      documentCardRoute,
      documentContentRoute,
      documentPassagesRoute,
    ]) {
      it(`D6 ${route.id}: an indexed document parses; an unknown one is 404`, async () => {
        const { owner } = await org()
        await expectAnswer(
          host,
          route,
          await callAs(host, route, owner, { params: { id: await indexed() } })
        )
        await expectRefusal(await callAs(host, route, owner, unknown), declared(route, 404))
      })
    }

    it('D7 documents.content: no text yet is 409, converting or failed', async () => {
      const o = await org()
      for (const [failed, code] of [
        [false, 'document_not_converted'],
        [true, 'document_conversion_failed'],
      ] as const) {
        const id = await host.seed.documentWithoutText(o, failed)
        await expectRefusal(
          await callAs(host, documentContentRoute, o.owner, { params: { id } }),
          declared(documentContentRoute, 409, code)
        )
      }
    })

    it('D8 documents.facets: a member reads them', async () => {
      await expectAnswer(
        host,
        documentFacetsRoute,
        await callAs(host, documentFacetsRoute, (await org()).member)
      )
    })

    it('D9 documents.visibility: the owner sets it; an unknown document is 404', async () => {
      const { owner } = await org()
      const body = { visibility: 'tenant', groupIds: [] }
      await expectAnswer(
        host,
        setDocumentVisibilityRoute,
        await callAs(host, setDocumentVisibilityRoute, owner, {
          params: { id: await indexed() },
          body,
        })
      )
      await expectRefusal(
        await callAs(host, setDocumentVisibilityRoute, owner, { ...unknown, body }),
        declared(setDocumentVisibilityRoute, 404)
      )
    })

    it('D14 documents.written: the owner sets the date; an unknown document is 404', async () => {
      const { owner } = await org()
      const body = { writtenOn: '2022-03-04' }
      const res = await callAs(host, setDocumentWrittenRoute, owner, {
        params: { id: await indexed() },
        body,
      })
      const doc = (await expectAnswer(host, setDocumentWrittenRoute, res)) as { writtenAt?: Date }
      expect(doc.writtenAt).toEqual(new Date('2022-03-04T00:00:00Z'))
      await expectRefusal(
        await callAs(host, setDocumentWrittenRoute, owner, { ...unknown, body }),
        declared(setDocumentWrittenRoute, 404)
      )
    })

    it('D10 documents.reembed: 202 for an admin; a member 403', async () => {
      const { owner, member } = await org()
      await expectAnswer(
        host,
        reembedDocumentsRoute,
        await callAs(host, reembedDocumentsRoute, owner)
      )
      await expectRefusal(
        await callAs(host, reembedDocumentsRoute, member),
        declared(reembedDocumentsRoute, 403)
      )
    })

    it('D11 documents.contextualize: off is 404 feature_disabled (the cohort’s by override); on, 202 and a member 403', async () => {
      const o = await host.organisation()
      const off = declared(contextualizeDocumentsRoute, 404, 'feature_disabled')
      // Nothing decided: off by default, on for an owner the app runs ahead of rollout.
      const undecided = await callAs(host, contextualizeDocumentsRoute, o.owner)
      if (runsAheadOfRollout(host, 'owner')) {
        await expectAnswer(host, contextualizeDocumentsRoute, undecided)
      } else {
        await expectRefusal(undecided, off)
      }
      // The organisation's override off outranks the cohort.
      await host.seed.knowledgeContext(o, false)
      await expectRefusal(await callAs(host, contextualizeDocumentsRoute, o.owner), off)
      await host.seed.knowledgeContext(o, true)
      await expectAnswer(
        host,
        contextualizeDocumentsRoute,
        await callAs(host, contextualizeDocumentsRoute, o.owner)
      )
      await expectRefusal(
        await callAs(host, contextualizeDocumentsRoute, o.member),
        declared(contextualizeDocumentsRoute, 403)
      )
    })

    it('D12 documents.delete: 204; an unknown document is 404', async () => {
      const o = await org()
      const id = await host.seed.failedDocument(o)
      await expectAnswer(
        host,
        deleteDocumentRoute,
        await callAs(host, deleteDocumentRoute, o.owner, { params: { id } })
      )
      await expectRefusal(
        await callAs(host, deleteDocumentRoute, o.owner, unknown),
        declared(deleteDocumentRoute, 404)
      )
    })

    itRequiresSignIn(host, listDocumentsRoute)
    for (const route of [
      getDocumentRoute,
      documentCardRoute,
      documentContentRoute,
      documentPassagesRoute,
      deleteDocumentRoute,
    ]) {
      itRequiresSignIn(host, route, () => unknown)
    }
    itRequiresSignIn(host, setDocumentVisibilityRoute, () => ({
      ...unknown,
      body: { visibility: 'tenant', groupIds: [] },
    }))
    itRequiresSignIn(host, setDocumentWrittenRoute, () => ({
      ...unknown,
      body: { writtenOn: '2022-03-04' },
    }))
    itRequiresSignIn(host, documentFacetsRoute)
    itRequiresSignIn(host, reembedDocumentsRoute)
    itRequiresSignIn(host, contextualizeDocumentsRoute)
    itRequiresSignIn(host, searchDocumentsRoute, () => ({ body: { query: 'x' } }))
    itRequiresSignIn(host, ingestDocumentRoute, () => ({ body: { title: 't', text: 'x' } }))
    itRequiresSignIn(host, retryDocumentRoute, () => ({ params: { id: NO_SUCH_ID } }))
  },
  { unit: KIT_UNIT_IDS.knowledge }
)
