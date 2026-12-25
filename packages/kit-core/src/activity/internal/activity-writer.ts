/**
 * The activity log's one insert, with the actor it was written as. Kit-internal:
 * `recordActivityAs` (`../activity.ts`, the form routes and plugins call) writes through it, and
 * so do the places that hold an actor of their own (the job consumer, an event delivery, a job's
 * `startAgentRun`), so system work is recorded as system work. And the log's one change to a row it
 * has written: `blankAddress`.
 */
import { and, eq, inArray, sql } from 'drizzle-orm'
import { asDatabaseOwner, type KitDatabase } from '../../db/client'
import { users } from '../../identity/tables/users'
import { PERSON_SUBJECTS } from '../../org/external-members'
import { type Actor, actorColumns } from '../../permissions/internal/actor'
import type { ActivityInput } from '../activity'
import { activityEvents } from './tables/activity-events'

/** Append one `activity_events` row, its actor columns from `actor` (null for none). */
export async function writeActivity(
  db: KitDatabase,
  input: ActivityInput,
  actor: Actor | null | undefined
): Promise<void> {
  await db.insert(activityEvents).values({
    tenantId: input.tenantId,
    userId: input.userId,
    type: input.type,
    subjectType: input.subjectType ?? null,
    subjectId: input.subjectId ?? null,
    metadata: input.metadata ?? {},
    ...actorColumns(actor),
  })
}

/**
 * Name and email of the people who acted on a tenant's rows but whom it cannot see: a platform
 * admin who never was a member. `userIds` come from rows already read under the tenant, so this
 * reads the two fields the log shows, and the flag that says whose they are (`namedTo`).
 */
export async function unseenActors(
  db: KitDatabase,
  userIds: readonly (string | null)[]
): Promise<Map<string, { name: string; email: string; isGlobalAdmin: boolean }>> {
  const ids = [...new Set(userIds.filter(id => id !== null))]
  if (ids.length === 0) return new Map()
  const rows = await asDatabaseOwner(db, everyone =>
    everyone
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        isGlobalAdmin: users.isGlobalAdmin,
      })
      .from(users)
      .where(inArray(users.id, ids))
  )
  return new Map(rows.map(({ id, ...person }) => [id, person]))
}

/** `value` with every string that is `address` null, however deep and in whatever case. */
function without(value: unknown, address: string): unknown {
  if (typeof value === 'string') return value.trim().toLowerCase() === address ? null : value
  if (Array.isArray(value)) return value.map(item => without(item, address))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, without(v, address)]))
}

/**
 * Forget `email` in the log of these organisations: each row stays, saying what happened, and the
 * address in its metadata is null, which the feed reads as "someone". Every type of row about a person
 * or an invitation, a plugin's included; those are found by index (`activity_events_subject_idx`), so
 * the rest of a long log is not read. In the transaction that deletes the account, on the owner's
 * handle.
 */
export async function blankAddress(
  tx: KitDatabase,
  { tenantIds, email }: { tenantIds: readonly string[]; email: string }
): Promise<void> {
  const address = email.toLowerCase()
  const rows = await tx
    .select({ id: activityEvents.id, metadata: activityEvents.metadata })
    .from(activityEvents)
    .where(
      and(
        inArray(activityEvents.tenantId, [...tenantIds]),
        inArray(activityEvents.subjectType, ['Invitation', ...PERSON_SUBJECTS]),
        sql`strpos(lower(${activityEvents.metadata}::text), ${address}) > 0`
      )
    )
  for (const { id, metadata } of rows) {
    const blanked = without(metadata, address) as typeof metadata
    await tx.update(activityEvents).set({ metadata: blanked }).where(eq(activityEvents.id, id))
  }
}
