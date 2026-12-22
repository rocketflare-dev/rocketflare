/**
 * Retention for the operational tables this package owns: each connection's daily call counters,
 * what people were told, and refresh claims whose holder died. `INTEGRATIONS_RETENTION_DAYS` (default 30) says how long the
 * counters are kept; health reads only the last day. The webhook inbox and the delivery log join
 * here when their tickets add them. Per organisation, so the one query is scoped by its id.
 */
import { and, eq, lt } from 'drizzle-orm'
import { utcDay } from './internal/counters'
import type { IntegrationsDatabase } from './internal/database'
import { integrationDailyCounters, integrationNotices, integrationRefreshClaims } from './schema'

export interface RetentionReport {
  readonly counters: number
  readonly claims: number
  readonly notices: number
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
  return { counters: counters.length, claims: claims.length, notices: notices.length }
}
