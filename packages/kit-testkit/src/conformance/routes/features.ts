/**
 * The features route's conformance suite (`route:features`, `@rocketflare/kit-contracts/routes/features`).
 * The flags are the app's (`host.contracts`): a flag no unit declares fails the parse.
 *
 * - F1 PROMISED: `listFeaturesRoute` answers any member the flags in effect, which parse.
 * - F2 PROMISED: it refuses a request with no credentials.
 */
import { listFeaturesRoute } from '@rocketflare/kit-contracts/routes/features'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { it } from 'vitest'
import { conformance } from '../index'
import { callAs, expectAnswer, itRequiresSignIn, once, type RouteHost } from './host'

export const describeFeaturesRoutes = conformance(
  'route:features',
  (host: RouteHost) => `route:features over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('F1 features.list: the flags in effect parse', async () => {
      const res = await callAs(host, listFeaturesRoute, (await org()).member)
      await expectAnswer(host, listFeaturesRoute, res)
    })

    itRequiresSignIn(host, listFeaturesRoute)
  },
  { unit: KIT_UNIT_IDS.core }
)
