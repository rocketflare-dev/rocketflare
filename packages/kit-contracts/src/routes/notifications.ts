/**
 * `/api/notifications` — the signed-in person's notifications in this organisation
 * (`route:notifications`).
 */
import {
  markNotificationsReadRequestSchema,
  notificationListQuerySchema,
  notificationSchema,
  unreadCountSchema,
} from '../notifications'
import { paginatedResponse } from '../pagination'
import { defineRoute } from './contract'

/** `GET /api/notifications?page&pageSize&unreadOnly`, newest first. */
export const listNotificationsRoute = defineRoute({
  id: 'notifications.list',
  method: 'GET',
  path: '/api/notifications',
  query: notificationListQuerySchema,
  response: paginatedResponse(notificationSchema),
})

/** `GET /api/notifications/unread-count`: the bell's number. */
export const unreadCountRoute = defineRoute({
  id: 'notifications.unread-count',
  method: 'GET',
  path: '/api/notifications/unread-count',
  response: unreadCountSchema,
})

/**
 * `POST /api/notifications/read`: mark some (`ids`) or every one (`all`) read. The answer counts
 * them; the caller re-reads the list and reads no body.
 */
export const markNotificationsReadRoute = defineRoute({
  id: 'notifications.read',
  method: 'POST',
  path: '/api/notifications/read',
  body: markNotificationsReadRequestSchema,
  response: null,
})
