/**
 * `/api/home` — the signed-in Home (`route:home`): one answer for every work area, a part the
 * reader may not see being `null`.
 */
import { homeSummarySchema } from '../home'
import { defineRoute } from './contract'

/** `GET /api/home/summary`. Any member; each part is what that member may see. */
export const getHomeSummaryRoute = defineRoute({
  id: 'home.summary',
  method: 'GET',
  path: '/api/home/summary',
  response: homeSummarySchema,
})
