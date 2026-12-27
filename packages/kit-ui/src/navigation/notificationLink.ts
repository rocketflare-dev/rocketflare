/**
 * Where a notification goes when you click it.
 *
 * The bell and `/notifications` both render rows whose whole purpose is "something needs you", and
 * until now neither read `data` at all — every row landed on the list itself, which is one more
 * click and no context. `type` + `data` is the deep link, and the mapping is a pure function of
 * them so both surfaces cannot drift.
 *
 * A type with no useful destination returns `null` and the row stays unclickable. That is the
 * honest answer for `access_request_decided`: the decision IS the notification, and the requester
 * has no page to open.
 *
 * A unit maps its OWN types (`<unit id>.…`) with `notificationLinks` on its UI half; the kit reads
 * those first and falls back to its own switch. A unit's answer must be a path in this app
 * (`/…`, never `//…` or a URL): anything else reads as `null`, so a notification's `data` can
 * never send the reader off the site. The check is `isSameOriginPath`, the rule return URLs use:
 * no control character or backslash anywhere (browsers strip tabs and newlines, so `/\t/host`
 * would navigate as `//host`), and the value must resolve to this origin.
 */
import { isSameOriginPath } from '@rocketflare/kit-contracts/identity/auth'
import type { Notification } from '@rocketflare/kit-contracts/notifications'
import { useCallback } from 'react'
import { useKitUi } from '../kit-ui'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const id = (value: unknown): string | null =>
  typeof value === 'string' && UUID.test(value) ? value : null

/** One unit notification type's deep link: the path for this `data`, or `null` for none. */
export type NotificationLinkFn = (data: Notification['data']) => string | null

/** A unit's `notificationLinks`: its own notification types (`<unit id>.…`) to their links. */
export type NotificationLinks = Readonly<Record<string, NotificationLinkFn>>

/**
 * Where a notification goes: the units' map first (`links`, `useNotificationLink` passes every
 * unit's), then the kit's own types. Without `links`, the kit's types only.
 */
export function notificationLink(
  notification: Pick<Notification, 'type' | 'data'>,
  links?: NotificationLinks
): string | null {
  const own = links && Object.hasOwn(links, notification.type) ? links[notification.type] : null
  if (own) {
    const to = own(notification.data)
    return typeof to === 'string' && isSameOriginPath(to) ? to : null
  }
  switch (notification.type) {
    // An agent parked on a question. The run page is where it is answered, in front of
    // the timeline that explains why it is being asked, unless the agent says where (`askLink`).
    case 'agent_run_awaiting_input': {
      const { link } = notification.data
      if (typeof link === 'string' && isSameOriginPath(link)) return link
      const runId = id(notification.data.runId)
      return runId ? `/agents/runs/${runId}` : null
    }
    default:
      return null
  }
}

/**
 * `notificationLink` over every installed unit's `notificationLinks` (`kitUi.notificationLinks`):
 * what the bell and the notifications page call, so a row means the same thing in both.
 */
export function useNotificationLink(): (
  notification: Pick<Notification, 'type' | 'data'>
) => string | null {
  const links = useKitUi().notificationLinks
  return useCallback(notification => notificationLink(notification, links), [links])
}
