/**
 * `/api/knowledge` — knowledge facts awaiting a person (`route:knowledge`). The whole mount is
 * dark while the organisation does not have the `knowledge-facts` flag: every route answers 404
 * `feature_disabled`, which a caller tells apart from an ordinary 404.
 */
import {
  documentFactsResponseSchema,
  entityActionResponseSchema,
  entityCardParamSchema,
  entityCardSchema,
  factReviewRequestSchema,
  factReviewResponseSchema,
  knowledgeEntityListQuerySchema,
  knowledgeEntityListSchema,
  knowledgeReviewListSchema,
  knowledgeReviewQuerySchema,
  mentionedFactsQuerySchema,
  mentionedFactsResponseSchema,
  mergeEntityRequestSchema,
  promoteCandidatesQuerySchema,
  promoteCandidatesResponseSchema,
  promoteEntityRequestSchema,
} from '../ai/knowledge-facts'
import { defineRoute, type RouteError } from './contract'

const FEATURE_OFF: RouteError = {
  status: 404,
  code: 'feature_disabled',
  when: 'the organisation does not have knowledge facts turned on',
}

/** The item was settled by somebody else first, or is in conflict now: the caller refetches. */
const MOVED: RouteError = {
  status: 409,
  when: 'the item was settled first, or is now in conflict',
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
    MOVED,
  ],
})

/** `GET /api/knowledge/entities/:type/:id`: one entity's card, a staging entity or a domain row. */
export const entityCardRoute = defineRoute({
  id: 'knowledge.entities.card',
  method: 'GET',
  path: '/api/knowledge/entities/:type/:id',
  params: entityCardParamSchema,
  response: entityCardSchema,
  errors: [
    FEATURE_OFF,
    { status: 404, code: 'not_found', when: 'the caller can see no entity with the id' },
  ],
})

/** `GET /api/knowledge/entities?type&sourceKind&needsLook&q&page&pageSize`: the Facts view. */
export const listKnowledgeEntitiesRoute = defineRoute({
  id: 'knowledge.entities.list',
  method: 'GET',
  path: '/api/knowledge/entities',
  query: knowledgeEntityListQuerySchema,
  response: knowledgeEntityListSchema,
  errors: [FEATURE_OFF],
})

/** `GET /api/knowledge/entities/:id/promote-candidates?q`: the rows a staging entity may become. */
export const promoteCandidatesRoute = defineRoute({
  id: 'knowledge.entities.promote-candidates',
  method: 'GET',
  path: '/api/knowledge/entities/:id/promote-candidates',
  query: promoteCandidatesQuerySchema,
  response: promoteCandidatesResponseSchema,
  errors: [FEATURE_OFF],
})

/** `POST /api/knowledge/entities/:id/merge`: into another staging entity or a domain row. */
export const mergeEntityRoute = defineRoute({
  id: 'knowledge.entities.merge',
  method: 'POST',
  path: '/api/knowledge/entities/:id/merge',
  body: mergeEntityRequestSchema,
  response: entityActionResponseSchema,
  errors: [FEATURE_OFF, MOVED],
})

/** `POST /api/knowledge/entities/:id/promote`: "this is that row of ours". */
export const promoteEntityRoute = defineRoute({
  id: 'knowledge.entities.promote',
  method: 'POST',
  path: '/api/knowledge/entities/:id/promote',
  body: promoteEntityRequestSchema,
  response: entityActionResponseSchema,
  errors: [FEATURE_OFF, MOVED],
})

/** `POST /api/knowledge/entities/:id/keep-separate`: a possible match settled as distinct. */
export const keepEntitySeparateRoute = defineRoute({
  id: 'knowledge.entities.keep-separate',
  method: 'POST',
  path: '/api/knowledge/entities/:id/keep-separate',
  response: entityActionResponseSchema,
  errors: [FEATURE_OFF, MOVED],
})

/** `GET /api/knowledge/mentioned?q`: the facts about the entities a search names. */
export const mentionedFactsRoute = defineRoute({
  id: 'knowledge.mentioned',
  method: 'GET',
  path: '/api/knowledge/mentioned',
  query: mentionedFactsQuerySchema,
  response: mentionedFactsResponseSchema,
  errors: [FEATURE_OFF],
})

/** `GET /api/knowledge/documents/:id/facts`: the facts one document gave. */
export const documentFactsRoute = defineRoute({
  id: 'knowledge.documents.facts',
  method: 'GET',
  path: '/api/knowledge/documents/:id/facts',
  response: documentFactsResponseSchema,
  errors: [FEATURE_OFF],
})
