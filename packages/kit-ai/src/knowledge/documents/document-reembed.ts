/**
 * `document.reembed`: one bounded batch of a tenant's stale documents (`reembedBatch` in
 * `knowledge/documents/reindex.ts` — rules there), then the SAME payload is enqueued again while
 * any remain, so no single message outgrows a queue invocation. A message for a model the tenant no
 * longer resolves is acked: the chain for the new model, enqueued by the config change, owns the
 * work. A transient failure throws and the consumer retries; the old chunks stay searchable.
 */
import type { JobOf } from '@rocketflare/kit-contracts/registry/jobs'
import type { JobContext } from '@rocketflare/kit-core/jobs/internal/consumer'
import { noopTracer } from '@rocketflare/kit-core/observability/internal/tracer'
import { withAgentTrace } from '@rocketflare/kit-core/observability/internal/tracing'
import { enqueueReembed, type ReembedLimits, reembedBatch } from './reindex'

export async function handleDocumentReembed(
  job: JobOf<'document.reembed'>,
  ctx: JobContext,
  /** The consumer never passes it (the defaults); a test does, to prove the chain cheaply. */
  limits?: ReembedLimits
): Promise<void> {
  const { tenantId, model } = job.payload
  // A `invoke_workflow document.reembed` span, so each document's embeddings batches nest under something.
  const result = await withAgentTrace(
    'document.reembed',
    {
      tracer: ctx.tracer ?? noopTracer,
      tenantId,
      kind: 'job',
      spanName: 'invoke_workflow document.reembed',
      metadata: { model },
    },
    () => reembedBatch(ctx.db, ctx.config, ctx.platform, ctx.logger, tenantId, model, limits)
  )
  if (result.status === 'more') await enqueueReembed(ctx.platform.jobs, tenantId, model)
  ctx.logger.info({ tenantId, model, ...result }, 'document.reembed: batch done')
}
