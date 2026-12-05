/**
 * `/api/access-requests` — a signed-in person with no organisation asks for one (`route:access`).
 * The global admin's side is `routes/admin`.
 */
import { accessRequestSchema, createAccessRequestSchema } from '../identity/access-requests'
import { defineRoute } from './contract'

/** `POST /api/access-requests` → 201: the request, pending; the session then names it. */
export const createAccessRequestRoute = defineRoute({
  id: 'access.create',
  method: 'POST',
  path: '/api/access-requests',
  body: createAccessRequestSchema,
  response: accessRequestSchema,
  status: [201],
})
