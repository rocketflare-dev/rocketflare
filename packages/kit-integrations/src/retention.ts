/**
 * Retention for the operational tables this package owns: each connection's daily call counters,
 * what people were told, refresh claims whose holder died, and the webhook inbox.
 * `INTEGRATIONS_RETENTION_DAYS` (default 30) says how long the counters and the inbox's
 * deliveries (their payloads with them) and the outbound delivery log are kept; health reads only
 * the last day. Per organisation, so each query is scoped by
 * its id.
 */
import { and, eq, lt } from 'drizzle-orm'
import { utcDay } from './counters'
import type { IntegrationsDatabase } from './internal/database'
import {
  integrationDailyCounters,
  integrationDeliveries,
  integrationInbox,
  integrationNotices,
  integrationRefreshClaims,
} from './schema'

const DAY_MS = 24 * 60 * 60 * 1000

export interface RetentionReport {
  readonly counters: number
  readonly claims: number
  readonly notices: number
  readonly inbox: number
  readonly deliveries: number
}

export async function pruneOperational(
  db: IntegrationsDatabase,
  tenantId: string,
  retentionDays: number,
  now: Date = new Date()
): Promise<RetentionReport> {
  const cutoff = utcDay(new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000))
  const counters = await db
    .delete(integrationDailyCounters)
    .where(
      and(eq(integrationDailyCounters.tenantId, tenantId), lt(integrationDailyCounters.day, cutoff))
    )
    .returning({ id: integrationDailyCounters.id })
  const claims = await db
    .delete(integrationRefreshClaims)
    .where(
      and(
        eq(integrationRefreshClaims.tenantId, tenantId),
        lt(integrationRefreshClaims.expiresAt, now)
      )
    )
    .returning({ id: integrationRefreshClaims.id })
  // What people were told is kept at least as long as the longest reminder window (14 days), so a
  // short retention never sends a reminder twice.
  const noticeCutoff = new Date(now.getTime() - Math.max(retentionDays, 15) * 24 * 60 * 60 * 1000)
  const notices = await db
    .delete(integrationNotices)
    .where(
      and(eq(integrationNotices.tenantId, tenantId), lt(integrationNotices.updatedAt, noticeCutoff))
    )
    .returning({ id: integrationNotices.id })
  // A delivery and its payload go after the retention period, whatever their status: Replay is for
  // the recent past, and the vendor's data is not kept longer than the counters.
  const inbox = await db
    .delete(integrationInbox)
    .where(
      and(
        eq(integrationInbox.tenantId, tenantId),
        lt(integrationInbox.receivedAt, new Date(now.getTime() - retentionDays * DAY_MS))
      )
    )
    .returning({ id: integrationInbox.id })
  // The outbound log: a row says that something went and what the target answered, for as long as
  // the inbox keeps what came in.
  const deliveries = await db
    .delete(integrationDeliveries)
    .where(
      and(
        eq(integrationDeliveries.tenantId, tenantId),
        lt(integrationDeliveries.createdAt, new Date(now.getTime() - retentionDays * DAY_MS))
      )
    )
    .returning({ id: integrationDeliveries.id })
  return {
    counters: counters.length,
    claims: claims.length,
    notices: notices.length,
    inbox: inbox.length,
    deliveries: deliveries.length,
  }
}
