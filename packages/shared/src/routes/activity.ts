/**
 * `/api/activity` — the organisation's activity feed (`route:activity`). Admin+.
 */
import { activityEventSchema, activityListQuerySchema } from '../activity'
import { paginatedResponse } from '../pagination'
import { defineRoute } from './contract'

/** `GET /api/activity?page&pageSize&type`: a page of events, newest first. */
export const listActivityRoute = defineRoute({
  id: 'activity.list',
  method: 'GET',
  path: '/api/activity',
  query: activityListQuerySchema,
  response: paginatedResponse(activityEventSchema),
  errors: [{ status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' }],
})
