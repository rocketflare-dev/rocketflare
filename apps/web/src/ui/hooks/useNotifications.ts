/**
 * In-app notifications: list, unread count for the bell, mark read. The list query uses the
 * `unreadOnly=true` parameter from `notificationListQuerySchema`. The websocket store
 * invalidates `queryKeys.notifications.all`; the count also polls quietly.
 */
import type { MarkNotificationsReadRequest } from '@rocketflare/shared/notifications'
import {
  listNotificationsRoute,
  markNotificationsReadRoute,
  unreadCountRoute,
} from '@rocketflare/shared/routes/notifications'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { cleanFilters, queryKeys } from '@/ui/lib/query-keys'
import { callRoute } from '@/ui/lib/route-call'

export const notificationsResponseSchema = listNotificationsRoute.response

export interface NotificationsFilters {
  page?: number
  pageSize?: number
  unreadOnly?: boolean
}

export function notificationsQueryOptions(filters: NotificationsFilters = {}) {
  return queryOptions({
    queryKey: queryKeys.notifications.list(cleanFilters(filters)),
    queryFn: () => callRoute(listNotificationsRoute, { query: filters }),
    placeholderData: keepPreviousData,
  })
}

export function unreadCountQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.notifications.unreadCount,
    queryFn: () => callRoute(unreadCountRoute, {}),
    refetchInterval: 60_000,
  })
}

export function useNotifications(filters: NotificationsFilters = {}) {
  return useQuery(notificationsQueryOptions(filters))
}

export function useUnreadCount() {
  return useQuery(unreadCountQueryOptions())
}

export function useMarkNotificationsRead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: MarkNotificationsReadRequest): Promise<unknown> =>
      callRoute(markNotificationsReadRoute, { body }, { showErrorToast: true }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all }),
  })
}
