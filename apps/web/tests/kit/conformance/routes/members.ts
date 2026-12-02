/**
 * The members routes' conformance suite (`route:members`, `@rocketflare/shared/routes/members`).
 *
 * - M1 PROMISED: `listMembersRoute` answers any member a page of the organisation's members, which
 *   parses with the contract.
 * - M2 PROMISED: it refuses a request with no credentials.
 */
import { listMembersRoute } from '@rocketflare/shared/routes/members'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import { callAs, expectAnswer, itRequiresSignIn, once, type RouteHost } from './host'

export const describeMembersRoutes = conformance(
  'route:members',
  (host: RouteHost) => `route:members over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('M1 members.list: a page of the organisation’s members parses', async () => {
      const res = await callAs(host, listMembersRoute, (await org()).member, {
        query: { page: 1, pageSize: 5 },
      })
      const page = (await expectAnswer(host, listMembersRoute, res)) as { items: unknown[] }
      expect(page.items).toHaveLength(2)
    })

    itRequiresSignIn(host, listMembersRoute)
  }
)
