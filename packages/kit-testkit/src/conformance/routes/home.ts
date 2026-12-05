/**
 * The Home route's conformance suite (`route:home`, `@rocketflare/kit-contracts/routes/home`).
 *
 * - E1 PROMISED: `getHomeSummaryRoute` answers the owner and a member a summary that parses.
 * - E2 PROMISED: it refuses a request with no credentials.
 */
import { getHomeSummaryRoute } from '@rocketflare/kit-contracts/routes/home'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { it } from 'vitest'
import { conformance } from '../index'
import { callAs, expectAnswer, itRequiresSignIn, once, type RouteHost } from './host'

export const describeHomeRoutes = conformance(
  'route:home',
  (host: RouteHost) => `route:home over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('E1 home.summary: the owner’s and a member’s summary parse', async () => {
      const { owner, member } = await org()
      for (const as of [owner, member]) {
        await expectAnswer(host, getHomeSummaryRoute, await callAs(host, getHomeSummaryRoute, as))
      }
    })

    itRequiresSignIn(host, getHomeSummaryRoute)
  },
  { unit: KIT_UNIT_IDS.core }
)
