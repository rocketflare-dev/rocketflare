/**
 * `document.convert`: an uploaded original in R2 → text (Workers AI `toMarkdown`, or a
 * UTF-8 decode for text types) → the same `indexDocument` every other path uses. The message
 * carries only ids; the row and the `files` row say where the bytes are. A permanent conversion
 * refusal (`ConversionFailedError`) marks the row `failed` and is ACKED — retrying a corrupt PDF
 * cannot help; a thrown binding or provider error marks it `failed` and throws so the consumer
 * retries with backoff. A vanished row is logged and acked. A missing `FILES` binding throws —
 * the consumer must not silently drop uploads.
 */
import type { JobOf } from '@rocketflare/shared/jobs'
import { and, eq } from 'drizzle-orm'
import { documents } from '../../../db/schema'
import { noopTracer } from '../../observability/tracer'
import { withAgentTrace } from '../../observability/tracing'
import { ConversionFailedError } from '../../services/ai/convert'
import { afterTextIndexed, convertAndIndexDocument } from '../../services/ai/ingest'
import { createR2Storage } from '../../services/storage'
import type { JobContext } from '../jobs'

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
  if (!ctx.env.FILES) {
    throw new Error(
      'document.convert: FILES binding is not configured (add [[r2_buckets]] to both tomls)'
    )
  }
  const storage = createR2Storage(ctx.env.FILES)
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
      () => convertAndIndexDocument(ctx.db, ctx.config, ctx.platform, storage, tenantId, documentId)
    )
    ctx.logger.info(
      { tenantId, documentId, chunkCount: indexed.chunkCount, model: indexed.embeddingModel },
      'document.convert: indexed'
    )
    // Knowledge facts (D43): a converted upload is always new text. Never throws.
    await afterTextIndexed(ctx.db, ctx.config, ctx.platform.jobs, indexed)
  } catch (err) {
    if (err instanceof ConversionFailedError) {
      ctx.logger.warn({ tenantId, documentId, reason: err.message }, 'document.convert: failed')
      return
    }
    throw err
  }
}
