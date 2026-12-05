/**
 * The members routes' conformance suite (`route:members`, `@rocketflare/kit-contracts/routes/members`).
 *
 * - M1 PROMISED: `listMembersRoute` answers any member a page of the organisation's members, which
 *   parses with the contract.
 * - M2 PROMISED: `updateMemberRoleRoute` answers the member and the new role; a member changing a
 *   role is its declared 403; an id the organisation has no member with is its declared 404.
 * - M3 PROMISED: `setMemberGroupsRoute` answers the member's groups; a member is its declared 403;
 *   an id the organisation has no member with is its declared 400 `not_a_member`.
 * - M4 PROMISED: `removeMemberRoute` answers 204; a member removing someone is its declared 403; an
 *   unknown member its declared 404.
 * - M5 PROMISED: each refuses a request with no credentials.
 */
import {
  listMembersRoute,
  removeMemberRoute,
  setMemberGroupsRoute,
  updateMemberRoleRoute,
} from '@rocketflare/kit-contracts/routes/members'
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

    it('M2 members.update-role: the member and the role; a member is 403; unknown is 404', async () => {
      const o = await org()
      const userId = required(o.memberId, 'memberId')
      const res = await callAs(host, updateMemberRoleRoute, o.owner, {
        params: { userId },
        body: { role: 'member' },
      })
      expect(await expectAnswer(host, updateMemberRoleRoute, res)).toEqual({
        userId,
        role: 'member',
      })
      await expectRefusal(
        await callAs(host, updateMemberRoleRoute, o.member, {
          params: { userId: required(o.ownerId, 'ownerId') },
          body: { role: 'member' },
        }),
        declared(updateMemberRoleRoute, 403)
      )
      await expectRefusal(
        await callAs(host, updateMemberRoleRoute, o.owner, {
          params: { userId: NO_SUCH_ID },
          body: { role: 'admin' },
        }),
        declared(updateMemberRoleRoute, 404)
      )
    })

    it('M3 members.set-groups: the member’s groups; a member is 403; not a member is 400', async () => {
      const o = await org()
      const userId = required(o.memberId, 'memberId')
      const group = await host.seed.group(o)
      const res = await callAs(host, setMemberGroupsRoute, o.owner, {
        params: { userId },
        body: { groupIds: [group] },
      })
      const answer = (await expectAnswer(host, setMemberGroupsRoute, res)) as {
        items: { id: string }[]
      }
      expect(answer.items.map(g => g.id)).toEqual([group])
      await expectRefusal(
        await callAs(host, setMemberGroupsRoute, o.member, {
          params: { userId },
          body: { groupIds: [] },
        }),
        declared(setMemberGroupsRoute, 403)
      )
      await expectRefusal(
        await callAs(host, setMemberGroupsRoute, o.owner, {
          params: { userId: NO_SUCH_ID },
          body: { groupIds: [] },
        }),
        declared(setMemberGroupsRoute, 400, 'not_a_member')
      )
    })

    it('M4 members.remove: 204; a member is 403; unknown is 404', async () => {
      const o = await host.organisation()
      await expectRefusal(
        await callAs(host, removeMemberRoute, o.member, {
          params: { userId: required(o.ownerId, 'ownerId') },
        }),
        declared(removeMemberRoute, 403)
      )
      await expectRefusal(
        await callAs(host, removeMemberRoute, o.owner, { params: { userId: NO_SUCH_ID } }),
        declared(removeMemberRoute, 404)
      )
      const res = await callAs(host, removeMemberRoute, o.owner, {
        params: { userId: required(o.memberId, 'memberId') },
      })
      await expectAnswer(host, removeMemberRoute, res)
    })

    const someone = () => ({ params: { userId: NO_SUCH_ID } })
    itRequiresSignIn(host, listMembersRoute)
    itRequiresSignIn(host, updateMemberRoleRoute, () => ({
      ...someone(),
      body: { role: 'member' },
    }))
    itRequiresSignIn(host, setMemberGroupsRoute, () => ({ ...someone(), body: { groupIds: [] } }))
    itRequiresSignIn(host, removeMemberRoute, someone)
  },
  { unit: KIT_UNIT_IDS.core }
)
