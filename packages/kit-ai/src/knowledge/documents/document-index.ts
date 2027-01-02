/**
 * `document.index`: index a `documents` row too large to embed inline at ingest. The
 * same `indexDocument` the route path uses — it re-reads the text from the row, so the message
 * carries only ids. A provider failure marks the row `failed` and throws, so the consumer retries
 * with backoff; a missing row (deleted meanwhile) is logged and acked. Once indexed, it enqueues
 * `knowledge.extract` (when the tenant has it) unless `skipExtraction` says the text is unchanged.
 */
import type { JobOf } from '@rocketflare/kit-contracts/registry/jobs'
import type { JobContext } from '@rocketflare/kit-core/jobs/internal/consumer'
import { noopTracer } from '@rocketflare/kit-core/observability/internal/tracer'
import { withAgentTrace } from '@rocketflare/kit-core/observability/internal/tracing'
import { and, eq } from 'drizzle-orm'
import { documents } from '../../schema'
import { afterTextIndexed, indexDocument } from './ingest'

export async function handleDocumentIndex(
  job: JobOf<'document.index'>,
  ctx: JobContext
): Promise<void> {
  const { tenantId, documentId } = job.payload
  const row = await ctx.db.query.documents.findFirst({
    columns: { id: true },
    where: and(eq(documents.id, documentId), eq(documents.tenantId, tenantId)),
  })
  if (!row) {
    ctx.logger.warn({ tenantId, documentId }, 'document.index: document no longer exists')
    return
  }
  // A `invoke_workflow document.index` span, so each embeddings batch nests under something.
  const indexed = await withAgentTrace(
    'document.index',
    {
      tracer: ctx.tracer ?? noopTracer,
      tenantId,
      kind: 'job',
      spanName: 'invoke_workflow document.index',
      metadata: { documentId },
    },
    () =>
      indexDocument(ctx.db, ctx.config, ctx.platform, tenantId, documentId, { logger: ctx.logger })
  )
  ctx.logger.info(
    { tenantId, documentId, chunkCount: indexed.chunkCount, model: indexed.embeddingModel },
    'document.index: indexed'
  )
  // Knowledge facts: the text is new (a large ingest, a retried failure) unless the producer
  // said it only re-embedded. Never throws; the index stands either way.
  if (!job.payload.skipExtraction) {
    await afterTextIndexed(ctx.db, ctx.config, ctx.platform.jobs, ctx, indexed, ctx.logger)
  }
}
