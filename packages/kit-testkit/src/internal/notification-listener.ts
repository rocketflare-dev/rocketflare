/**
 * A unit that subscribes to `kit.notification.created`, and what the event left behind. Put the unit
 * in the list a producer is handed (`createApp([...kit.units, notificationListener()])`), run the
 * producer, then read `announcedTo`: the recorded events of one organisation, oldest first.
 */
import { KIT_NOTIFICATION_CREATED_EVENT } from '@rocketflare/kit-contracts/registry/agents'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import { pluginEvents } from '@rocketflare/kit-core/events/internal/tables/plugin-events'
import type { DeliveredEvent } from '@rocketflare/kit-core/events/internal/types'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { and, asc, eq } from 'drizzle-orm'

export const NOTIFICATION_LISTENER_ID = 'notification-listener'
/** The subscriber id its deliveries name. */
export const NOTIFICATION_LISTENER_SUBSCRIBER = `handler:${NOTIFICATION_LISTENER_ID}:heard`

export function notificationListener(
  heard: (event: DeliveredEvent) => void | Promise<void> = () => {}
): CoreUnit {
  return {
    id: NOTIFICATION_LISTENER_ID,
    kind: 'plugin',
    shared: { id: NOTIFICATION_LISTENER_ID, label: 'Notification listener' },
    eventHandlers: [
      {
        event: KIT_NOTIFICATION_CREATED_EVENT,
        name: 'heard',
        handle: async (event: DeliveredEvent) => heard(event),
      },
    ],
  } as unknown as CoreUnit
}

/** The notifications announced in `tenantId`: the recorded rows, whole payloads. */
export async function announcedTo(db: KitDatabase, tenantId: string) {
  return db
    .select()
    .from(pluginEvents)
    .where(
      and(
        eq(pluginEvents.tenantId, tenantId),
        eq(pluginEvents.name, KIT_NOTIFICATION_CREATED_EVENT)
      )
    )
    .orderBy(asc(pluginEvents.createdAt), asc(pluginEvents.id))
}
