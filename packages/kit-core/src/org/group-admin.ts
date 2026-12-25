/**
 * Groups as a person administers them — everything `routes/groups.ts` answers. Each entry point
 * asserts its own CASL action from the `auth.ability` it is handed, before any query: `manage
 * Group` (admin+, on the TENANT role — a domain grant never raises it, CONCEPTS §1 "Domain
 * grants") for every type and group read and write, `read Group` (every member) for the caller's
 * own groups. A raw path id is checked with `requireUuid` AFTER the ability, so the 403 comes
 * before the 404, and every query names the auth context's tenant.
 *
 * **Deleting something that still grants access is refused**, 409 `group_in_use` with the counts
 * per visibility resource, unless the caller forces it — and forcing is fail-CLOSED: the affected
 * resources keep `visibility: 'groups'` with fewer grants, so they narrow to their owner and to
 * admins. They never become tenant-wide.
 *
 * Effects arrive as arguments: `defer` for the activity row, `realtime` for the nudges —
 * `entity.changed { entity: 'groups' }` tenant-wide on every write, and `access.changed` to the
 * people whose visible content just moved (members added or removed, every member of a deleted
 * group or of a deleted type's groups), all after the write.
 */
import type {
  CreateGroupRequest,
  CreateGroupTypeRequest,
  Group,
  GroupDetail,
  GroupListQuery,
  GroupRef,
  GroupType,
  UpdateGroupRequest,
  UpdateGroupTypeRequest,
} from '@rocketflare/kit-contracts/org/groups'
import { recordActivityAs } from '../activity/activity'
import type { KitDatabase } from '../db/client'
import { ConflictError } from '../http/errors'
import { rolesOf } from '../http/middleware/internal/permissions'
import type { Defer } from '../http/route-helpers'
import type { AuthContext } from '../http/types'
import {
  countGroupGrants,
  type VisibilityUnit,
  visibilityResources,
} from '../permissions/internal/access'
import { assertCan, requireUuid } from '../permissions/internal/assert-can'
import { nudge, nudgeUsers, type Realtime, realtimeEvent } from '../realtime/internal/realtime'
import {
  addGroupMembers,
  assertGroupsInTenant,
  assertTenantMembers,
  createGroup,
  createGroupType,
  deleteGroup,
  deleteGroupType,
  getGroup,
  groupIdsOfType,
  listGroups,
  listGroupTypes,
  listUserGroups,
  membersOfGroups,
  removeGroupMember,
  setMemberGroups,
  updateGroup,
  updateGroupType,
} from './internal/groups'

/** Who acts, in which tenant. `tenantId` is the auth context's, never the request's. */
export interface GroupAdminScope {
  db: KitDatabase
  tenantId: string
  /** Only its `ability` (asserted) and, for the caller's groups and activity rows, `user.id`. */
  auth: Pick<AuthContext, 'ability' | 'actor'> & { user: { id: string } }
}

/** A write: the activity row's `defer` and the nudges' `realtime`. */
export interface GroupAdminDeps extends GroupAdminScope {
  defer: Defer
  realtime: Realtime
}

/** A delete: the app's units, whose restrictable resources a group may still grant access to. */
export interface GroupDeleteDeps extends GroupAdminDeps {
  units: readonly VisibilityUnit[]
}

/** `?force=1`: delete even though the group still grants access — narrowing, never opening. */
export interface GroupDeleteOptions {
  force?: boolean
}

/** The admin UI's query-key root; `access.changed` is what a person whose access moved gets. */
const GROUPS_ENTITY = 'groups'

function nudgeGroups(realtime: Realtime, tenantId: string, id?: string): void {
  nudge(
    realtime,
    realtimeEvent('entity.changed', tenantId, { entity: GROUPS_ENTITY, ...(id && { id }) })
  )
}

/**
 * People whose visible content just changed. `access.changed` invalidates auth, documents,
 * dashboards and groups on their tabs, so a person who loses a group watches the content go rather
 * than clicking into a 404.
 */
function nudgeAccessChanged(realtime: Realtime, tenantId: string, userIds: string[]): void {
  nudgeUsers(realtime, userIds, realtimeEvent('access.changed', tenantId))
}

/**
 * 409 `group_in_use` with the counts (one key per visibility resource, zeroes included) while any
 * of `groupIds` still grants access, unless `force`. Forcing narrows content; it never opens it.
 */
async function refuseWhileInUse(
  db: KitDatabase,
  units: readonly VisibilityUnit[],
  tenantId: string,
  groupIds: string[],
  what: string,
  force: boolean
): Promise<void> {
  if (force) return
  const usage = await countGroupGrants(db, units, tenantId, groupIds)
  const total = Object.values(usage).reduce((sum, n) => sum + n, 0)
  if (total === 0) return
  // One clause per registered visibility resource, zeroes included — the sentence says what the
  // whole organisation would lose, not only the parts that happen to be non-empty.
  const held = visibilityResources(units)
    .map(r => `${usage[r.usageKey] ?? 0} ${r.noun}(s)`)
    .join(' and ')
  throw new ConflictError(
    `This ${what} still controls access to ${held}. Deleting it leaves them visible to their owner and to admins only — re-send with ?force=1 to go ahead.`,
    'group_in_use',
    usage
  )
}

// ---- The caller's own groups (read Group — every member) ------------------------------------

/** The groups the caller belongs to (`GET /mine`). Never anyone else's. */
export async function listMyGroups(
  scope: GroupAdminScope
): Promise<{ items: GroupRef[]; total: number }> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'read', 'Group')
  const items = await listUserGroups(db, tenantId, auth.user.id)
  return { items, total: items.length }
}

// ---- Group types (manage Group) --------------------------------------------------------------

/** Every group type with its group count, by name (`GET /types`). */
export async function listGroupTypesAs(
  scope: GroupAdminScope
): Promise<{ items: GroupType[]; total: number }> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'manage', 'Group')
  const items = await listGroupTypes(db, tenantId)
  return { items, total: items.length }
}

/** `POST /types`: 409 `group_type_exists` on a duplicate name; `group_type.created`. */
export async function createGroupTypeAs(
  deps: GroupAdminDeps,
  input: CreateGroupTypeRequest
): Promise<GroupType> {
  const { db, tenantId, auth, defer, realtime } = deps
  assertCan(auth.ability, 'manage', 'Group')
  const row = await createGroupType(db, tenantId, input)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'group_type.created',
        subjectType: 'Group',
        subjectId: row.id,
        metadata: { name: row.name },
      },
      auth.actor
    )
  )
  nudgeGroups(realtime, tenantId)
  return row
}

/** `PATCH /types/:id`: 404 for an absent or foreign type; `group_type.updated`. */
export async function updateGroupTypeAs(
  deps: GroupAdminDeps,
  typeId: string | undefined,
  patch: UpdateGroupTypeRequest
): Promise<GroupType> {
  const { db, tenantId, auth, defer, realtime } = deps
  assertCan(auth.ability, 'manage', 'Group')
  const id = requireUuid(typeId, 'id')
  const row = await updateGroupType(db, tenantId, id, patch)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'group_type.updated',
        subjectType: 'Group',
        subjectId: id,
        metadata: { name: row.name },
      },
      auth.actor
    )
  )
  nudgeGroups(realtime, tenantId, id)
  return row
}

/**
 * `DELETE /types/:id[?force=1]`: refused (409) while any of the type's groups still grants access;
 * the type's groups go with it, and every member of them gets `access.changed`.
 */
export async function deleteGroupTypeAs(
  deps: GroupDeleteDeps,
  typeId: string | undefined,
  options: GroupDeleteOptions = {}
): Promise<void> {
  const { db, units, tenantId, auth, defer, realtime } = deps
  assertCan(auth.ability, 'manage', 'Group')
  const id = requireUuid(typeId, 'id')
  const groupIds = await groupIdsOfType(db, tenantId, id)
  await refuseWhileInUse(db, units, tenantId, groupIds, 'group type', options.force === true)
  const affected = await membersOfGroups(db, tenantId, groupIds)
  await deleteGroupType(db, tenantId, id)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'group_type.deleted',
        subjectType: 'Group',
        subjectId: id,
        metadata: { groups: groupIds.length },
      },
      auth.actor
    )
  )
  nudgeGroups(realtime, tenantId)
  nudgeAccessChanged(realtime, tenantId, affected)
}

// ---- Groups (manage Group) -------------------------------------------------------------------

/** The tenant's groups by type then name, optionally of one type (`GET /`). */
export async function listGroupsAs(
  scope: GroupAdminScope,
  filter: GroupListQuery = {}
): Promise<{ items: Group[]; total: number }> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'manage', 'Group')
  const items = await listGroups(db, tenantId, filter, auth)
  return { items, total: items.length }
}

/** One group with its members (`GET /:id`); another tenant's id is the same 404. */
export async function getGroupAs(
  scope: GroupAdminScope,
  groupId: string | undefined
): Promise<GroupDetail> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'manage', 'Group')
  return getGroup(db, tenantId, requireUuid(groupId, 'id'), auth)
}

/** `POST /`: 404 for a type of another tenant, 409 `group_exists`; `group.created`. */
export async function createGroupAs(
  deps: GroupAdminDeps,
  input: CreateGroupRequest
): Promise<Group> {
  const { db, tenantId, auth, defer, realtime } = deps
  assertCan(auth.ability, 'manage', 'Group')
  const row = await createGroup(db, tenantId, input)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'group.created',
        subjectType: 'Group',
        subjectId: row.id,
        metadata: { name: row.name, typeName: row.typeName },
      },
      auth.actor
    )
  )
  nudgeGroups(realtime, tenantId)
  return row
}

/** `PATCH /:id`: 404 for an absent or foreign group; `group.updated`. */
export async function updateGroupAs(
  deps: GroupAdminDeps,
  groupId: string | undefined,
  patch: UpdateGroupRequest
): Promise<Group> {
  const { db, tenantId, auth, defer, realtime } = deps
  assertCan(auth.ability, 'manage', 'Group')
  const id = requireUuid(groupId, 'id')
  const row = await updateGroup(db, tenantId, id, patch, auth)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'group.updated',
        subjectType: 'Group',
        subjectId: id,
        metadata: { name: row.name },
      },
      auth.actor
    )
  )
  nudgeGroups(realtime, tenantId, id)
  return row
}

/**
 * `DELETE /:id[?force=1]`: 404 first for an absent or foreign group, then refused (409) while it
 * still grants access; its members get `access.changed`.
 */
export async function deleteGroupAs(
  deps: GroupDeleteDeps,
  groupId: string | undefined,
  options: GroupDeleteOptions = {}
): Promise<void> {
  const { db, units, tenantId, auth, defer, realtime } = deps
  assertCan(auth.ability, 'manage', 'Group')
  const id = requireUuid(groupId, 'id')
  const group = await getGroup(db, tenantId, id)
  await refuseWhileInUse(db, units, tenantId, [id], 'group', options.force === true)
  const affected = group.members.map(m => m.userId)
  await deleteGroup(db, tenantId, id)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'group.deleted',
        subjectType: 'Group',
        subjectId: id,
        metadata: { name: group.name, typeName: group.typeName },
      },
      auth.actor
    )
  )
  nudgeGroups(realtime, tenantId)
  nudgeAccessChanged(realtime, tenantId, affected)
}

// ---- Membership (manage Group) ---------------------------------------------------------------

/**
 * `POST /:id/members`: 404 for an absent or foreign group, 400 `not_a_member` unless every id is
 * already a member of THIS tenant (an external user is not one); answers the group with its members. The added people get
 * `access.changed`.
 */
export async function addGroupMembersAs(
  deps: GroupAdminDeps,
  groupId: string | undefined,
  requested: readonly string[]
): Promise<GroupDetail> {
  const { db, tenantId, auth, defer, realtime } = deps
  assertCan(auth.ability, 'manage', 'Group')
  const id = requireUuid(groupId, 'id')
  await getGroup(db, tenantId, id)
  const userIds = await assertTenantMembers(db, tenantId, requested, rolesOf(auth))
  await addGroupMembers(db, tenantId, id, userIds)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'group.member_added',
        subjectType: 'Group',
        subjectId: id,
        metadata: { userIds },
      },
      auth.actor
    )
  )
  nudgeGroups(realtime, tenantId, id)
  nudgeAccessChanged(realtime, tenantId, userIds)
  return getGroup(db, tenantId, id, auth)
}

/** `DELETE /:id/members/:userId`: 404 for an absent or foreign group; idempotent for the person. */
export async function removeGroupMemberAs(
  deps: GroupAdminDeps,
  groupId: string | undefined,
  memberUserId: string | undefined
): Promise<void> {
  const { db, tenantId, auth, defer, realtime } = deps
  assertCan(auth.ability, 'manage', 'Group')
  const id = requireUuid(groupId, 'id')
  const targetUserId = requireUuid(memberUserId, 'userId')
  await getGroup(db, tenantId, id)
  await removeGroupMember(db, tenantId, id, targetUserId)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'group.member_removed',
        subjectType: 'Group',
        subjectId: id,
        metadata: { userId: targetUserId },
      },
      auth.actor
    )
  )
  nudgeGroups(realtime, tenantId, id)
  nudgeAccessChanged(realtime, tenantId, [targetUserId])
}

/**
 * Replace ONE member's groups wholesale — the same decision taken from the person's side
 * (`PUT /api/members/:userId/groups`, the People page's "Edit groups"). 400 `not_a_member` for a
 * person outside this tenant, 400 `unknown_group` for a group of another; `group.member_changed`,
 * then `entity.changed` (groups), `member.changed` and `access.changed` to that person. Answers
 * their groups as they now stand.
 */
export async function setMemberGroupsAs(
  deps: GroupAdminDeps,
  memberUserId: string | undefined,
  requested: readonly string[]
): Promise<{ items: GroupRef[]; total: number }> {
  const { db, tenantId, auth, defer, realtime } = deps
  assertCan(auth.ability, 'manage', 'Group')
  const targetUserId = requireUuid(memberUserId, 'userId')
  await assertTenantMembers(db, tenantId, [targetUserId], rolesOf(auth))
  const groupIds = await assertGroupsInTenant(db, tenantId, requested)
  await setMemberGroups(db, tenantId, targetUserId, groupIds)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'group.member_changed',
        subjectType: 'TenantMember',
        subjectId: targetUserId,
        metadata: { groupIds },
      },
      auth.actor
    )
  )
  nudgeGroups(realtime, tenantId)
  nudge(realtime, realtimeEvent('member.changed', tenantId, { id: targetUserId }))
  // What this person may READ has moved under them — their own tabs need to know.
  nudgeAccessChanged(realtime, tenantId, [targetUserId])
  const items = await listUserGroups(db, tenantId, targetUserId)
  return { items, total: items.length }
}
