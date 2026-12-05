/**
 * The activity log's one insert, with the actor it was written as. Kit-internal: `recordActivity`
 * (`./activity.ts`, the form routes and plugins call) writes through it with no actor, and the
 * places that already hold one — the job consumer, an event delivery, a job's `startAgentRun` —
 * hand theirs, so system work is recorded as system work. `recordActivity` itself takes an actor
 * once the recorders are moved over.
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
