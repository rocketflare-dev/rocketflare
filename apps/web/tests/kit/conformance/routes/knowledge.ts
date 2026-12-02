/**
 * The knowledge routes' conformance suite (`route:knowledge`, `@rocketflare/shared/routes/knowledge`).
 *
 * - N1 PROMISED: with knowledge facts off, both routes answer the declared 404 `feature_disabled`,
 *   which a caller tells apart from an ordinary 404.
 * - N2 PROMISED: with them on, `listKnowledgeReviewRoute` answers a page of review items, which
 *   parses.
 * - N3 PROMISED: `reviewFactRoute` settles a fact the caller may review, and the answer parses; a
 *   fact nobody can see is the declared 404 `not_found`.
 * - N4 PROMISED: both refuse a request with no credentials.
 */
import { listKnowledgeReviewRoute, reviewFactRoute } from '@rocketflare/shared/routes/knowledge'
import { it } from 'vitest'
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

    it('N1 knowledge: off, both routes are 404 feature_disabled', async () => {
      const { owner } = await off()
      await expectRefusal(
        await callAs(host, listKnowledgeReviewRoute, owner),
        declared(listKnowledgeReviewRoute, 404, 'feature_disabled')
      )
      await expectRefusal(
        await callAs(host, reviewFactRoute, owner, {
          params: { id: NO_SUCH_ID },
          body: { action: 'confirm' },
        }),
        declared(reviewFactRoute, 404, 'feature_disabled')
      )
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

    itRequiresSignIn(host, listKnowledgeReviewRoute)
    itRequiresSignIn(host, reviewFactRoute, () => ({
      params: { id: NO_SUCH_ID },
      body: { action: 'confirm' },
    }))
  }
)
