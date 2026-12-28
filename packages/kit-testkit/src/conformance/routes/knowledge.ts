/**
 * The knowledge routes' conformance suite (`route:knowledge`, `@rocketflare/kit-contracts/routes/knowledge`).
 *
 * - N1 PROMISED: with knowledge facts off, every route answers the declared 404
 *   `feature_disabled`, which a caller tells apart from an ordinary 404: off by default, and, to a
 *   role the app runs ahead of rollout (whom no route refuses so while the organisation has not
 *   decided), by the organisation's override.
 * - N2 PROMISED: with them on, `listKnowledgeReviewRoute` answers a page of review items, which
 *   parses.
 * - N3 PROMISED: `reviewFactRoute` settles a fact the caller may review, and the answer parses; a
 *   fact nobody can see is the declared 404 `not_found`.
 * - N4 PROMISED: every route refuses a request with no credentials.
 * - N5 PROMISED: `listKnowledgeEntitiesRoute`, `knowledgeMapRoute`, `mentionedFactsRoute` and `documentFactsRoute`
 *   answer the owner what they read, each parsing.
 * - N6 PROMISED: `entityCardRoute` answers an entity's card and `entityConnectionsRoute` what it is joined to, which parse; an entity nobody can
 *   see is its declared 404 `not_found`.
 * - N7 PROMISED: `mergeEntityRoute` merges a staging entity into another, and the answer parses;
 *   merging it again is its declared 409.
 * - N8 PROMISED: `keepEntitySeparateRoute` settles a possible match as distinct; the answer
 *   parses.
 * - N9 PROMISED: where the app registers an entity type with a table, `promoteCandidatesRoute`
 *   answers the rows a staging entity may become, which parse, and `promoteEntityRoute` promotes
 *   it (parses); promoting it again is its declared 409.
 */

import type { AnyRouteContract } from '@rocketflare/kit-contracts/routes/contract'
import {
  documentFactsRoute,
  entityCardRoute,
  entityConnectionsRoute,
  keepEntitySeparateRoute,
  knowledgeMapRoute,
  listKnowledgeEntitiesRoute,
  listKnowledgeReviewRoute,
  mentionedFactsRoute,
  mergeEntityRoute,
  promoteCandidatesRoute,
  promoteEntityRoute,
  readDocumentAgainRoute,
  reviewFactRoute,
} from '@rocketflare/kit-contracts/routes/knowledge'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import {
  type ContractCall,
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

const unknown = { params: { id: NO_SUCH_ID } }

/** One call of each route, enough to reach its gate: what N1 and N4 send. */
const CALLS: ReadonlyArray<readonly [AnyRouteContract, ContractCall]> = [
  [listKnowledgeReviewRoute, {}],
  [reviewFactRoute, { ...unknown, body: { action: 'confirm' } }],
  [listKnowledgeEntitiesRoute, {}],
  [knowledgeMapRoute, {}],
  [entityCardRoute, { params: { type: 'core.company', id: NO_SUCH_ID } }],
  [entityConnectionsRoute, { params: { type: 'core.company', id: NO_SUCH_ID } }],
  [promoteCandidatesRoute, unknown],
  [mergeEntityRoute, { ...unknown, body: { into: { kind: 'staging', id: NO_SUCH_ID } } }],
  [promoteEntityRoute, { ...unknown, body: { id: 'x' } }],
  [keepEntitySeparateRoute, unknown],
  [mentionedFactsRoute, { query: { q: 'x' } }],
  [documentFactsRoute, unknown],
  [readDocumentAgainRoute, unknown],
]

export const describeKnowledgeRoutes = conformance(
  'route:knowledge',
  (host: RouteHost) => `route:knowledge over ${host.name}`,
  host => {
    const off = once(() => host.organisation())
    const on = once(async () => {
      const o = await host.organisation()
      await host.seed.knowledgeFacts(o, true)
      return o
    })

    it('N1 knowledge: off, every route is 404 feature_disabled (the cohort’s by override)', async () => {
      const o = await off()
      // Nothing decided: off by default; an owner the app runs ahead of rollout passes the gate.
      const ahead = runsAheadOfRollout(host, 'owner')
      for (const [route, call] of CALLS) {
        const res = await callAs(host, route, o.owner, call)
        if (!ahead) {
          await expectRefusal(res, declared(route, 404, 'feature_disabled'))
          continue
        }
        const text = await res.text()
        const code = res.status === 404 ? (JSON.parse(text) as { code?: unknown }).code : null
        expect(code, `${route.id}: ${res.status} ${text.slice(0, 200)}`).not.toBe(
          'feature_disabled'
        )
      }
      // The organisation's override off outranks the cohort.
      await host.seed.knowledgeFacts(o, false)
      for (const [route, call] of CALLS) {
        await expectRefusal(
          await callAs(host, route, o.owner, call),
          declared(route, 404, 'feature_disabled')
        )
      }
    })

    it('N2 knowledge.review.list: a page of review items parses', async () => {
      const o = await on()
      await host.seed.fact(o)
      const res = await callAs(host, listKnowledgeReviewRoute, o.owner, { query: { page: 1 } })
      await expectAnswer(host, listKnowledgeReviewRoute, res)
    })

    it('N3 knowledge.facts.review: a fact settles and parses; an unknown one is 404', async () => {
      const o = await on()
      const id = await host.seed.fact(o)
      await expectAnswer(
        host,
        reviewFactRoute,
        await callAs(host, reviewFactRoute, o.owner, {
          params: { id },
          body: { action: 'confirm' },
        })
      )
      await expectRefusal(
        await callAs(host, reviewFactRoute, o.owner, {
          params: { id: NO_SUCH_ID },
          body: { action: 'confirm' },
        }),
        declared(reviewFactRoute, 404, 'not_found')
      )
    })

    it('N5 knowledge.entities, mentioned and document facts: each parses', async () => {
      const o = await on()
      const { source, documentId } = await host.seed.entities(o)
      await expectAnswer(
        host,
        listKnowledgeEntitiesRoute,
        await callAs(host, listKnowledgeEntitiesRoute, o.owner, { query: { page: 1 } })
      )
      await expectAnswer(
        host,
        knowledgeMapRoute,
        await callAs(host, knowledgeMapRoute, o.owner, {})
      )
      await expectAnswer(
        host,
        mentionedFactsRoute,
        await callAs(host, mentionedFactsRoute, o.owner, { query: { q: 'Northwind' } })
      )
      await expectAnswer(
        host,
        documentFactsRoute,
        await callAs(host, documentFactsRoute, o.owner, { params: { id: documentId } })
      )
      expect(source.id).toBeTruthy()
      await expectRefusal(
        await callAs(host, readDocumentAgainRoute, o.owner, unknown),
        declared(readDocumentAgainRoute, 404, 'not_found')
      )
    })

    it('N6 knowledge.entities.card: a card parses; an unknown entity is 404', async () => {
      const o = await on()
      const { source } = await host.seed.entities(o)
      await expectAnswer(
        host,
        entityCardRoute,
        await callAs(host, entityCardRoute, o.owner, {
          params: { type: source.type, id: source.id },
        })
      )
      await expectAnswer(
        host,
        entityConnectionsRoute,
        await callAs(host, entityConnectionsRoute, o.owner, {
          params: { type: source.type, id: source.id },
        })
      )
      await expectRefusal(
        await callAs(host, entityCardRoute, o.owner, {
          params: { type: source.type, id: NO_SUCH_ID },
        }),
        declared(entityCardRoute, 404, 'not_found')
      )
    })

    it('N7 knowledge.entities.merge: merges and parses; again is 409', async () => {
      const o = await on()
      const { source, target } = await host.seed.entities(o)
      const call = {
        params: { id: source.id },
        body: { into: { kind: 'staging', id: target.id } },
      }
      await expectAnswer(
        host,
        mergeEntityRoute,
        await callAs(host, mergeEntityRoute, o.owner, call)
      )
      await expectRefusal(
        await callAs(host, mergeEntityRoute, o.owner, call),
        declared(mergeEntityRoute, 409)
      )
    })

    it('N8 knowledge.entities.keep-separate: settles a possible match; parses', async () => {
      const o = await on()
      const { source } = await host.seed.entities(o)
      await expectAnswer(
        host,
        keepEntitySeparateRoute,
        await callAs(host, keepEntitySeparateRoute, o.owner, { params: { id: source.id } })
      )
    })

    it('N9 knowledge.entities.promote: candidates parse; promotes; again is 409', async () => {
      const o = await on()
      const seeded = await host.seed.promotable(o)
      if (!seeded) return
      const params = { id: seeded.entity.id }
      await expectAnswer(
        host,
        promoteCandidatesRoute,
        await callAs(host, promoteCandidatesRoute, o.owner, { params })
      )
      const call = { params, body: { id: seeded.rowId } }
      await expectAnswer(
        host,
        promoteEntityRoute,
        await callAs(host, promoteEntityRoute, o.owner, call)
      )
      await expectRefusal(
        await callAs(host, promoteEntityRoute, o.owner, call),
        declared(promoteEntityRoute, 409)
      )
    })

    for (const [route, call] of CALLS) {
      itRequiresSignIn(host, route, () => call)
    }
  },
  { unit: KIT_UNIT_IDS.knowledge }
)
