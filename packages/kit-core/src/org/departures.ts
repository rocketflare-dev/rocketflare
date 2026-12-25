/**
 * Departures (`tenant_departures`): written in the transaction of every act that ends a person's
 * membership of an organisation, and read by sign-in. A `support` row is the platform's, never a
 * membership the organisation granted, so its end writes none. Private to kit-core.
 */
import { and, asc, eq, isNotNull, max, sql } from 'drizzle-orm'
import { activityEvents } from '../activity/internal/tables/activity-events'
import type { KitDatabase } from '../db/client'
import { erasedDepartureAt } from '../identity/erased-departures'
import type { KeyringConfig } from '../identity/providers/internal/keyring'
import { type DepartureKind, tenantDepartures } from './tables/tenant-departures'
import { tenants } from './tables/tenants'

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

/** One organisation the person has left, and when. */
export interface Departure {
  tenantId: string
  departedAt: Date
}

/** Every departure of the person's, by organisation. The owner's handle: it asks every one. */
export function departuresOf(db: KitDatabase, userId: string): Promise<Departure[]> {
  return db
    .select({ tenantId: tenantDepartures.tenantId, departedAt: tenantDepartures.departedAt })
    .from(tenantDepartures)
    .where(eq(tenantDepartures.userId, userId))
    .orderBy(asc(tenantDepartures.tenantId))
}

/**
 * Every organisation whose log `hadMembershipHistory` would find the person in, with its last line
 * about them. The owner's handle. One index lookup per organisation: the log has none by person.
 */
export async function membershipHistoryOf(db: KitDatabase, userId: string): Promise<Departure[]> {
  const last = db
    .select({ at: max(activityEvents.createdAt).as('at') })
    .from(activityEvents)
    .where(
      and(
        eq(activityEvents.tenantId, tenants.id),
        eq(activityEvents.subjectType, 'TenantMember'),
        eq(activityEvents.subjectId, userId)
      )
    )
    .as('last')
  const found = await db
    .select({ tenantId: tenants.id, departedAt: last.at })
    .from(tenants)
    .innerJoinLateral(last, isNotNull(last.at))
  return found as Departure[]
}

/**
 * Whether the person may not join `tenantId` by themselves: a departure of theirs, history from before
 * departures were recorded, or a departure of an account since deleted that had this address. Asked of
 * an address with no account too (`id` absent): a deleted one may have been there.
 */
export async function barredFromRejoining(
  db: KitDatabase,
  config: KeyringConfig,
  tenantId: string,
  person: { id?: string; email: string }
): Promise<boolean> {
  if (person.id && (await hasDeparted(db, tenantId, person.id))) return true
  if (person.id && (await hadMembershipHistory(db, tenantId, person.id))) return true
  return (await erasedDepartureAt(db, config, tenantId, person.email)) !== null
}
