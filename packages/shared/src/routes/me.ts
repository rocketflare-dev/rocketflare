/**
 * `/api/me` — the signed-in person (`route:me`).
 */
import { meResponseSchema } from '../user-settings'
import { defineRoute } from './contract'

/** `GET /api/me`: the person the session or API key belongs to, with their preferences. */
export const getMeRoute = defineRoute({
  id: 'me.get',
  method: 'GET',
  path: '/api/me',
  response: meResponseSchema,
})
