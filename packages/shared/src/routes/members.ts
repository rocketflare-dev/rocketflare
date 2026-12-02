/**
 * `/api/members` — the people of the caller's organisation (`route:members`).
 */
import { paginatedResponse, paginationQuerySchema } from '../pagination'
import { memberSchema } from '../tenants'
import { defineRoute } from './contract'

/** `GET /api/members?page&pageSize`: a page of members, newest first. Any member may list. */
export const listMembersRoute = defineRoute({
  id: 'members.list',
  method: 'GET',
  path: '/api/members',
  query: paginationQuerySchema,
  response: paginatedResponse(memberSchema),
})
