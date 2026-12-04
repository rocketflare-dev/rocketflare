/**
 * The feedback routes' conformance suite (`route:feedback`, `@rocketflare/kit-contracts/routes/feedback`).
 *
 * - B1 PROMISED: `listFeedbackRoute` answers an admin a page of feedback, which parses.
 * - B2 PROMISED: a plain member is refused with its declared 403.
 * - B3 PROMISED: `rateAnswerRoute` answers 201 with the vote; an answer the member cannot read is
 *   its declared 404.
 * - B4 PROMISED: `listMyFeedbackRoute` answers the member's own votes, which parse.
 * - B5 PROMISED: `withdrawFeedbackRoute` answers 204.
 * - B6 PROMISED: each refuses a request with no credentials.
 */
import {
  listFeedbackRoute,
  listMyFeedbackRoute,
  rateAnswerRoute,
  withdrawFeedbackRoute,
} from '@rocketflare/kit-contracts/routes/feedback'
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
  required,
} from './host'

const nothing = { target: 'message' as const, targetId: NO_SUCH_ID }

export const describeFeedbackRoutes = conformance(
  'route:feedback',
  (host: RouteHost) => `route:feedback over ${host.name}`,
  host => {
    const org = once(() => host.organisation())
    const answer = once(async () => required(host.seed.answer, 'seed.answer')(await org()))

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

    it('B3 feedback.rate: 201 with the vote; an answer the member cannot read is 404', async () => {
      const { member } = await org()
      const res = await callAs(host, rateAnswerRoute, member, {
        body: { ...(await answer()), rating: 1 },
      })
      expect(await expectAnswer(host, rateAnswerRoute, res)).toMatchObject({ rating: 1 })
      await expectRefusal(
        await callAs(host, rateAnswerRoute, member, {
          body: { target: 'agent_run', targetId: NO_SUCH_ID, rating: 1 },
        }),
        declared(rateAnswerRoute, 404, 'agent_run_not_found')
      )
      await expectRefusal(
        await callAs(host, rateAnswerRoute, member, { body: { ...nothing, rating: 1 } }),
        declared(rateAnswerRoute, 404, 'message_not_found')
      )
    })

    it('B4 feedback.mine: the member’s own votes parse', async () => {
      const { member } = await org()
      const { target, targetId } = await answer()
      await callAs(host, rateAnswerRoute, member, { body: { target, targetId, rating: -1 } })
      const res = await callAs(host, listMyFeedbackRoute, member, {
        query: { target, targetIds: targetId },
      })
      const mine = (await expectAnswer(host, listMyFeedbackRoute, res)) as { items: unknown[] }
      expect(mine.items).toHaveLength(1)
    })

    it('B5 feedback.withdraw: 204', async () => {
      const { member } = await org()
      const params = await answer()
      await callAs(host, rateAnswerRoute, member, { body: { ...params, rating: 1 } })
      await expectAnswer(
        host,
        withdrawFeedbackRoute,
        await callAs(host, withdrawFeedbackRoute, member, { params })
      )
    })

    itRequiresSignIn(host, listFeedbackRoute)
    itRequiresSignIn(host, listMyFeedbackRoute, () => ({
      query: { target: 'message', targetIds: NO_SUCH_ID },
    }))
    itRequiresSignIn(host, rateAnswerRoute, () => ({ body: { ...nothing, rating: 1 } }))
    itRequiresSignIn(host, withdrawFeedbackRoute, () => ({ params: nothing }))
  },
  { unit: KIT_UNIT_IDS.agents }
)
