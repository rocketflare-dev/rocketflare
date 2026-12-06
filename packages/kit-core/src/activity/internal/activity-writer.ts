/**
 * The activity log's one insert, with the actor it was written as. Kit-internal:
 * `recordActivityAs` (`../activity.ts`, the form routes and plugins call) writes through it, and
 * so do the places that hold an actor of their own (the job consumer, an event delivery, a job's
 * `startAgentRun`), so system work is recorded as system work.
 */
import type { KitDatabase } from '../../db/client'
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
