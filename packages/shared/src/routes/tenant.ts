/**
 * `/api/tenant` — the caller's organisation (`route:tenant`).
 */
import { tenantSchema } from '../tenants'
import { defineRoute } from './contract'

/** `GET /api/tenant`: the organisation the session or API key acts in. Any member. */
export const getTenantRoute = defineRoute({
  id: 'tenant.get',
  method: 'GET',
  path: '/api/tenant',
  response: tenantSchema,
})
