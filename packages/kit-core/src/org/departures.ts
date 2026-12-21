/**
 * Departures (`tenant_departures`): written in the transaction of every act that ends a person's
 * membership of an organisation, and read by sign-in. A `support` row is the platform's, never a
 * membership the organisation granted, so its end writes none. Private to kit-core.
 */
import { and, eq, sql } from 'drizzle-orm'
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
