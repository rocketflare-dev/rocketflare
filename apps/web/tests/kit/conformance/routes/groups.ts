/**
 * The groups routes' conformance suite (`route:groups`, `@rocketflare/shared/routes/groups`).
 *
 * - P1 PROMISED: `listGroupsRoute` answers an admin the groups, which parse; a member gets its 403.
 * - P2 PROMISED: `getGroupRoute` answers one group with its people, which parses; an id the
 *   organisation has no group with is its declared 404; a member gets its 403.
 * - P3 PROMISED: both refuse a request with no credentials.
 */
import { getGroupRoute, listGroupsRoute } from '@rocketflare/shared/routes/groups'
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

export const describeGroupsRoutes = conformance(
  'route:groups',
  (host: RouteHost) => `route:groups over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('P1 groups.list: the groups parse; a member is refused, 403', async () => {
      const { owner, member } = await org()
      await expectAnswer(host, listGroupsRoute, await callAs(host, listGroupsRoute, owner))
      await expectRefusal(
        await callAs(host, listGroupsRoute, member),
        declared(listGroupsRoute, 403)
      )
    })

    it('P2 groups.get: a group parses; an unknown one is 404; a member is refused, 403', async () => {
      const o = await org()
      const id = await host.seed.group(o)
      await expectAnswer(
        host,
        getGroupRoute,
        await callAs(host, getGroupRoute, o.owner, { params: { id } })
      )
      await expectRefusal(
        await callAs(host, getGroupRoute, o.owner, { params: { id: NO_SUCH_ID } }),
        declared(getGroupRoute, 404)
      )
      await expectRefusal(
        await callAs(host, getGroupRoute, o.member, { params: { id } }),
        declared(getGroupRoute, 403)
      )
    })

    itRequiresSignIn(host, listGroupsRoute)
    itRequiresSignIn(host, getGroupRoute, () => ({ params: { id: NO_SUCH_ID } }))
  }
)
