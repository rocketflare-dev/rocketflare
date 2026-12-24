/**
 * `/api/members` — the people of the caller's organisation (`route:members`).
 */
import { myGroupsSchema, setMemberGroupsRequestSchema } from '../org/groups'
import {
  memberListQuerySchema,
  memberSchema,
  updateMemberRoleRequestSchemaFor,
} from '../org/tenants'
import { paginatedResponse } from '../pagination'
import type { KitContractsSlice } from '../registry/contracts'
import { defineRoute } from './contract'

/** The app's role contracts: what a request may give. */
type Roles = KitContractsSlice<'roles'>

const NOT_ALLOWED = {
  status: 403,
  code: 'forbidden',
  when: 'the caller may not manage members, or the change would break an ownership rule',
}
const NO_SUCH_MEMBER = {
  status: 404,
  code: 'not_found',
  when: 'the organisation has no member with the id',
}

/**
 * `GET /api/members?page&pageSize&kind`: a page of members, newest first. Any member may list.
 * External users are left out for a caller without `read ExternalMember`, and for anyone with
 * `kind=staff` (what a picker asks for).
 */
export const listMembersRoute = defineRoute({
  id: 'members.list',
  method: 'GET',
  path: '/api/members',
  query: memberListQuerySchema,
  response: paginatedResponse(memberSchema),
})

/**
 * `PATCH /api/members/:userId`: a member's new role. The answer is the member and the role, not the
 * whole row (re-read the list for the rest).
 */
export const updateMemberRoleRoute = defineRoute({
  id: 'members.update-role',
  method: 'PATCH',
  path: '/api/members/:userId',
  body: ({ roles }: Roles) => updateMemberRoleRequestSchemaFor(roles.assignableRoleSchema),
  response: memberSchema.pick({ userId: true, role: true }),
  errors: [NOT_ALLOWED, NO_SUCH_MEMBER],
})

/** `DELETE /api/members/:userId` → 204: the person leaves the organisation. */
export const removeMemberRoute = defineRoute({
  id: 'members.remove',
  method: 'DELETE',
  path: '/api/members/:userId',
  response: null,
  status: [204],
  errors: [NOT_ALLOWED, NO_SUCH_MEMBER],
})

/** `PUT /api/members/:userId/groups`: one member's groups, replaced wholesale. Admin+. */
export const setMemberGroupsRoute = defineRoute({
  id: 'members.set-groups',
  method: 'PUT',
  path: '/api/members/:userId/groups',
  body: setMemberGroupsRequestSchema,
  response: myGroupsSchema,
  errors: [
    { status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' },
    { status: 400, code: 'not_a_member', when: 'the organisation has no member with the id' },
  ],
})
