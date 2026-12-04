/**
 * The activity routes' conformance suite (`route:activity`, `@rocketflare/kit-contracts/routes/activity`).
 *
 * - A1 PROMISED: `listActivityRoute` answers an admin a page of events, which parses.
 * - A2 PROMISED: a plain member is refused with its declared 403.
 * - A3 PROMISED: it refuses a request with no credentials.
 */
import { listActivityRoute } from '@rocketflare/kit-contracts/routes/activity'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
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

export const describeActivityRoutes = conformance(
  'route:activity',
  (host: RouteHost) => `route:activity over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('A1 activity.list: a page of events parses', async () => {
      const res = await callAs(host, listActivityRoute, (await org()).owner, { query: { page: 1 } })
      await expectAnswer(host, listActivityRoute, res)
    })

    it('A2 activity.list: a member is refused, 403', async () => {
      const res = await callAs(host, listActivityRoute, (await org()).member)
      await expectRefusal(res, declared(listActivityRoute, 403))
    })

    itRequiresSignIn(host, listActivityRoute)
  },
  { unit: KIT_UNIT_IDS.core }
)
