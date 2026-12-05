/**
 * The notifications routes' conformance suite (`route:notifications`,
 * `@rocketflare/kit-contracts/routes/notifications`).
 *
 * - N1 PROMISED: `listNotificationsRoute` answers a page that parses, unread only when asked.
 * - N2 PROMISED: `unreadCountRoute` answers the count, which parses.
 * - N3 PROMISED: `markNotificationsReadRoute` answers a status it lists.
 * - N4 PROMISED: each refuses a request with no credentials.
 */
import {
  listNotificationsRoute,
  markNotificationsReadRoute,
  unreadCountRoute,
} from '@rocketflare/kit-contracts/routes/notifications'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { it } from 'vitest'
import { conformance } from '../index'
import { callAs, expectAnswer, itRequiresSignIn, once, type RouteHost } from './host'

export const describeNotificationsRoutes = conformance(
  'route:notifications',
  (host: RouteHost) => `route:notifications over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('N1 notifications.list: a page parses, unread only when asked', async () => {
      const res = await callAs(host, listNotificationsRoute, (await org()).member, {
        query: { page: 1, unreadOnly: 'true' },
      })
      await expectAnswer(host, listNotificationsRoute, res)
    })

    it('N2 notifications.unread-count: the count parses', async () => {
      const res = await callAs(host, unreadCountRoute, (await org()).member)
      await expectAnswer(host, unreadCountRoute, res)
    })

    it('N3 notifications.read: every one marked read', async () => {
      const res = await callAs(host, markNotificationsReadRoute, (await org()).member, {
        body: { all: true },
      })
      await expectAnswer(host, markNotificationsReadRoute, res)
    })

    itRequiresSignIn(host, listNotificationsRoute)
    itRequiresSignIn(host, unreadCountRoute)
    itRequiresSignIn(host, markNotificationsReadRoute, () => ({ body: { all: true } }))
  },
  { unit: KIT_UNIT_IDS.core }
)
