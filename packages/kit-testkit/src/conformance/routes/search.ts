/**
 * The search route's conformance suite (`route:search`, `@rocketflare/kit-contracts/routes/search`).
 *
 * - S1 PROMISED: `searchEverythingRoute` answers the owner and a member groups that parse; nothing
 *   typed is a 400.
 * - S2 PROMISED: it refuses a request with no credentials.
 */
import { searchEverythingRoute } from '@rocketflare/kit-contracts/routes/search'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import { callAs, expectAnswer, itRequiresSignIn, once, type RouteHost } from './host'

export const describeSearchRoutes = conformance(
  'route:search',
  (host: RouteHost) => `route:search over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('S1 search.everything: the owner’s and a member’s answers parse; no words is a 400', async () => {
      const { owner, member } = await org()
      for (const as of [owner, member]) {
        const answer = await callAs(host, searchEverythingRoute, as, { query: { q: 'a' } })
        await expectAnswer(host, searchEverythingRoute, answer)
      }
      const empty = await callAs(host, searchEverythingRoute, owner, { query: { q: ' ' } })
      expect(empty.status).toBe(400)
    })

    itRequiresSignIn(host, searchEverythingRoute, () => ({ query: { q: 'a' } }))
  },
  { unit: KIT_UNIT_IDS.core }
)
