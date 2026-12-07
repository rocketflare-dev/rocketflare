/**
 * `/api/keys` — the organisation's API keys (`route:keys`). The plaintext exists only in the
 * create answer; a list carries prefixes.
 */
import { z } from 'zod'
import {
  apiKeySchema,
  createApiKeyRequestSchema,
  createApiKeyResponseSchema,
} from '../identity/api-keys'
import { paginatedResponse, paginationQuerySchema } from '../pagination'
import { defineRoute } from './contract'

const ADMIN_ONLY = { status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' }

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

/** `POST /api/keys` → 201: a new key, its plaintext shown this once. */
export const createApiKeyRoute = defineRoute({
  id: 'keys.create',
  method: 'POST',
  path: '/api/keys',
  body: createApiKeyRequestSchema,
  response: createApiKeyResponseSchema,
  status: [201],
  errors: [
    ADMIN_ONLY,
    {
      status: 403,
      code: 'insufficient_scope',
      when: 'the credential is an API key: only a signed-in session creates a key',
    },
  ],
})

/** `DELETE /api/keys/:id` → 204: revoke it. */
export const revokeApiKeyRoute = defineRoute({
  id: 'keys.revoke',
  method: 'DELETE',
  path: '/api/keys/:id',
  response: null,
  status: [204],
  errors: [
    ADMIN_ONLY,
    { status: 404, code: 'not_found', when: 'the organisation has no key with the id' },
  ],
})
