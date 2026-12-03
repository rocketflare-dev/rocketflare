/**
 * `knowledge.extract` (D43): read typed facts out of one indexed document
 * (`services/knowledge/extract.ts` — the gates, sections, the model call per section, the verifier,
 * resolution and state). The message carries ids and the content hash only.
 *
 * Outcomes: a gate (document gone or changed again, flag off, no entity types, no chat model) is
 * logged and ACKED — nothing a retry could change; the daily cap re-enqueues the same message for
 * the next UTC day and acks this one; a provider or database failure THROWS and the consumer
 * retries — safe, because every attempt starts by deleting the facts the document's last attempt
 * wrote. The work is one `invoke_workflow knowledge.extract` trace with a span per section. A run that wrote or
 * removed facts nudges `entity.changed { entity: 'knowledge' }` tenant-wide, so the review badge,
 * the list and an open entity page refetch.
 */
import type { JobOf } from '@rocketflare/kit-contracts/registry/jobs'
import type { JobContext } from '@rocketflare/kit-core/jobs/internal/consumer'
import { noopTracer } from '@rocketflare/kit-core/observability/internal/tracer'
import { collectingRealtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import { extractDocumentFacts } from './internal/extract'

export async function handleKnowledgeExtract(
  job: JobOf<'knowledge.extract'>,
  ctx: JobContext
): Promise<void> {
  // A job has no `waitUntil`: the nudge is collected and sent before the handler returns.
  const realtime = collectingRealtime(ctx.platform.realtime)
  const report = await extractDocumentFacts(ctx.db, ctx.config, ctx.platform, ctx, job.payload, {
    jobs: ctx.platform.jobs,
    tracer: ctx.tracer ?? noopTracer,
    logger: ctx.logger,
    realtime,
  })
  await realtime.flush()
  if (report.status !== 'extracted') {
    ctx.logger.info(
      { ...job.payload, status: report.status, reason: report.reason },
      'knowledge.extract: nothing extracted'
    )
  }
}
