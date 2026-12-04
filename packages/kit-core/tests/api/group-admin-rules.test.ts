/**
 * The group administration rules, tested at the SERVICE layer (`services/group-admin.ts`),
 * independently of `routes/groups.ts`, which an app may rewrite:
 *
 * - every entry point asserts its own CASL action — `manage Group` (admin+), `read Group` for the
 *   caller's own groups — and a powerless ability is refused with the route's 403 before a raw id
 *   is even looked at;
 * - the tenant predicate, for a person who is an admin of TWO tenants: every list, by-id read and
 *   write stays inside the auth context's tenant, and another tenant's id is the absent 404;
 * - deleting a group or a type that still grants access is 409 `group_in_use` with the counts,
 *   and forcing narrows the content (it keeps `visibility: 'groups'`), never opens it;
 * - each write records its activity row through the caller's `defer`, never inline, and nudges
 *   `entity.changed` tenant-wide plus `access.changed` to exactly the people whose access moved.
 */

import { documentGroups, documents } from '@rocketflare/kit-ai/schema'
import {
  createTestEnv,
  stubs,
  testHub,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import type { RealtimeEvent } from '@rocketflare/shared/realtime'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { activityEvents, groupMembers, groups, groupTypes } from '@/db/schema'
import { kit } from '@/kit'
import {
  addGroupMembersAs,
  createGroupAs,
  createGroupTypeAs,
  deleteGroupAs,
  deleteGroupTypeAs,
  type GroupAdminScope,
  getGroupAs,
  listGroupsAs,
  listGroupTypesAs,
  listMyGroups,
  removeGroupMemberAs,
  setMemberGroupsAs,
  updateGroupAs,
  updateGroupTypeAs,
} from '../../src/org/group-admin'
import { deleteGroup, groupIdsOfType } from '../../src/org/internal/groups'
import type { MembershipRole } from '../../src/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '../../src/permissions/internal/abilities'
import { countGroupGrants } from '../../src/permissions/internal/access'
import type { Realtime } from '../../src/realtime/internal/realtime'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()

type Actor = GroupAdminScope['auth']

function actor(userId: string, role: MembershipRole): Actor {
  return {
    user: { id: userId },
    ability: buildAbility({ role, isGlobalAdmin: false, features: [], domainRoles: {} }, kit.units),
  }
}

const powerless = (who: Actor): Actor => ({ ...who, ability: emptyAbility() })

/** A `defer` that keeps the work until `flush`, so a test sees what was deferred, not run. */
function collectingDefer() {
  const work: Array<() => Promise<unknown>> = []
  return {
    defer: (fn: () => Promise<unknown>) => {
      work.push(fn)
    },
    pending: () => work.length,
    flush: async () => {
      for (const fn of work.splice(0)) await fn()
    },
  }
}

/** Write dependencies whose activity rows and nudges are both collected until `flush`. */
function writeDeps(tenantId: string, auth: Actor) {
  const activity = collectingDefer()
  const nudges = collectingDefer()
  const env = createTestEnv()
  const realtime: Realtime = { defer: nudges.defer, hub: testHub(env) }
  return {
    deps: { db, units: testHost.units, tenantId, auth, defer: activity.defer, realtime },
    activity,
    nudges,
    /** The hub calls made once the nudges ran: method, target and event. */
    async broadcasts() {
      await nudges.flush()
      return stubs(env).hub.broadcasts.map(b => ({
        tenantId: b.tenantId,
        method: b.args[0] as string,
        target: b.args.length > 2 ? b.args[1] : undefined,
        event: b.args.at(-1) as RealtimeEvent,
      }))
    },
  }
}

const quiet = (tenantId: string, auth: Actor) => writeDeps(tenantId, auth).deps

let tenantA: string
let tenantB: string
let admin: string
let adminA: Actor
let adminB: Actor
let memberA: Actor
let memberAId: string
/** A member of tenant B only. */
let outsiderId: string

async function makeType(tenantId: string, name = `Type ${crypto.randomUUID().slice(0, 8)}`) {
  const [row] = await db.insert(groupTypes).values({ tenantId, name }).returning()
  return row?.id ?? ''
}

async function makeGroup(tenantId: string, typeId?: string, members: string[] = []) {
  const groupTypeId = typeId ?? (await makeType(tenantId))
  const [row] = await db
    .insert(groups)
    .values({ tenantId, groupTypeId, name: `Group ${crypto.randomUUID().slice(0, 8)}` })
    .returning()
  const id = row?.id ?? ''
  for (const userId of members)
    await db.insert(groupMembers).values({ tenantId, groupId: id, userId })
  return { id, typeId: groupTypeId }
}

async function restrictDocumentTo(tenantId: string, groupId: string) {
  const [doc] = await db
    .insert(documents)
    .values({ tenantId, title: 'Restricted', visibility: 'groups' })
    .returning()
  await db.insert(documentGroups).values({ tenantId, documentId: doc?.id ?? '', groupId })
  return doc?.id ?? ''
}

async function groupExists(id: string) {
  return (await db.select({ id: groups.id }).from(groups).where(eq(groups.id, id))).length === 1
}

beforeAll(async () => {
  tenantA = (await createTestTenant(db)).id
  tenantB = (await createTestTenant(db)).id
  // One person, an admin of both organisations.
  const both = await createTestUser(db)
  admin = both.id
  await linkUserToTenant(db, both.id, tenantA, 'admin')
  await linkUserToTenant(db, both.id, tenantB, 'admin')
  adminA = actor(both.id, 'admin')
  adminB = actor(both.id, 'admin')
  const member = await createTestUser(db)
  memberAId = member.id
  await linkUserToTenant(db, member.id, tenantA, 'member')
  memberA = actor(member.id, 'member')
  const outsider = await createTestUser(db)
  outsiderId = outsider.id
  await linkUserToTenant(db, outsider.id, tenantB, 'member')
})

describe('the CASL action, per entry point', () => {
  const id = 'not-a-uuid'
  const calls: Array<[string, (auth: Actor) => Promise<unknown>]> = [
    ['listMyGroups', auth => listMyGroups({ db, tenantId: tenantA, auth })],
    ['listGroupTypesAs', auth => listGroupTypesAs({ db, tenantId: tenantA, auth })],
    ['createGroupTypeAs', auth => createGroupTypeAs(quiet(tenantA, auth), { name: 'Refused' })],
    ['updateGroupTypeAs', auth => updateGroupTypeAs(quiet(tenantA, auth), id, { name: 'X' })],
    ['deleteGroupTypeAs', auth => deleteGroupTypeAs(quiet(tenantA, auth), id)],
    ['listGroupsAs', auth => listGroupsAs({ db, tenantId: tenantA, auth })],
    ['getGroupAs', auth => getGroupAs({ db, tenantId: tenantA, auth }, id)],
    [
      'createGroupAs',
      auth =>
        createGroupAs(quiet(tenantA, auth), { groupTypeId: crypto.randomUUID(), name: 'Refused' }),
    ],
    ['updateGroupAs', auth => updateGroupAs(quiet(tenantA, auth), id, { name: 'X' })],
    ['deleteGroupAs', auth => deleteGroupAs(quiet(tenantA, auth), id)],
    ['addGroupMembersAs', auth => addGroupMembersAs(quiet(tenantA, auth), id, [admin])],
    ['removeGroupMemberAs', auth => removeGroupMemberAs(quiet(tenantA, auth), id, id)],
    ['setMemberGroupsAs', auth => setMemberGroupsAs(quiet(tenantA, auth), id, [])],
  ]
  for (const [name, call] of calls) {
    it(`${name}: 403 for an ability that grants nothing, before the id is looked at`, async () => {
      await expect(call(powerless(adminA))).rejects.toMatchObject({
        statusCode: 403,
        code: 'forbidden',
      })
    })
  }

  it('a member reads their own groups, and nothing else', async () => {
    await expect(listMyGroups({ db, tenantId: tenantA, auth: memberA })).resolves.toBeDefined()
    for (const [name, call] of calls.slice(1)) {
      await expect(call(memberA), name).rejects.toMatchObject({ statusCode: 403 })
    }
  })

  it('a member granted admin of a unit still may not manage groups (the tenant role decides)', async () => {
    const unitAdmin: Actor = {
      user: { id: memberAId },
      ability: buildAbility(
        {
          role: 'member',
          isGlobalAdmin: false,
          features: [],
          domainRoles: { 'some-unit': 'admin' },
        },
        kit.units
      ),
    }
    await expect(listGroupsAs({ db, tenantId: tenantA, auth: unitAdmin })).rejects.toMatchObject({
      statusCode: 403,
    })
  })

  it('an admin with a malformed id gets the 404, so the 403 above came first', async () => {
    await expect(getGroupAs({ db, tenantId: tenantA, auth: adminA }, id)).rejects.toMatchObject({
      statusCode: 404,
    })
    await expect(
      removeGroupMemberAs(quiet(tenantA, adminA), crypto.randomUUID(), id)
    ).rejects.toMatchObject({ statusCode: 404, message: 'Not found: userId' })
  })
})

describe('the tenant predicate, for an admin of two organisations', () => {
  it('lists only the acting tenant’s types, groups and own groups', async () => {
    const typeB = await makeType(tenantB)
    const groupB = await makeGroup(tenantB, typeB, [admin])
    const groupA = await makeGroup(tenantA, undefined, [admin])
    const types = await listGroupTypesAs({ db, tenantId: tenantA, auth: adminA })
    expect(types.items.map(t => t.id)).not.toContain(typeB)
    expect(types.items.every(t => t.tenantId === tenantA)).toBe(true)
    expect(types.total).toBe(types.items.length)
    const list = await listGroupsAs({ db, tenantId: tenantA, auth: adminA })
    expect(list.items.map(g => g.id)).toContain(groupA.id)
    expect(list.items.map(g => g.id)).not.toContain(groupB.id)
    // A type id of the OTHER tenant filters to nothing rather than leaking its groups.
    expect(
      (await listGroupsAs({ db, tenantId: tenantA, auth: adminA }, { typeId: typeB })).items
    ).toEqual([])
    const mine = await listMyGroups({ db, tenantId: tenantA, auth: adminA })
    expect(mine.items.map(g => g.id)).toContain(groupA.id)
    expect(mine.items.map(g => g.id)).not.toContain(groupB.id)
  })

  it('answers the absent 404 for every by-id read and write on the other tenant’s rows', async () => {
    const typeB = await makeType(tenantB)
    const groupB = await makeGroup(tenantB, typeB, [outsiderId])
    const deps = quiet(tenantA, adminA)
    const notFound = { statusCode: 404 }
    await expect(
      getGroupAs({ db, tenantId: tenantA, auth: adminA }, groupB.id)
    ).rejects.toMatchObject(notFound)
    await expect(updateGroupAs(deps, groupB.id, { name: 'Taken' })).rejects.toMatchObject(notFound)
    await expect(deleteGroupAs(deps, groupB.id, { force: true })).rejects.toMatchObject(notFound)
    await expect(addGroupMembersAs(deps, groupB.id, [admin])).rejects.toMatchObject(notFound)
    await expect(removeGroupMemberAs(deps, groupB.id, outsiderId)).rejects.toMatchObject(notFound)
    await expect(updateGroupTypeAs(deps, typeB, { name: 'Taken' })).rejects.toMatchObject(notFound)
    await expect(deleteGroupTypeAs(deps, typeB, { force: true })).rejects.toMatchObject(notFound)
    await expect(
      createGroupAs(deps, { groupTypeId: typeB, name: 'Smuggled' })
    ).rejects.toMatchObject({ statusCode: 404, message: 'Group type not found' })

    // Nothing in B moved.
    expect(await groupExists(groupB.id)).toBe(true)
    const detail = await getGroupAs({ db, tenantId: tenantB, auth: adminB }, groupB.id)
    expect(detail.name).not.toBe('Taken')
    expect(detail.members.map(m => m.userId)).toEqual([outsiderId])
    const [type] = await db.select().from(groupTypes).where(eq(groupTypes.id, typeB))
    expect(type?.name).not.toBe('Taken')
  })

  it('refuses to add a person who belongs only to the other tenant (400 not_a_member)', async () => {
    const groupA = await makeGroup(tenantA)
    await expect(
      addGroupMembersAs(quiet(tenantA, adminA), groupA.id, [outsiderId])
    ).rejects.toMatchObject({
      statusCode: 400,
      code: 'not_a_member',
      details: { userIds: [outsiderId] },
    })
  })

  it('counts only the acting tenant’s grants in the in-use refusal', async () => {
    // A document of B restricted to B's group says nothing about deleting A's group.
    const groupA = await makeGroup(tenantA)
    const groupB = await makeGroup(tenantB)
    await restrictDocumentTo(tenantB, groupB.id)
    await expect(deleteGroupAs(quiet(tenantA, adminA), groupA.id)).resolves.toBeUndefined()
  })
})

describe('deleting something that still grants access', () => {
  it('a group: 409 group_in_use with the counts; forcing deletes it and the document stays narrowed', async () => {
    const group = await makeGroup(tenantA, undefined, [memberAId])
    const docId = await restrictDocumentTo(tenantA, group.id)
    const refused = deleteGroupAs(quiet(tenantA, adminA), group.id)
    await expect(refused).rejects.toMatchObject({
      statusCode: 409,
      code: 'group_in_use',
      details: { documents: 1 },
    })
    await expect(refused).rejects.toThrow(/still controls access to 1 document\(s\)/)
    expect(await groupExists(group.id)).toBe(true)

    await deleteGroupAs(quiet(tenantA, adminA), group.id, { force: true })
    expect(await groupExists(group.id)).toBe(false)
    const [doc] = await db.select().from(documents).where(eq(documents.id, docId))
    expect(doc?.visibility).toBe('groups')
  })

  it('a type: 409 with the counts summed over its groups; forcing removes the type and its groups', async () => {
    const typeId = await makeType(tenantA)
    const one = await makeGroup(tenantA, typeId)
    const two = await makeGroup(tenantA, typeId)
    await restrictDocumentTo(tenantA, one.id)
    await restrictDocumentTo(tenantA, two.id)
    await expect(deleteGroupTypeAs(quiet(tenantA, adminA), typeId)).rejects.toMatchObject({
      statusCode: 409,
      code: 'group_in_use',
      details: { documents: 2 },
    })
    await deleteGroupTypeAs(quiet(tenantA, adminA), typeId, { force: true })
    expect(await groupExists(one.id)).toBe(false)
    expect(await groupExists(two.id)).toBe(false)
  })

  it('an unused group is deleted without forcing', async () => {
    const group = await makeGroup(tenantA)
    await deleteGroupAs(quiet(tenantA, adminA), group.id)
    expect(await groupExists(group.id)).toBe(false)
  })
})

describe('activity rows and nudges', () => {
  async function activityOf(subjectId: string) {
    return db
      .select()
      .from(activityEvents)
      .where(and(eq(activityEvents.tenantId, tenantA), eq(activityEvents.subjectId, subjectId)))
  }

  const groupsChanged = (id?: string) => ({
    method: 'broadcast',
    event: expect.objectContaining({
      type: 'entity.changed',
      tenantId: tenantA,
      payload: id ? { entity: 'groups', id } : { entity: 'groups' },
    }),
  })
  const accessChanged = (userIds: string[]) => ({
    method: 'broadcastToUsers',
    target: userIds,
    event: expect.objectContaining({ type: 'access.changed', tenantId: tenantA }),
  })

  it('createGroupTypeAs / updateGroupTypeAs: one deferred row each, groups nudged', async () => {
    const created = writeDeps(tenantA, adminA)
    const type = await createGroupTypeAs(created.deps, {
      name: `Region ${crypto.randomUUID().slice(0, 6)}`,
    })
    expect(created.activity.pending()).toBe(1)
    expect(await activityOf(type.id)).toEqual([])
    await created.activity.flush()
    expect(await activityOf(type.id)).toMatchObject([
      {
        type: 'group_type.created',
        userId: admin,
        subjectType: 'Group',
        metadata: { name: type.name },
      },
    ])
    expect(await created.broadcasts()).toEqual([expect.objectContaining(groupsChanged())])

    const updated = writeDeps(tenantA, adminA)
    await updateGroupTypeAs(updated.deps, type.id, { name: `${type.name}!` })
    await updated.activity.flush()
    expect((await activityOf(type.id)).map(r => r.type).sort()).toEqual([
      'group_type.created',
      'group_type.updated',
    ])
    expect(await updated.broadcasts()).toEqual([expect.objectContaining(groupsChanged(type.id))])
  })

  it('createGroupAs / updateGroupAs: one deferred row each, groups nudged', async () => {
    const typeId = await makeType(tenantA)
    const created = writeDeps(tenantA, adminA)
    const group = await createGroupAs(created.deps, { groupTypeId: typeId, name: 'Ops' })
    expect(await activityOf(group.id)).toEqual([])
    await created.activity.flush()
    expect(await activityOf(group.id)).toMatchObject([
      { type: 'group.created', metadata: { name: 'Ops', typeName: group.typeName } },
    ])
    expect(await created.broadcasts()).toEqual([expect.objectContaining(groupsChanged())])

    const updated = writeDeps(tenantA, adminA)
    await updateGroupAs(updated.deps, group.id, { name: 'Operations' })
    await updated.activity.flush()
    expect((await activityOf(group.id)).map(r => r.type).sort()).toEqual([
      'group.created',
      'group.updated',
    ])
    expect(await updated.broadcasts()).toEqual([expect.objectContaining(groupsChanged(group.id))])
  })

  it('addGroupMembersAs / removeGroupMemberAs: the row, then access.changed to exactly those people', async () => {
    const group = await makeGroup(tenantA)
    const added = writeDeps(tenantA, adminA)
    const detail = await addGroupMembersAs(added.deps, group.id, [memberAId])
    expect(detail.members.map(m => m.userId)).toEqual([memberAId])
    expect(await activityOf(group.id)).toEqual([])
    await added.activity.flush()
    expect(await activityOf(group.id)).toMatchObject([
      { type: 'group.member_added', metadata: { userIds: [memberAId] } },
    ])
    expect(await added.broadcasts()).toEqual([
      expect.objectContaining(groupsChanged(group.id)),
      expect.objectContaining(accessChanged([memberAId])),
    ])

    const removed = writeDeps(tenantA, adminA)
    await removeGroupMemberAs(removed.deps, group.id, memberAId)
    await removed.activity.flush()
    expect((await activityOf(group.id)).map(r => r.type).sort()).toEqual([
      'group.member_added',
      'group.member_removed',
    ])
    expect(await removed.broadcasts()).toEqual([
      expect.objectContaining(groupsChanged(group.id)),
      expect.objectContaining(accessChanged([memberAId])),
    ])
  })

  it('deleteGroupAs / deleteGroupTypeAs: the row, then access.changed to the former members', async () => {
    const group = await makeGroup(tenantA, undefined, [memberAId])
    const deleted = writeDeps(tenantA, adminA)
    await deleteGroupAs(deleted.deps, group.id)
    expect(await activityOf(group.id)).toEqual([])
    await deleted.activity.flush()
    expect(await activityOf(group.id)).toMatchObject([{ type: 'group.deleted' }])
    expect(await deleted.broadcasts()).toEqual([
      expect.objectContaining(groupsChanged()),
      expect.objectContaining(accessChanged([memberAId])),
    ])

    const typeId = await makeType(tenantA)
    await makeGroup(tenantA, typeId, [admin])
    const typeGone = writeDeps(tenantA, adminA)
    await deleteGroupTypeAs(typeGone.deps, typeId)
    await typeGone.activity.flush()
    expect(await activityOf(typeId)).toMatchObject([
      { type: 'group_type.deleted', metadata: { groups: 1 } },
    ])
    expect(await typeGone.broadcasts()).toEqual([
      expect.objectContaining(groupsChanged()),
      expect.objectContaining(accessChanged([admin])),
    ])
  })

  it('a refused delete records nothing and nudges no one', async () => {
    const group = await makeGroup(tenantA, undefined, [memberAId])
    await restrictDocumentTo(tenantA, group.id)
    const refused = writeDeps(tenantA, adminA)
    await expect(deleteGroupAs(refused.deps, group.id)).rejects.toMatchObject({ statusCode: 409 })
    expect(refused.activity.pending()).toBe(0)
    expect(await refused.broadcasts()).toEqual([])
  })
})

describe("a member's groups, from the person's side", () => {
  it('replaces them, then records group.member_changed and nudges groups, the member and their tabs', async () => {
    const one = await makeGroup(tenantA)
    const two = await makeGroup(tenantA, undefined, [memberAId])
    const run = writeDeps(tenantA, adminA)
    const result = await setMemberGroupsAs(run.deps, memberAId, [one.id])
    expect(result.items.map(g => g.id)).toEqual([one.id])
    expect(result.total).toBe(1)
    const mine = await listMyGroups({ db, tenantId: tenantA, auth: memberA })
    expect(mine.items.map(g => g.id)).toContain(one.id)
    expect(mine.items.map(g => g.id)).not.toContain(two.id)
    const rows = () =>
      db
        .select()
        .from(activityEvents)
        .where(and(eq(activityEvents.tenantId, tenantA), eq(activityEvents.subjectId, memberAId)))
    expect((await rows()).filter(r => r.type === 'group.member_changed')).toEqual([])
    await run.activity.flush()
    expect((await rows()).filter(r => r.type === 'group.member_changed').at(-1)).toMatchObject({
      userId: admin,
      subjectType: 'TenantMember',
      metadata: { groupIds: [one.id] },
    })
    expect(await run.broadcasts()).toEqual([
      expect.objectContaining({
        method: 'broadcast',
        event: expect.objectContaining({ type: 'entity.changed', payload: { entity: 'groups' } }),
      }),
      expect.objectContaining({
        method: 'broadcast',
        event: expect.objectContaining({ type: 'member.changed', payload: { id: memberAId } }),
      }),
      expect.objectContaining({
        method: 'broadcastToUsers',
        target: [memberAId],
        event: expect.objectContaining({ type: 'access.changed' }),
      }),
    ])
  })

  it('refuses a person or a group of the other organisation', async () => {
    const groupB = await makeGroup(tenantB)
    await expect(setMemberGroupsAs(quiet(tenantA, adminA), outsiderId, [])).rejects.toMatchObject({
      statusCode: 400,
      code: 'not_a_member',
    })
    await expect(
      setMemberGroupsAs(quiet(tenantA, adminA), memberAId, [groupB.id])
    ).rejects.toMatchObject({ statusCode: 400, code: 'unknown_group' })
  })
})

describe('the helpers the entry points lean on keep their own tenant predicate', () => {
  // Each sits behind an earlier tenant-filtered read on the service path, so only a direct call
  // shows the predicate is there.
  it('deleteGroup, groupIdsOfType and countGroupGrants ignore the other tenant’s rows', async () => {
    const typeB = await makeType(tenantB)
    const groupB = await makeGroup(tenantB, typeB)
    await restrictDocumentTo(tenantB, groupB.id)
    await expect(deleteGroup(db, tenantA, groupB.id)).rejects.toMatchObject({ statusCode: 404 })
    expect(await groupExists(groupB.id)).toBe(true)
    expect(await groupIdsOfType(db, tenantA, typeB)).toEqual([])
    expect(await countGroupGrants(db, testHost.units, tenantA, [groupB.id])).toMatchObject({
      documents: 0,
    })
    expect(await countGroupGrants(db, testHost.units, tenantB, [groupB.id])).toMatchObject({
      documents: 1,
    })
  })
})
