/**
 * The feedback routes' conformance suite (`route:feedback`, `@rocketflare/shared/routes/feedback`).
 *
 * - B1 PROMISED: `listFeedbackRoute` answers an admin a page of feedback, which parses.
 * - B2 PROMISED: a plain member is refused with its declared 403.
 * - B3 PROMISED: it refuses a request with no credentials.
 */
import { listFeedbackRoute } from '@rocketflare/shared/routes/feedback'
import { it } from 'vitest'
import { conformance } from '../index'
import {
  callAs,
  declared,
  expectAnswer,
  expectRefusal,
  itRequiresSignIn,
  once,
  type RouteHost,
} from './host'

export const describeFeedbackRoutes = conformance(
  'route:feedback',
  (host: RouteHost) => `route:feedback over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('B1 feedback.list: a page of feedback parses', async () => {
      const res = await callAs(host, listFeedbackRoute, (await org()).owner, {
        query: { rating: 'down' },
      })
      await expectAnswer(host, listFeedbackRoute, res)
    })

    it('B2 feedback.list: a member is refused, 403', async () => {
      const res = await callAs(host, listFeedbackRoute, (await org()).member)
      await expectRefusal(res, declared(listFeedbackRoute, 403))
    })

    itRequiresSignIn(host, listFeedbackRoute)
  }
)
