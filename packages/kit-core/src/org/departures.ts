/**
 * Departures (`tenant_departures`): written in the transaction of every act that ends a person's
 * membership of an organisation, and read by sign-in. A `support` row is the platform's, never a
 * membership the organisation granted, so its end writes none. Private to kit-core.
 */
import { and, eq, sql } from 'drizzle-orm'
import { activityEvents } from '../activity/internal/tables/activity-events'
import type { KitDatabase } from '../db/client'
import { type DepartureKind, tenantDepartures } from './tables/tenant-departures'

/** Record (or rewrite) that `userId`'s membership of `tenantId` ended, and how. */
export async function recordDeparture(
  tx: KitDatabase,
  input: { tenantId: string; userId: string; how: DepartureKind }
): Promise<void> {
  const now = new Date()
  await tx
    .insert(tenantDepartures)
    .values({ tenantId: input.tenantId, userId: input.userId, how: input.how, departedAt: now })
    .onConflictDoUpdate({
      target: [tenantDepartures.tenantId, tenantDepartures.userId],
      set: { how: input.how, departedAt: now, updatedAt: sql`now()` },
    })
}

/** Whether `userId` was ever removed from, or left, `tenantId`. */
export async function hasDeparted(
  db: KitDatabase,
  tenantId: string,
  userId: string
): Promise<boolean> {
  const [row] = await db
    .select({ userId: tenantDepartures.userId })
    .from(tenantDepartures)
    .where(and(eq(tenantDepartures.tenantId, tenantId), eq(tenantDepartures.userId, userId)))
    .limit(1)
  return row !== undefined
}

/**
 * Whether the organisation's activity log holds any `TenantMember` row about `userId`: a check for
 * people who left or were removed before departures were recorded, which an app that skipped the
 * backfill has no departure for. An extra refusal only: no history never admits anyone by itself,
 * and `tenant_departures` stays the durable record, so pruning the log lets in nobody who left
 * since.
 */
export async function hadMembershipHistory(
  db: KitDatabase,
  tenantId: string,
  userId: string
): Promise<boolean> {
  const [row] = await db
    .select({ id: activityEvents.id })
    .from(activityEvents)
    .where(
      and(
        eq(activityEvents.tenantId, tenantId),
        eq(activityEvents.subjectType, 'TenantMember'),
        eq(activityEvents.subjectId, userId)
      )
    )
    .limit(1)
  return row !== undefined
}

/** Whether `userId` may not join `tenantId` by signing in: a departure, or history from before them. */
export async function barredFromRejoining(
  db: KitDatabase,
  tenantId: string,
  userId: string
): Promise<boolean> {
  if (await hasDeparted(db, tenantId, userId)) return true
  return hadMembershipHistory(db, tenantId, userId)
}
