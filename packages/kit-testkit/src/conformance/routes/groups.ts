/**
 * The groups routes' conformance suite (`route:groups`, `@rocketflare/kit-contracts/routes/groups`).
 *
 * - P1 PROMISED: `listGroupsRoute` answers an admin the groups, which parse; a member gets its 403.
 * - P2 PROMISED: `getGroupRoute` answers one group with its people, which parses; an id the
 *   organisation has no group with is its declared 404; a member gets its 403.
 * - P3 PROMISED: `listMyGroupsRoute` answers any member their own groups.
 * - P4 PROMISED: `listGroupTypesRoute`, `createGroupTypeRoute` (201) and `updateGroupTypeRoute`
 *   answer types that parse; a member gets each one's 403; an unknown type is the update's 404.
 * - P5 PROMISED: `createGroupRoute` (201) and `updateGroupRoute` answer the group; a member gets
 *   each one's 403; an unknown group is the update's 404.
 * - P6 PROMISED: `addGroupMembersRoute` answers the group with its people and
 *   `removeGroupMemberRoute` 204; a member gets each one's 403; an unknown group is each one's 404.
 * - P7 PROMISED: `deleteGroupRoute` and `deleteGroupTypeRoute` refuse while the group still
 *   controls access to something, with the declared 409, and answer 204 with `force` (or without
 *   it, in an app whose host has nothing to restrict); an unknown id is each one's 404; a member
 *   gets each one's 403.
 * - P8 PROMISED: each refuses a request with no credentials.
 */
import {
  addGroupMembersRoute,
  createGroupRoute,
  createGroupTypeRoute,
  deleteGroupRoute,
  deleteGroupTypeRoute,
  getGroupRoute,
  listGroupsRoute,
  listGroupTypesRoute,
  listMyGroupsRoute,
  removeGroupMemberRoute,
  updateGroupRoute,
  updateGroupTypeRoute,
} from '@rocketflare/kit-contracts/routes/groups'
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

const name = (prefix: string) => `${prefix} ${crypto.randomUUID().slice(0, 8)}`

export const describeGroupsRoutes = conformance(
  'route:groups',
  (host: RouteHost) => `route:groups over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    /** A new type, and a group of it, made through the routes. */
    async function typeAndGroup() {
      const { owner } = await org()
      const type = (await (
        await callAs(host, createGroupTypeRoute, owner, { body: { name: name('Type') } })
      ).json()) as { id: string }
      const group = (await (
        await callAs(host, createGroupRoute, owner, {
          body: { groupTypeId: type.id, name: name('Group') },
        })
      ).json()) as { id: string }
      return { typeId: type.id, groupId: group.id }
    }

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

    it('P3 groups.mine: a member’s own groups parse', async () => {
      const res = await callAs(host, listMyGroupsRoute, (await org()).member)
      await expectAnswer(host, listMyGroupsRoute, res)
    })

    it('P4 group types: list, create (201) and update parse; 403 for a member; 404 unknown', async () => {
      const { owner, member } = await org()
      await expectAnswer(host, listGroupTypesRoute, await callAs(host, listGroupTypesRoute, owner))
      await expectRefusal(
        await callAs(host, listGroupTypesRoute, member),
        declared(listGroupTypesRoute, 403)
      )
      const created = await callAs(host, createGroupTypeRoute, owner, {
        body: { name: name('Type') },
      })
      const type = (await expectAnswer(host, createGroupTypeRoute, created)) as { id: string }
      await expectRefusal(
        await callAs(host, createGroupTypeRoute, member, { body: { name: name('Type') } }),
        declared(createGroupTypeRoute, 403)
      )
      const body = { name: name('Renamed') }
      await expectAnswer(
        host,
        updateGroupTypeRoute,
        await callAs(host, updateGroupTypeRoute, owner, { params: { id: type.id }, body })
      )
      await expectRefusal(
        await callAs(host, updateGroupTypeRoute, member, { params: { id: type.id }, body }),
        declared(updateGroupTypeRoute, 403)
      )
      await expectRefusal(
        await callAs(host, updateGroupTypeRoute, owner, { params: { id: NO_SUCH_ID }, body }),
        declared(updateGroupTypeRoute, 404)
      )
    })

    it('P5 groups: create (201) and update parse; 403 for a member; 404 unknown', async () => {
      const { owner, member } = await org()
      const { typeId } = await typeAndGroup()
      const create = { groupTypeId: typeId, name: name('Group') }
      const group = (await expectAnswer(
        host,
        createGroupRoute,
        await callAs(host, createGroupRoute, owner, { body: create })
      )) as { id: string }
      await expectRefusal(
        await callAs(host, createGroupRoute, member, { body: { ...create, name: name('G') } }),
        declared(createGroupRoute, 403)
      )
      const body = { name: name('Renamed') }
      await expectAnswer(
        host,
        updateGroupRoute,
        await callAs(host, updateGroupRoute, owner, { params: { id: group.id }, body })
      )
      await expectRefusal(
        await callAs(host, updateGroupRoute, member, { params: { id: group.id }, body }),
        declared(updateGroupRoute, 403)
      )
      await expectRefusal(
        await callAs(host, updateGroupRoute, owner, { params: { id: NO_SUCH_ID }, body }),
        declared(updateGroupRoute, 404)
      )
    })

    it('P6 group members: added and removed; 403 for a member; 404 unknown', async () => {
      const o = await org()
      const { groupId: id } = await typeAndGroup()
      const userId = required(o.memberId, 'memberId')
      const added = (await expectAnswer(
        host,
        addGroupMembersRoute,
        await callAs(host, addGroupMembersRoute, o.owner, {
          params: { id },
          body: { userIds: [userId] },
        })
      )) as { members: { userId: string }[] }
      expect(added.members.map(m => m.userId)).toContain(userId)
      await expectRefusal(
        await callAs(host, addGroupMembersRoute, o.member, {
          params: { id },
          body: { userIds: [userId] },
        }),
        declared(addGroupMembersRoute, 403)
      )
      await expectRefusal(
        await callAs(host, addGroupMembersRoute, o.owner, {
          params: { id: NO_SUCH_ID },
          body: { userIds: [userId] },
        }),
        declared(addGroupMembersRoute, 404)
      )
      await expectRefusal(
        await callAs(host, removeGroupMemberRoute, o.member, { params: { id, userId } }),
        declared(removeGroupMemberRoute, 403)
      )
      await expectRefusal(
        await callAs(host, removeGroupMemberRoute, o.owner, {
          params: { id: NO_SUCH_ID, userId },
        }),
        declared(removeGroupMemberRoute, 404)
      )
      await expectAnswer(
        host,
        removeGroupMemberRoute,
        await callAs(host, removeGroupMemberRoute, o.owner, { params: { id, userId } })
      )
    })

    it('P7 deletes: 409 while in use, 204 forced; 404 unknown; 403 for a member', async () => {
      const o = await org()
      const restrict = required(host.seed.restrictTo, 'seed.restrictTo')
      const { typeId, groupId } = await typeAndGroup()
      const second = await typeAndGroup()
      // An app with nothing a group controls access to (no visibility resource composed) restricts
      // nothing: its groups are never in use, and delete answers 204 without `force`.
      const inUse =
        (await restrict(o, groupId)) !== false && (await restrict(o, second.groupId)) !== false

      for (const [route, id] of [
        [deleteGroupRoute, groupId],
        [deleteGroupTypeRoute, second.typeId],
      ] as const) {
        await expectRefusal(
          await callAs(host, route, o.member, { params: { id } }),
          declared(route, 403)
        )
        await expectRefusal(
          await callAs(host, route, o.owner, { params: { id: NO_SUCH_ID } }),
          declared(route, 404)
        )
        if (inUse) {
          await expectRefusal(
            await callAs(host, route, o.owner, { params: { id } }),
            declared(route, 409, 'group_in_use')
          )
        }
        await expectAnswer(
          host,
          route,
          await callAs(host, route, o.owner, {
            params: { id },
            ...(inUse && { query: { force: '1' } }),
          })
        )
      }
      expect(typeId).not.toBe(second.typeId)
    })

    const one = () => ({ params: { id: NO_SUCH_ID } })
    itRequiresSignIn(host, listGroupsRoute)
    itRequiresSignIn(host, getGroupRoute, one)
    itRequiresSignIn(host, listMyGroupsRoute)
    itRequiresSignIn(host, listGroupTypesRoute)
    itRequiresSignIn(host, createGroupTypeRoute, () => ({ body: { name: 'Nope' } }))
    itRequiresSignIn(host, updateGroupTypeRoute, () => ({ ...one(), body: { name: 'Nope' } }))
    itRequiresSignIn(host, deleteGroupTypeRoute, one)
    itRequiresSignIn(host, createGroupRoute, () => ({
      body: { groupTypeId: NO_SUCH_ID, name: 'Nope' },
    }))
    itRequiresSignIn(host, updateGroupRoute, () => ({ ...one(), body: { name: 'Nope' } }))
    itRequiresSignIn(host, deleteGroupRoute, one)
    itRequiresSignIn(host, addGroupMembersRoute, () => ({
      ...one(),
      body: { userIds: [NO_SUCH_ID] },
    }))
    itRequiresSignIn(host, removeGroupMemberRoute, () => ({
      params: { id: NO_SUCH_ID, userId: NO_SUCH_ID },
    }))
  },
  { unit: KIT_UNIT_IDS.core }
)
