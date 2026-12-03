/**
 * `document.contextualize` (`knowledge-context` flag): write each passage's situating context and
 * re-embed it (`knowledge/documents/internal/contextualize.ts`). The message carries ids and the
 * content hash only.
 *
 * Outcomes: a gate (document gone, not indexed or changed since, flag off, no chat model, nothing
 * left to do) is logged and ACKED; the daily knowledge cap re-enqueues the message for the next
 * UTC day and acks this one; a provider or database failure THROWS and the consumer retries —
 * safe, because only passages still without a context are asked about again.
 */
import type { JobOf } from '@rocketflare/kit-contracts/registry/jobs'
import type { JobContext } from '@rocketflare/kit-core/jobs/internal/consumer'
import { noopTracer } from '@rocketflare/kit-core/observability/internal/tracer'
import { contextualizeDocument } from './internal/contextualize'

export async function handleDocumentContextualize(
  job: JobOf<'document.contextualize'>,
  ctx: JobContext
): Promise<void> {
  const report = await contextualizeDocument(ctx.db, ctx.config, ctx.platform, ctx, job.payload, {
    jobs: ctx.platform.jobs,
    tracer: ctx.tracer ?? noopTracer,
    logger: ctx.logger,
  })
  ctx.logger.info(
    {
      ...job.payload,
      status: report.status,
      reason: report.reason,
      pending: report.pending,
      written: report.written,
      empty: report.empty,
    },
    'document.contextualize'
  )
}
