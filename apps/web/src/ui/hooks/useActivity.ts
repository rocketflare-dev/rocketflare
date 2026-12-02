/** Tenant activity log: `GET /api/activity`, admin-level, paginated. */
import { listActivityRoute } from '@rocketflare/shared/routes/activity'
import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query'
import { cleanFilters, queryKeys } from '@/ui/lib/query-keys'
import { callRoute } from '@/ui/lib/route-call'

export const activityResponseSchema = listActivityRoute.response

export interface ActivityFilters {
  page?: number
  pageSize?: number
  type?: string
}

export function activityQueryOptions(filters: ActivityFilters = {}) {
  return queryOptions({
    queryKey: queryKeys.activity.list(cleanFilters(filters)),
    queryFn: () => callRoute(listActivityRoute, { query: filters }),
    placeholderData: keepPreviousData,
  })
}

export function useActivity(filters: ActivityFilters = {}) {
  return useQuery(activityQueryOptions(filters))
}
