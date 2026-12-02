/**
 * `/api/keys` — the organisation's API keys (`route:keys`). The plaintext exists only in the
 * create answer; a list carries prefixes.
 */
import { z } from 'zod'
import { apiKeySchema } from '../api-keys'
import { paginatedResponse, paginationQuerySchema } from '../pagination'
import { defineRoute } from './contract'

/**
 * `GET /api/keys?page&pageSize`: a page of keys. A bare array is what a server answered before the
 * list was paginated; the sealed CLI still reads one, so the contract still admits it.
 */
export const listApiKeysRoute = defineRoute({
  id: 'keys.list',
  method: 'GET',
  path: '/api/keys',
  query: paginationQuerySchema,
  response: z.union([z.array(apiKeySchema), paginatedResponse(apiKeySchema)]),
})
