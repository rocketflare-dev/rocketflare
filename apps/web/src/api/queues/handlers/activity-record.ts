/**
 * `activity.record`: append an `activity_events` row a hot path chose to offload rather
 * than insert inline. Same writer the routes use (`writeActivity`, under `recordActivity`), so the
 * row shape cannot drift; the row records the job's actor (none for an unstamped envelope).
 */
import type { JobOf } from '@rocketflare/shared/kit/jobs'
import { writeActivity } from '../../services/activity-writer'
import type { JobContext } from '../jobs'

export async function handleActivityRecord(
  job: JobOf<'activity.record'>,
  ctx: JobContext
): Promise<void> {
  const { tenantId, userId, type, subjectType, subjectId, metadata } = job.payload
  await writeActivity(
    ctx.db,
    {
      tenantId,
      userId: userId ?? null,
      type,
      subjectType,
      subjectId: subjectId ?? null,
      metadata,
    },
    ctx.actor
  )
  ctx.logger.info({ tenantId, type }, 'activity.record: recorded')
}
