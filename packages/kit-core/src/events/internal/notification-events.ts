/**
 * `kit.notification.created`: a notification is in somebody's inbox, told to every unit whose
 * `eventHandlers` subscribe, after the commit. Best effort: the row stands whatever the queue does,
 * and a failure is a log line. `notify` and `notifyMany` reach it through the `Realtime` they are
 * passed, so whoever builds that handle gives it this.
 */
import { KIT_NOTIFICATION_CREATED_EVENT } from '@rocketflare/kit-contracts/registry/agents'
import { type KitDatabase, ownerDatabase, tenantDatabase } from '../../db/client'
import type { Logger } from '../../observability/logger'
import type { Platform } from '../../platform/types'
import type { AnnounceNotifications } from '../../realtime/internal/realtime'
import type { CoreUnit } from '../../units/units'
import { emitKitEvents } from './emit'
import { isUnitHandler } from './subscribers'

/** What an invocation hands over: its own database handle (never a transaction), queue and units. */
export interface NotificationAnnouncerDeps {
  readonly db: KitDatabase
  readonly platform: Pick<Platform, 'jobs'>
  readonly units: readonly CoreUnit[]
  readonly logger: Pick<Logger, 'error'>
}

/** The `announceNotifications` of a `Realtime`. `deps` is read when there is something to tell. */
export function notificationAnnouncer(
  deps: () => NotificationAnnouncerDeps
): AnnounceNotifications {
  return async (tenantId, created) => {
    const { db, platform, units, logger } = deps()
    try {
      await emitKitEvents(
        // The row's organisation, whichever one the handle was scoped to.
        tenantDatabase(ownerDatabase(db), tenantId),
        platform.jobs,
        units,
        { name: KIT_NOTIFICATION_CREATED_EVENT, tenantId, payloads: created },
        // Never an agent's trigger: its run may ask somebody, and that is a notification.
        isUnitHandler
      )
    } catch (err) {
      logger.error(
        { err, event: KIT_NOTIFICATION_CREATED_EVENT, tenantId, count: created.length },
        'notification event: could not announce it'
      )
    }
  }
}
