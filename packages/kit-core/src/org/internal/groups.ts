/**
 * Groups — group types, groups and membership, plus the two queries the rest of the app
 * needs from them: `listUserGroups` (what the auth context carries) and `groupsForMembers` (the
 * People list's badges, in ONE query rather than one per group).
 *
 * Every function takes a `tenantId` and every query names it. Group ids that arrive from a client
 * are validated against the tenant before they are stored anywhere — `assertGroupsInTenant` is the
 * one place that happens, so a grant can never point at another organisation's group.
 */
import type {
  Group,
  GroupDetail,
  GroupMember,
  GroupRef,
  GroupType,
} from '@rocketflare/kit-contracts/org/groups'
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm'
import type { KitDatabase } from '../../db/client'
import { BadRequestError, ConflictError, isUniqueViolation, NotFoundError } from '../../http/errors'
import type { AuthContext } from '../../http/types'
import type { RoleMatrix } from '../../permissions/roles'
import { groupMembers, groups, groupTypes, tenantUsers, users } from '../../schema'
import { staffMembers, visibleGroupMembers } from '../external-members'

// ---- Group types -----------------------------------------------------------------------------

export async function listGroupTypes(db: KitDatabase, tenantId: string): Promise<GroupType[]> {
  const rows = await db
    .select({
      id: groupTypes.id,
      tenantId: groupTypes.tenantId,
      name: groupTypes.name,
      description: groupTypes.description,
      createdAt: groupTypes.createdAt,
      updatedAt: groupTypes.updatedAt,
      groupCount: sql<number>`count(${groups.id})`,
    })
    .from(groupTypes)
    .leftJoin(groups, eq(groups.groupTypeId, groupTypes.id))
    .where(eq(groupTypes.tenantId, tenantId))
    .groupBy(groupTypes.id)
    .orderBy(asc(groupTypes.name))
  return rows.map(row => ({ ...row, groupCount: Number(row.groupCount) }))
}

export async function createGroupType(
  db: KitDatabase,
  tenantId: string,
  input: { name: string; description?: string | null }
): Promise<GroupType> {
  const [row] = await db
    .insert(groupTypes)
    .values({ tenantId, name: input.name, description: input.description ?? null })
    .returning()
    .catch(err => {
      if (isUniqueViolation(err)) {
        throw new ConflictError(
          `A group type called "${input.name}" already exists`,
          'group_type_exists'
        )
      }
      throw err
    })
  if (!row) throw new Error('group_types: insert returned no row')
  return { ...row, groupCount: 0 }
}

export async function updateGroupType(
  db: KitDatabase,
  tenantId: string,
  id: string,
  patch: { name?: string; description?: string | null }
): Promise<GroupType> {
  const [row] = await db
    .update(groupTypes)
    .set({
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.description !== undefined && { description: patch.description }),
    })
    .where(and(eq(groupTypes.id, id), eq(groupTypes.tenantId, tenantId)))
    .returning()
    .catch(err => {
      if (isUniqueViolation(err)) {
        throw new ConflictError(
          `A group type called "${patch.name}" already exists`,
          'group_type_exists'
        )
      }
      throw err
    })
  if (!row) throw new NotFoundError('Group type not found')
  const [n] = await db
    .select({ n: count() })
    .from(groups)
    .where(and(eq(groups.tenantId, tenantId), eq(groups.groupTypeId, id)))
  return { ...row, groupCount: n?.n ?? 0 }
}

/**
 * Whom a group's members and count are read for: a reader without `read ExternalMember` is told of
 * no external user left in it. Absent, everybody in it (who to nudge, what a delete affects).
 */
type GroupReader = Pick<AuthContext, 'ability'> | undefined

// ---- Groups ----------------------------------------------------------------------------------

/** The columns of a {@link Group}, its count over the members `reader` may know of. */
const groupSelect = (tenantId: string, reader: GroupReader) => ({
  id: groups.id,
  tenantId: groups.tenantId,
  groupTypeId: groups.groupTypeId,
  typeName: groupTypes.name,
  name: groups.name,
  description: groups.description,
  createdAt: groups.createdAt,
  updatedAt: groups.updatedAt,
  memberCount: sql<number>`(select count(*) from "group_members" gm where gm.group_id = ${groups.id} and ${visibleGroupMembers(reader, sql`gm`, tenantId)})`,
})

const toGroup = (row: Record<string, unknown>): Group =>
  ({ ...row, memberCount: Number(row.memberCount) }) as Group

export async function listGroups(
  db: KitDatabase,
  tenantId: string,
  filter: { typeId?: string } = {},
  reader?: GroupReader
): Promise<Group[]> {
  const rows = await db
    .select(groupSelect(tenantId, reader))
    .from(groups)
    .innerJoin(groupTypes, eq(groupTypes.id, groups.groupTypeId))
    .where(
      and(
        eq(groups.tenantId, tenantId),
        filter.typeId ? eq(groups.groupTypeId, filter.typeId) : undefined
      )
    )
    .orderBy(asc(groupTypes.name), asc(groups.name))
  return rows.map(toGroup)
}

export async function getGroup(
  db: KitDatabase,
  tenantId: string,
  id: string,
  reader?: GroupReader
): Promise<GroupDetail> {
  const [row] = await db
    .select(groupSelect(tenantId, reader))
    .from(groups)
    .innerJoin(groupTypes, eq(groupTypes.id, groups.groupTypeId))
    .where(and(eq(groups.id, id), eq(groups.tenantId, tenantId)))
    .limit(1)
  if (!row) throw new NotFoundError('Group not found')
  return { ...toGroup(row), members: await listGroupMembers(db, tenantId, id, reader) }
}

export async function listGroupMembers(
  db: KitDatabase,
  tenantId: string,
  groupId: string,
  reader?: GroupReader
): Promise<GroupMember[]> {
  return db
    .select({
      userId: groupMembers.userId,
      email: users.email,
      name: users.name,
      avatarUrl: users.avatarUrl,
      addedAt: groupMembers.createdAt,
    })
    .from(groupMembers)
    .innerJoin(users, eq(users.id, groupMembers.userId))
    .where(
      and(
        eq(groupMembers.tenantId, tenantId),
        eq(groupMembers.groupId, groupId),
        visibleGroupMembers(reader, sql`${groupMembers}`, tenantId)
      )
    )
    .orderBy(asc(users.name))
}

export async function createGroup(
  db: KitDatabase,
  tenantId: string,
  input: { groupTypeId: string; name: string; description?: string | null }
): Promise<Group> {
  const type = await db.query.groupTypes.findFirst({
    where: and(eq(groupTypes.id, input.groupTypeId), eq(groupTypes.tenantId, tenantId)),
  })
  if (!type) throw new NotFoundError('Group type not found')
  const [row] = await db
    .insert(groups)
    .values({
      tenantId,
      groupTypeId: input.groupTypeId,
      name: input.name,
      description: input.description ?? null,
    })
    .returning()
    .catch(err => {
      if (isUniqueViolation(err)) {
        throw new ConflictError(
          `A group called "${input.name}" already exists in ${type.name}`,
          'group_exists'
        )
      }
      throw err
    })
  if (!row) throw new Error('groups: insert returned no row')
  return { ...row, typeName: type.name, memberCount: 0 }
}

export async function updateGroup(
  db: KitDatabase,
  tenantId: string,
  id: string,
  patch: { name?: string; description?: string | null },
  reader?: GroupReader
): Promise<Group> {
  const [row] = await db
    .update(groups)
    .set({
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.description !== undefined && { description: patch.description }),
    })
    .where(and(eq(groups.id, id), eq(groups.tenantId, tenantId)))
    .returning({ id: groups.id })
    .catch(err => {
      if (isUniqueViolation(err)) {
        throw new ConflictError(
          `A group called "${patch.name}" already exists in that type`,
          'group_exists'
        )
      }
      throw err
    })
  if (!row) throw new NotFoundError('Group not found')
  return getGroup(db, tenantId, id, reader)
}

// ---- Deleting, and what it costs --------------------------------------------------------------

// `countGroupGrants` — what a group still grants, and the 409 the delete route quotes — lives in
// `permissions/internal/access.ts`, beside the visibility registry that answers it. Importing it
// here instead would close a module cycle: access.ts already imports this file.

export async function groupIdsOfType(
  db: KitDatabase,
  tenantId: string,
  groupTypeId: string
): Promise<string[]> {
  const rows = await db
    .select({ id: groups.id })
    .from(groups)
    .where(and(eq(groups.tenantId, tenantId), eq(groups.groupTypeId, groupTypeId)))
  return rows.map(r => r.id)
}

/**
 * Deleting a group deletes its grants by cascade, and the resources that were restricted to it
 * KEEP `visibility: 'groups'` — so they become owner-and-admins-only rather than tenant-wide.
 * That fail-closed direction is the whole reason `visibility` is a column.
 */
export async function deleteGroup(db: KitDatabase, tenantId: string, id: string): Promise<void> {
  const rows = await db
    .delete(groups)
    .where(and(eq(groups.id, id), eq(groups.tenantId, tenantId)))
    .returning({ id: groups.id })
  if (rows.length === 0) throw new NotFoundError('Group not found')
}

export async function deleteGroupType(
  db: KitDatabase,
  tenantId: string,
  id: string
): Promise<void> {
  const rows = await db
    .delete(groupTypes)
    .where(and(eq(groupTypes.id, id), eq(groupTypes.tenantId, tenantId)))
    .returning({ id: groupTypes.id })
  if (rows.length === 0) throw new NotFoundError('Group type not found')
}

// ---- Membership -------------------------------------------------------------------------------

/** Every id must name a group of THIS tenant; otherwise 400. Returns them in a stable order. */
export async function assertGroupsInTenant(
  db: KitDatabase,
  tenantId: string,
  groupIds: readonly string[]
): Promise<string[]> {
  const unique = [...new Set(groupIds)]
  if (unique.length === 0) return []
  const rows = await db
    .select({ id: groups.id })
    .from(groups)
    .where(and(eq(groups.tenantId, tenantId), inArray(groups.id, unique)))
  if (rows.length !== unique.length) {
    const found = new Set(rows.map(r => r.id))
    throw new BadRequestError('Every group must belong to this organisation', 'unknown_group', {
      groupIds: unique.filter(id => !found.has(id)),
    })
  }
  return rows.map(r => r.id)
}

/**
 * Every user id must be one of THIS tenant's own people; otherwise 400. An external user (`matrix`'s
 * external roles) is not: a group shares the organisation's rows and units with its members.
 */
export async function assertTenantMembers(
  db: KitDatabase,
  tenantId: string,
  userIds: readonly string[],
  matrix: RoleMatrix<string>
): Promise<string[]> {
  const unique = [...new Set(userIds)]
  if (unique.length === 0) return []
  const rows = await db
    .select({ userId: tenantUsers.userId })
    .from(tenantUsers)
    .where(
      and(
        eq(tenantUsers.tenantId, tenantId),
        inArray(tenantUsers.userId, unique),
        staffMembers(matrix)
      )
    )
  if (rows.length !== unique.length) {
    const found = new Set(rows.map(r => r.userId))
    throw new BadRequestError(
      'Every person must already be a member of this organisation',
      'not_a_member',
      { userIds: unique.filter(id => !found.has(id)) }
    )
  }
  return rows.map(r => r.userId)
}

export async function addGroupMembers(
  db: KitDatabase,
  tenantId: string,
  groupId: string,
  userIds: string[]
): Promise<void> {
  if (userIds.length === 0) return
  await db
    .insert(groupMembers)
    .values(userIds.map(userId => ({ tenantId, groupId, userId })))
    .onConflictDoNothing()
}

export async function removeGroupMember(
  db: KitDatabase,
  tenantId: string,
  groupId: string,
  userId: string
): Promise<void> {
  await db
    .delete(groupMembers)
    .where(
      and(
        eq(groupMembers.tenantId, tenantId),
        eq(groupMembers.groupId, groupId),
        eq(groupMembers.userId, userId)
      )
    )
}

/** Everyone in any of these groups — who to nudge when the groups are about to vanish. */
export async function membersOfGroups(
  db: KitDatabase,
  tenantId: string,
  groupIds: string[]
): Promise<string[]> {
  if (groupIds.length === 0) return []
  const rows = await db
    .selectDistinct({ userId: groupMembers.userId })
    .from(groupMembers)
    .where(and(eq(groupMembers.tenantId, tenantId), inArray(groupMembers.groupId, groupIds)))
  return rows.map(r => r.userId)
}

/** Replace ONE member's groups wholesale (the People page's "Edit groups"). */
export async function setMemberGroups(
  db: KitDatabase,
  tenantId: string,
  userId: string,
  groupIds: string[]
): Promise<void> {
  await db.transaction(async tx => {
    await tx
      .delete(groupMembers)
      .where(and(eq(groupMembers.tenantId, tenantId), eq(groupMembers.userId, userId)))
    if (groupIds.length > 0) {
      await tx
        .insert(groupMembers)
        .values(groupIds.map(groupId => ({ tenantId, groupId, userId })))
        .onConflictDoNothing()
    }
  })
}

// ---- Reads the rest of the app needs -----------------------------------------------------------

/**
 * One person's groups in one tenant. The cookie path gets this from `resolveSession`'s LATERAL
 * join; the Bearer path calls it, so a tenant API key carries its CREATOR's groups, re-read on
 * every request — removing someone from a group narrows their keys on the next call, with nothing
 * to revoke.
 */
export async function listUserGroups(
  db: KitDatabase,
  tenantId: string,
  userId: string
): Promise<GroupRef[]> {
  return db
    .select({ id: groups.id, name: groups.name, typeName: groupTypes.name })
    .from(groupMembers)
    .innerJoin(groups, eq(groups.id, groupMembers.groupId))
    .innerJoin(groupTypes, eq(groupTypes.id, groups.groupTypeId))
    .where(and(eq(groupMembers.tenantId, tenantId), eq(groupMembers.userId, userId)))
    .orderBy(asc(groupTypes.name), asc(groups.name))
}

/**
 * Groups for MANY members in one query — what the People list renders. Never the member list
 * once per group, which is N+1 in the number of groups.
 */
export async function groupsForMembers(
  db: KitDatabase,
  tenantId: string,
  userIds: string[]
): Promise<Map<string, GroupRef[]>> {
  const out = new Map<string, GroupRef[]>()
  if (userIds.length === 0) return out
  const rows = await db
    .select({
      userId: groupMembers.userId,
      id: groups.id,
      name: groups.name,
      typeName: groupTypes.name,
    })
    .from(groupMembers)
    .innerJoin(groups, eq(groups.id, groupMembers.groupId))
    .innerJoin(groupTypes, eq(groupTypes.id, groups.groupTypeId))
    .where(and(eq(groupMembers.tenantId, tenantId), inArray(groupMembers.userId, userIds)))
    .orderBy(asc(groupTypes.name), asc(groups.name))
  for (const row of rows) {
    const list = out.get(row.userId) ?? []
    list.push({ id: row.id, name: row.name, typeName: row.typeName })
    out.set(row.userId, list)
  }
  return out
}
