/**
 * The per-day call counters: what the client adds to on every call and what the health state reads.
 * Counts only; never a URL, a header or a body. Kit-internal: it takes no actor because it holds no
 * person's data.
 */
import { and, eq, gte, sql } from 'drizzle-orm'
import type { ConnectionRow } from './connections'
import type { IntegrationsDatabase } from './internal/database'
import { integrationDailyCounters } from './schema'

/** The UTC day of `at`, `YYYY-MM-DD`: the counters' bucket. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10)
}

const dayBefore = (now: Date) => utcDay(new Date(now.getTime() - 24 * 60 * 60 * 1000))

/**
 * Add one call to its day. An upsert that adds, so concurrent calls never lose one. Never throws:
 * a counter is not worth failing a call for.
 */
export async function recordCall(
  db: IntegrationsDatabase,
  row: Pick<ConnectionRow, 'tenantId' | 'id'>,
  outcome: { failed: boolean },
  at: Date = new Date()
): Promise<void> {
  try {
    await db
      .insert(integrationDailyCounters)
      .values({
        tenantId: row.tenantId,
        connectionId: row.id,
        day: utcDay(at),
        calls: 1,
        errors: outcome.failed ? 1 : 0,
        lastCallAt: at,
      })
      .onConflictDoUpdate({
        target: [integrationDailyCounters.connectionId, integrationDailyCounters.day],
        set: {
          calls: sql`${integrationDailyCounters.calls} + 1`,
          errors: sql`${integrationDailyCounters.errors} + ${outcome.failed ? 1 : 0}`,
          lastCallAt: sql`greatest(${integrationDailyCounters.lastCallAt}, ${at.toISOString()}::timestamptz)`,
        },
      })
  } catch {
    // A counter is never worth failing a call for.
  }
}

/** Calls and errors over today and yesterday (UTC), which is what "the last day" means here. */
export async function recentTotals(
  db: IntegrationsDatabase,
  row: Pick<ConnectionRow, 'tenantId' | 'id'>,
  now: Date
): Promise<{ calls: number; errors: number; lastCallAt: Date | null }> {
  const [totals] = await db
    .select({
      calls: sql<number>`coalesce(sum(${integrationDailyCounters.calls}), 0)::int`,
      errors: sql<number>`coalesce(sum(${integrationDailyCounters.errors}), 0)::int`,
      lastCallAt: sql<Date | null>`max(${integrationDailyCounters.lastCallAt})`,
    })
    .from(integrationDailyCounters)
    .where(
      and(
        eq(integrationDailyCounters.tenantId, row.tenantId),
        eq(integrationDailyCounters.connectionId, row.id),
        gte(integrationDailyCounters.day, dayBefore(now))
      )
    )
  return {
    calls: Number(totals?.calls ?? 0),
    errors: Number(totals?.errors ?? 0),
    lastCallAt: totals?.lastCallAt ? new Date(totals.lastCallAt) : null,
  }
}

/** {@link recentTotals} of every connection of `tenantId` that had a call, by connection, in one query. */
export async function recentTotalsOf(
  db: IntegrationsDatabase,
  tenantId: string,
  now: Date
): Promise<Map<string, { calls: number; errors: number }>> {
  const rows = await db
    .select({
      connectionId: integrationDailyCounters.connectionId,
      calls: sql<number>`sum(${integrationDailyCounters.calls})::int`,
      errors: sql<number>`sum(${integrationDailyCounters.errors})::int`,
    })
    .from(integrationDailyCounters)
    .where(
      and(
        eq(integrationDailyCounters.tenantId, tenantId),
        gte(integrationDailyCounters.day, dayBefore(now))
      )
    )
    .groupBy(integrationDailyCounters.connectionId)
  return new Map(
    rows.map(r => [r.connectionId, { calls: Number(r.calls), errors: Number(r.errors) }])
  )
}
