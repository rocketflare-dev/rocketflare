/**
 * `/api/feedback` — thumbs on AI answers (`route:feedback`): the promotion queue. Admin+.
 */
import { feedbackListQuerySchema, feedbackListResponseSchema } from '../ai/evals'
import { defineRoute } from './contract'

/** `GET /api/feedback?rating&target&page&pageSize`, newest first. */
export const listFeedbackRoute = defineRoute({
  id: 'feedback.list',
  method: 'GET',
  path: '/api/feedback',
  query: feedbackListQuerySchema,
  response: feedbackListResponseSchema,
  errors: [{ status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' }],
})
