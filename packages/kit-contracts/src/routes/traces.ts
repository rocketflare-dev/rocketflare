/**
 * `/api/traces` — the local AI trace store, read back (`route:traces`). Admin+: a span carries
 * other people's prompts and tool results.
 */
import {
  traceDetailSchema,
  traceListQuerySchema,
  traceListResponseSchema,
  traceLookupParamSchema,
} from '../ai/internal/traces'
import { defineRoute } from './contract'

const ADMIN_ONLY = { status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' }

/** `GET /api/traces?agent&status&runId&conversationId&since&page&pageSize`, newest first. */
export const listTracesRoute = defineRoute({
  id: 'traces.list',
  method: 'GET',
  path: '/api/traces',
  query: traceListQuerySchema,
  response: traceListResponseSchema,
  errors: [ADMIN_ONLY],
})

/** `GET /api/traces/:id`: one trace's spans; `:id` is a trace id, an agent run id or a message id. */
export const getTraceRoute = defineRoute({
  id: 'traces.get',
  method: 'GET',
  path: '/api/traces/:id',
  params: traceLookupParamSchema,
  response: traceDetailSchema,
  errors: [
    ADMIN_ONLY,
    {
      status: 404,
      code: 'trace_not_found',
      when: 'no trace, run or message of the organisation has the id',
    },
  ],
})
