/**
 * In-app notifications: list, unread count for the bell, mark read. The list query uses the
 * `unreadOnly=true` parameter from `notificationListQuerySchema`. Nothing polls: the live
 * connection invalidates `queryKeys.notifications.all` (`notification.created`, `notification.read`) and
 * each opening after a loss reads again. While it is down, coming back to the window does.
 */
import type { MarkNotificationsReadRequest } from '@rocketflare/kit-contracts/notifications'
import {
  listNotificationsRoute,
  markNotificationsReadRoute,
  unreadCountRoute,
} from '@rocketflare/kit-contracts/routes/notifications'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { cleanFilters, queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import { useWebSocketStore } from '../streams/internal/websocketStore'

const refetchOnWindowFocus = () =>
  useWebSocketStore.getState().status === 'open' ? false : ('always' as const)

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
    refetchOnWindowFocus,
    meta: { refetchOnSocketOpen: true },
  })
}

export function unreadCountQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.notifications.unreadCount,
    queryFn: () => callRoute(unreadCountRoute, {}),
    refetchOnWindowFocus,
    meta: { refetchOnSocketOpen: true },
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
