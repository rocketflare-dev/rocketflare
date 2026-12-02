/**
 * `/api/groups` — the organisation's groups and their members (`route:groups`). Admin+
 * (`manage Group`).
 */
import { groupDetailSchema, groupListQuerySchema, groupListResponseSchema } from '../groups'
import { defineRoute } from './contract'

const ADMIN_ONLY = { status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' }

/** `GET /api/groups`: every group, with its type and member count. */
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
  errors: [
    ADMIN_ONLY,
    { status: 404, code: 'not_found', when: 'the organisation has no group with the id' },
  ],
})
