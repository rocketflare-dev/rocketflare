/** `/api/search` (`route:search`): everything the caller may open that a few words name. */
import { searchEverythingQuerySchema, searchEverythingResponseSchema } from '../search'
import { defineRoute } from './contract'

/** `GET /api/search?q&kinds&limit`. Any member; each list is what that member may see. */
export const searchEverythingRoute = defineRoute({
  id: 'search.everything',
  method: 'GET',
  path: '/api/search',
  query: searchEverythingQuerySchema,
  response: searchEverythingResponseSchema,
})
