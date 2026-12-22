/**
 * `integrations.inbox`: one received webhook delivery (`integration_inbox`), enqueued by the
 * receiving route (`./webhooks-receive.ts`) with ids only.
 *
 * Turning the delivery into its events (`toEvents`, then each event emitted with the delivery as
 * its idempotency key, the row's status and event ids) is not built yet: until it is, the job is
 * acknowledged and the row stays `received`, kept for the retention period like any delivery.
 */
import type { JobHandler } from '@rocketflare/kit-core/jobs/internal/consumer'

export const handleIntegrationsInbox: JobHandler<'integrations.inbox'> = async (job, ctx) => {
  ctx.logger.info(
    { tenantId: job.payload.tenantId, inboxId: job.payload.inboxId },
    'integrations.inbox: delivery left received; events are not emitted yet'
  )
}
