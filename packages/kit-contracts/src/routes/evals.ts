/**
 * `/api/evals` — one real answer as a draft eval case (`route:evals`). Admin+; the case is tenant
 * data.
 */
import { evalExportQuerySchema, evalExportResponseSchema } from '../ai/evals'
import { defineRoute } from './contract'

/**
 * `GET /api/evals/export?messageId|runId`: exactly one of the two. A caller holding an id that may
 * be either asks for the message first and, on the 404, for the run.
 */
export const exportEvalCaseRoute = defineRoute({
  id: 'evals.export',
  method: 'GET',
  path: '/api/evals/export',
  query: evalExportQuerySchema,
  response: evalExportResponseSchema,
  errors: [
    { status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' },
    { status: 404, code: 'message_not_found', when: 'the organisation has no message with the id' },
    { status: 404, code: 'agent_run_not_found', when: 'the organisation has no run with the id' },
  ],
})
