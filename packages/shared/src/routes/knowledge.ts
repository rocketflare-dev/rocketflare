/**
 * `/api/knowledge` — knowledge facts awaiting a person (`route:knowledge`). The whole mount is
 * dark while the organisation does not have the `knowledge-facts` flag: every route answers 404
 * `feature_disabled`, which a caller tells apart from an ordinary 404.
 */
import {
  factReviewRequestSchema,
  factReviewResponseSchema,
  knowledgeReviewListSchema,
  knowledgeReviewQuerySchema,
} from '../ai/knowledge-facts'
import { defineRoute } from './contract'

const FEATURE_OFF = {
  status: 404,
  code: 'feature_disabled',
  when: 'the organisation does not have knowledge facts turned on',
}

/** `GET /api/knowledge/review?mine&kind&page&pageSize`: the review items addressed to the caller. */
export const listKnowledgeReviewRoute = defineRoute({
  id: 'knowledge.review.list',
  method: 'GET',
  path: '/api/knowledge/review',
  query: knowledgeReviewQuerySchema,
  response: knowledgeReviewListSchema,
  errors: [FEATURE_OFF],
})

/** `POST /api/knowledge/facts/:id/review`: confirm, reject or prefer one fact. */
export const reviewFactRoute = defineRoute({
  id: 'knowledge.facts.review',
  method: 'POST',
  path: '/api/knowledge/facts/:id/review',
  body: factReviewRequestSchema,
  response: factReviewResponseSchema,
  errors: [
    FEATURE_OFF,
    { status: 404, code: 'not_found', when: 'the caller can see no fact with the id' },
  ],
})
