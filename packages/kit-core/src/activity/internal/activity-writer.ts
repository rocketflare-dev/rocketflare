/**
 * The activity log's one insert, with the actor it was written as. Kit-internal:
 * `recordActivityAs` (`../activity.ts`, the form routes and plugins call) writes through it, and
 * so do the places that hold an actor of their own (the job consumer, an event delivery, a job's
 * `startAgentRun`), so system work is recorded as system work.
 */
import { inArray } from 'drizzle-orm'
import { asDatabaseOwner, type KitDatabase } from '../../db/client'
import { users } from '../../identity/tables/users'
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
