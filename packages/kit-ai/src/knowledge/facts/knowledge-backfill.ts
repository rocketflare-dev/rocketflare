/**
 * `knowledge.backfill`: queue a `knowledge.extract` for each stored document an admin asked to have
 * read (Settings → Facts), a page a message. The documents were claimed by the request
 * (`./unread.ts`); `after` is the cursor. A repeated message queues a page twice, and the extraction
 * then skips what was read meanwhile (`unreadOnly`).
 */
import type { JobOf } from '@rocketflare/kit-contracts/registry/jobs'
import type { JobContext } from '@rocketflare/kit-core/jobs/internal/consumer'
import { enqueueJob, enqueueJobs } from '@rocketflare/kit-core/jobs/internal/producer'
import { claimedDocuments } from './unread'

export const BACKFILL_PAGE = 100

export async function handleKnowledgeBackfill(
  job: JobOf<'knowledge.backfill'>,
  ctx: Pick<JobContext, 'db' | 'platform' | 'logger'>
): Promise<void> {
  const { tenantId, after } = job.payload
  const { jobs } = ctx.platform
  const page = await claimedDocuments(ctx.db, tenantId, after, BACKFILL_PAGE)
  await enqueueJobs(
    jobs,
    page.map(doc => ({
      type: 'knowledge.extract' as const,
      payload: {
        tenantId,
        documentId: doc.id,
        contentHash: doc.contentHash ?? undefined,
        unreadOnly: true,
      },
    }))
  )
  const last = page.at(-1)
  if (last && page.length === BACKFILL_PAGE) {
    await enqueueJob(jobs, { type: 'knowledge.backfill', payload: { tenantId, after: last.id } })
  }
  ctx.logger.info({ tenantId, queued: page.length }, 'knowledge.backfill')
}
