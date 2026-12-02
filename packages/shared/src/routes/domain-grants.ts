/**
 * `/api/domain-grants` — which group holds which role in which domain or plugin
 * (`route:domain-grants`). Admin+.
 */
import { domainGrantListResponseSchema } from '../domain-grants'
import { defineRoute } from './contract'

/** `GET /api/domain-grants`: every grant of the organisation. */
export const listDomainGrantsRoute = defineRoute({
  id: 'domain-grants.list',
  method: 'GET',
  path: '/api/domain-grants',
  response: domainGrantListResponseSchema,
  errors: [{ status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' }],
})
