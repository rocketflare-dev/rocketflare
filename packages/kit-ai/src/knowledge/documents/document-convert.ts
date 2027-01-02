/**
 * `document.convert`: an uploaded original in R2 → text (Workers AI `toMarkdown`, or a
 * UTF-8 decode for text types) → the same `indexDocument` every other path uses. The message
 * carries only ids; the row and the `files` row say where the bytes are. A permanent conversion
 * refusal (`ConversionFailedError`) marks the row `failed` and is ACKED — retrying a corrupt PDF
 * cannot help; a thrown binding or provider error marks it `failed` and throws so the consumer
 * retries with backoff. A vanished row is logged and acked. A missing `FILES` binding throws —
 * the consumer must not silently drop uploads.
 */
import type { JobOf } from '@rocketflare/kit-contracts/registry/jobs'
import type { JobContext } from '@rocketflare/kit-core/jobs/internal/consumer'
import { noopTracer } from '@rocketflare/kit-core/observability/internal/tracer'
import { withAgentTrace } from '@rocketflare/kit-core/observability/internal/tracing'
import { and, eq } from 'drizzle-orm'
import { documents } from '../../schema'
import { afterTextIndexed, convertAndIndexDocument } from './ingest'
import { ConversionFailedError } from './internal/convert'

export async function handleDocumentConvert(
  job: JobOf<'document.convert'>,
  ctx: JobContext
): Promise<void> {
  const { tenantId, documentId } = job.payload
  const row = await ctx.db.query.documents.findFirst({
    columns: { id: true },
    where: and(eq(documents.id, documentId), eq(documents.tenantId, tenantId)),
  })
  if (!row) {
    ctx.logger.warn({ tenantId, documentId }, 'document.convert: document no longer exists')
    return
  }
  const storage = ctx.platform.storage
  if (!storage) {
    throw new Error(
      'document.convert: FILES binding is not configured (add [[r2_buckets]] to both tomls)'
    )
  }
  try {
    // A `invoke_workflow document.convert` span, so each embeddings batch nests under something.
    const indexed = await withAgentTrace(
      'document.convert',
      {
        tracer: ctx.tracer ?? noopTracer,
        tenantId,
        kind: 'job',
        spanName: 'invoke_workflow document.convert',
        metadata: { documentId },
      },
      () =>
        convertAndIndexDocument(
          ctx.db,
          ctx.config,
          ctx.platform,
          storage,
          tenantId,
          documentId,
          ctx.logger
        )
    )
    ctx.logger.info(
      { tenantId, documentId, chunkCount: indexed.chunkCount, model: indexed.embeddingModel },
      'document.convert: indexed'
    )
    // Knowledge facts: a converted upload is always new text. Never throws.
    await afterTextIndexed(ctx.db, ctx.config, ctx.platform.jobs, ctx, indexed, ctx.logger)
  } catch (err) {
    if (err instanceof ConversionFailedError) {
      ctx.logger.warn({ tenantId, documentId, reason: err.message }, 'document.convert: failed')
      return
    }
    throw err
  }
}
