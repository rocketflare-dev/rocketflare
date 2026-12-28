/**
 * `/api/ai` — the organisation's AI settings (`route:ai`): providers and their readiness, the
 * model each agent prompt uses, prompt overrides, and usage. Documents are `./documents`. A member
 * reads the settings; writing them, testing a provider and reading usage are an admin's.
 */
import {
  agentModelAssignmentSchema,
  agentModelsListResponseSchema,
  upsertAgentModelRequestSchema,
} from '../ai/agent-models'
import {
  aiConfigListResponseSchema,
  aiConfigSchema,
  aiProvidersResponseSchema,
  aiReadinessSchema,
  chatReadinessSchema,
  testAiConfigRequestSchema,
  testAiConfigResponseSchema,
  upsertAiConfigRequestSchema,
} from '../ai/config'
import {
  knowledgeSettingsSchema,
  readStoredDocumentsRequestSchema,
  updateKnowledgeFactsRequestSchema,
} from '../ai/knowledge-settings'
import {
  promptListResponseSchema,
  promptWithResolvedSchema,
  updatePromptRequestSchema,
} from '../ai/prompts'
import { aiUsageSummaryQuerySchema, aiUsageSummarySchema } from '../ai/usage'
import { defineRoute, type RouteError } from './contract'

const ADMIN_ONLY: RouteError = {
  status: 403,
  code: 'forbidden',
  when: 'the caller is a member: only an admin may',
}

/** `GET /api/ai/config`: the organisation's provider rows, each `hasCredential`, never a key. */
export const listAiConfigsRoute = defineRoute({
  id: 'ai.config.list',
  method: 'GET',
  path: '/api/ai/config',
  response: aiConfigListResponseSchema,
})

/** `GET /api/ai/config/providers`: the providers the form may offer, and what each needs. */
export const listAiProvidersRoute = defineRoute({
  id: 'ai.config.providers',
  method: 'GET',
  path: '/api/ai/config/providers',
  response: aiProvidersResponseSchema,
})

/** `GET /api/ai/config/readiness`: what each scope would resolve to now, and from where. */
export const aiReadinessRoute = defineRoute({
  id: 'ai.config.readiness',
  method: 'GET',
  path: '/api/ai/config/readiness',
  response: aiReadinessSchema,
})

/** `GET /api/ai/config/readiness/chat`: whether chat can answer here, for anyone who may chat. */
export const chatReadinessRoute = defineRoute({
  id: 'ai.config.readiness.chat',
  method: 'GET',
  path: '/api/ai/config/readiness/chat',
  response: chatReadinessSchema,
})

/** `POST /api/ai/config`: upsert on (scope, label) — 201 new, 200 replaced. */
export const upsertAiConfigRoute = defineRoute({
  id: 'ai.config.upsert',
  method: 'POST',
  path: '/api/ai/config',
  body: upsertAiConfigRequestSchema,
  response: aiConfigSchema,
  status: [201, 200],
  errors: [ADMIN_ONLY],
})

/** `DELETE /api/ai/config/:id` → 204. */
export const deleteAiConfigRoute = defineRoute({
  id: 'ai.config.delete',
  method: 'DELETE',
  path: '/api/ai/config/:id',
  response: null,
  status: [204],
  errors: [ADMIN_ONLY],
})

/**
 * `POST /api/ai/config/test`: one tiny request at the provider, for a saved row or an unsaved
 * candidate. The verdict is the body (`ok: false` is a 200); a refusal is not a verdict.
 */
export const testAiConfigRoute = defineRoute({
  id: 'ai.config.test',
  method: 'POST',
  path: '/api/ai/config/test',
  body: testAiConfigRequestSchema,
  response: testAiConfigResponseSchema,
  errors: [ADMIN_ONLY],
})

/** `GET /api/ai/agent-models`: every prompt key, its assignment and the model it resolves to. */
export const listAgentModelsRoute = defineRoute({
  id: 'ai.agent-models.list',
  method: 'GET',
  path: '/api/ai/agent-models',
  response: agentModelsListResponseSchema,
})

/** `PUT /api/ai/agent-models/:promptKey`: pin a provider row and/or a model for one prompt. */
export const upsertAgentModelRoute = defineRoute({
  id: 'ai.agent-models.upsert',
  method: 'PUT',
  path: '/api/ai/agent-models/:promptKey',
  body: upsertAgentModelRequestSchema,
  response: agentModelAssignmentSchema,
  errors: [ADMIN_ONLY],
})

/** `DELETE /api/ai/agent-models/:promptKey` → 204: back to the default. */
export const deleteAgentModelRoute = defineRoute({
  id: 'ai.agent-models.delete',
  method: 'DELETE',
  path: '/api/ai/agent-models/:promptKey',
  response: null,
  status: [204],
  errors: [ADMIN_ONLY],
})

/** `GET /api/ai/prompts`: every registry prompt with its override and the text in effect. */
export const listPromptsRoute = defineRoute({
  id: 'ai.prompts.list',
  method: 'GET',
  path: '/api/ai/prompts',
  response: promptListResponseSchema,
})

/** `PUT /api/ai/prompts/:key`: set the organisation's override; answers the prompt. */
export const updatePromptRoute = defineRoute({
  id: 'ai.prompts.update',
  method: 'PUT',
  path: '/api/ai/prompts/:key',
  body: updatePromptRequestSchema,
  response: promptWithResolvedSchema,
  errors: [ADMIN_ONLY],
})

/** `DELETE /api/ai/prompts/:key`: back to the default; answers the prompt. */
export const clearPromptRoute = defineRoute({
  id: 'ai.prompts.clear',
  method: 'DELETE',
  path: '/api/ai/prompts/:key',
  response: promptWithResolvedSchema,
  errors: [ADMIN_ONLY],
})

/** `GET /api/ai/usage/summary?from&to`: token totals and cost per provider, model and feature. */
export const aiUsageSummaryRoute = defineRoute({
  id: 'ai.usage.summary',
  method: 'GET',
  path: '/api/ai/usage/summary',
  query: aiUsageSummaryQuerySchema,
  response: aiUsageSummarySchema,
  errors: [ADMIN_ONLY],
})

const FACTS_NOT_OFFERED = {
  status: 404,
  code: 'feature_disabled',
  when: 'facts are off for the organisation in Admin, or this deployment does not have them',
} as const

/** `GET /api/ai/knowledge`: whether facts are on, what they are collected about, what they cost. */
export const knowledgeSettingsRoute = defineRoute({
  id: 'ai.knowledge.get',
  method: 'GET',
  path: '/api/ai/knowledge',
  response: knowledgeSettingsSchema,
  errors: [ADMIN_ONLY, FACTS_NOT_OFFERED],
})

/**
 * `POST /api/ai/knowledge/facts/read` → 202: read facts from the stored documents not read yet,
 * or with `again` from every one. Asking again while they wait adds nothing.
 */
export const readStoredDocumentsRoute = defineRoute({
  id: 'ai.knowledge.facts.read',
  method: 'POST',
  path: '/api/ai/knowledge/facts/read',
  body: readStoredDocumentsRequestSchema,
  response: knowledgeSettingsSchema,
  status: [202],
  errors: [
    ADMIN_ONLY,
    { status: 404, code: 'feature_disabled', when: 'the organisation does not have facts on' },
    { status: 503, code: 'ai_not_configured', when: 'no chat model answers for the organisation' },
  ],
})

/** `PUT /api/ai/knowledge/facts`: the organisation's own choice, where it is theirs to make. */
export const updateKnowledgeFactsRoute = defineRoute({
  id: 'ai.knowledge.facts',
  method: 'PUT',
  path: '/api/ai/knowledge/facts',
  body: updateKnowledgeFactsRequestSchema,
  response: knowledgeSettingsSchema,
  errors: [
    ADMIN_ONLY,
    FACTS_NOT_OFFERED,
    {
      status: 409,
      code: 'feature_not_yours_to_set',
      when: 'a global admin turned facts on for this organisation',
    },
  ],
})
