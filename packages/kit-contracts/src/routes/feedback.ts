/**
 * `/api/feedback` — thumbs on AI answers (`route:feedback`): a person's own votes, and the
 * promotion queue (admin+).
 */
import {
  createFeedbackRequestSchema,
  feedbackListQuerySchema,
  feedbackListResponseSchema,
  feedbackMineQuerySchema,
  feedbackMineResponseSchema,
  feedbackSchema,
  feedbackTargetParamSchema,
} from '../ai/evals'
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

/** `GET /api/feedback/mine?target&targetIds`: the caller's own votes on these answers. */
export const listMyFeedbackRoute = defineRoute({
  id: 'feedback.mine',
  method: 'GET',
  path: '/api/feedback/mine',
  query: feedbackMineQuerySchema,
  response: feedbackMineResponseSchema,
})

/** `POST /api/feedback` → 201: vote on an answer the caller can read (a second vote replaces it). */
export const rateAnswerRoute = defineRoute({
  id: 'feedback.rate',
  method: 'POST',
  path: '/api/feedback',
  body: createFeedbackRequestSchema,
  response: feedbackSchema,
  status: [201],
  errors: [
    {
      status: 404,
      code: 'message_not_found',
      when: 'the caller cannot read a chat answer with the id',
    },
    { status: 404, code: 'agent_run_not_found', when: 'the caller cannot read a run with the id' },
  ],
})

/** `DELETE /api/feedback/:target/:targetId` → 204: withdraw the caller's vote. */
export const withdrawFeedbackRoute = defineRoute({
  id: 'feedback.withdraw',
  method: 'DELETE',
  path: '/api/feedback/:target/:targetId',
  params: feedbackTargetParamSchema,
  response: null,
  status: [204],
})
