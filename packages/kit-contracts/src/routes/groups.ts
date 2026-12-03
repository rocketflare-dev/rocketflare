/**
 * `/api/groups` — the organisation's groups, their types and their members (`route:groups`).
 * Admin+ (`manage Group`), except a person's own groups.
 */

import { z } from 'zod'
import {
  addGroupMembersRequestSchema,
  createGroupRequestSchema,
  createGroupTypeRequestSchema,
  groupDetailSchema,
  groupListQuerySchema,
  groupListResponseSchema,
  groupSchema,
  groupTypeListResponseSchema,
  groupTypeSchema,
  myGroupsSchema,
  updateGroupRequestSchema,
  updateGroupTypeRequestSchema,
} from '../org/groups'
import { defineRoute } from './contract'

const ADMIN_ONLY = { status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' }
const NO_SUCH_GROUP = {
  status: 404,
  code: 'not_found',
  when: 'the organisation has no group with the id',
}
const NO_SUCH_TYPE = {
  status: 404,
  code: 'not_found',
  when: 'the organisation has no group type with the id',
}
/** A delete that would narrow who sees something; the caller asks, then sends `force=1`. */
const IN_USE = {
  status: 409,
  code: 'group_in_use',
  when: 'the group (or a group of the type) still controls access to something, and force is not set',
}
const FORCE = z.object({ force: z.string().optional() })

/** `GET /api/groups?typeId`: every group, with its type and member count. */
export const listGroupsRoute = defineRoute({
  id: 'groups.list',
  method: 'GET',
  path: '/api/groups',
  query: groupListQuerySchema,
  response: groupListResponseSchema,
  errors: [ADMIN_ONLY],
})

/** `GET /api/groups/:id`: one group and the people in it. */
export const getGroupRoute = defineRoute({
  id: 'groups.get',
  method: 'GET',
  path: '/api/groups/:id',
  response: groupDetailSchema,
  errors: [ADMIN_ONLY, NO_SUCH_GROUP],
})

/** `GET /api/groups/mine`: the caller's own groups. Any member. */
export const listMyGroupsRoute = defineRoute({
  id: 'groups.mine',
  method: 'GET',
  path: '/api/groups/mine',
  response: myGroupsSchema,
})

/** `GET /api/groups/types`: every group type. */
export const listGroupTypesRoute = defineRoute({
  id: 'groups.types',
  method: 'GET',
  path: '/api/groups/types',
  response: groupTypeListResponseSchema,
  errors: [ADMIN_ONLY],
})

/** `POST /api/groups/types` → 201. */
export const createGroupTypeRoute = defineRoute({
  id: 'groups.create-type',
  method: 'POST',
  path: '/api/groups/types',
  body: createGroupTypeRequestSchema,
  response: groupTypeSchema,
  status: [201],
  errors: [ADMIN_ONLY],
})

/** `PATCH /api/groups/types/:id`. */
export const updateGroupTypeRoute = defineRoute({
  id: 'groups.update-type',
  method: 'PATCH',
  path: '/api/groups/types/:id',
  body: updateGroupTypeRequestSchema,
  response: groupTypeSchema,
  errors: [ADMIN_ONLY, NO_SUCH_TYPE],
})

/** `DELETE /api/groups/types/:id?force` → 204, its groups with it. */
export const deleteGroupTypeRoute = defineRoute({
  id: 'groups.delete-type',
  method: 'DELETE',
  path: '/api/groups/types/:id',
  query: FORCE,
  response: null,
  status: [204],
  errors: [ADMIN_ONLY, NO_SUCH_TYPE, IN_USE],
})

/** `POST /api/groups` → 201. */
export const createGroupRoute = defineRoute({
  id: 'groups.create',
  method: 'POST',
  path: '/api/groups',
  body: createGroupRequestSchema,
  response: groupSchema,
  status: [201],
  errors: [ADMIN_ONLY],
})

/** `PATCH /api/groups/:id`. */
export const updateGroupRoute = defineRoute({
  id: 'groups.update',
  method: 'PATCH',
  path: '/api/groups/:id',
  body: updateGroupRequestSchema,
  response: groupSchema,
  errors: [ADMIN_ONLY, NO_SUCH_GROUP],
})

/** `DELETE /api/groups/:id?force` → 204. */
export const deleteGroupRoute = defineRoute({
  id: 'groups.delete',
  method: 'DELETE',
  path: '/api/groups/:id',
  query: FORCE,
  response: null,
  status: [204],
  errors: [ADMIN_ONLY, NO_SUCH_GROUP, IN_USE],
})

/** `POST /api/groups/:id/members`: add people; the answer is the group with its people. */
export const addGroupMembersRoute = defineRoute({
  id: 'groups.add-members',
  method: 'POST',
  path: '/api/groups/:id/members',
  body: addGroupMembersRequestSchema,
  response: groupDetailSchema,
  errors: [ADMIN_ONLY, NO_SUCH_GROUP],
})

/** `DELETE /api/groups/:id/members/:userId` → 204. */
export const removeGroupMemberRoute = defineRoute({
  id: 'groups.remove-member',
  method: 'DELETE',
  path: '/api/groups/:id/members/:userId',
  response: null,
  status: [204],
  errors: [ADMIN_ONLY, NO_SUCH_GROUP],
})
