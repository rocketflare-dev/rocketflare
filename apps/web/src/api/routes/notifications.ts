/**
 * `/api/notifications`: the signed-in user's inbox within the current tenant — list,
 * unread count, mark read (ids or all).
 *
 * Thin: each handler validates, calls ONE inbox service in `services/notifications.ts` with the
 * caller's `auth`, and answers. The `Notification` action and the `(tenant_id, user_id)` scope —
 * a person reads and marks only their own — are the service's.
 */
import {
  markNotificationsReadRequestSchema,
  notificationListQuerySchema,
} from '@rocketflare/shared/notifications'
import {
  countMyUnread,
  listMyNotifications,
  markMyNotificationsRead,
} from '../services/notifications'
import { paginated } from '../utils/routes/pagination'
import { withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

export const notificationsRouter = createRouter()

notificationsRouter.get('/', validate('query', notificationListQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const query = c.req.valid('query')
  const { items, total } = await listMyNotifications({ db, tenantId, auth }, query)
  return c.json(paginated(items, total, query))
})

notificationsRouter.get('/unread-count', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json({ count: await countMyUnread({ db, tenantId, auth }) })
})

notificationsRouter.post('/read', validate('json', markNotificationsReadRequestSchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const updated = await markMyNotificationsRead({ db, tenantId, auth }, c.req.valid('json'))
  return c.json({ updated })
})
