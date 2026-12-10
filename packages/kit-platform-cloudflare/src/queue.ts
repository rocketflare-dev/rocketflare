/**
 * The Worker's `queue` entry: `queueHandler(host)` turns Cloudflare's `MessageBatch` into the
 * neutral `JobBatch` and hands it to kit-core's `processJobsBatch`, with the config and platform the
 * app's host builds ONCE for the batch (every job of the batch shares that platform) and the host's
 * database opener (one handle per message). A queue consumer has no `waitUntil`: every job awaits
 * its work, so each handle closes after it without the tracker the cron and email entries use.
 * With the relay configured (`./dispatch.ts`) each message runs in the Worker's own placed `fetch`
 * instead, and this invocation only applies the verdicts.
 *
 * One `queue` export serves every queue bound to the Worker, so it routes on `batch.queue`. The
 * jobs queue is matched by PREFIX (`isJobsQueue`, `<APP_SLUG>-jobs`) because the NAME differs per
 * environment (`<slug>-jobs` / `<slug>-jobs-staging` — queue names are account-scoped) while the
 * binding and the code are identical. Any other queue is logged and acked so an accidentally bound
 * queue cannot retry forever. Config is validated like `fetch`: invalid config throws, and the
 * platform retries the whole batch.
 */
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import { processJobsBatch } from '@rocketflare/kit-core/jobs/internal/consumer'
import { isJobsQueue } from '@rocketflare/kit-core/jobs/internal/producer'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import type { CoreHost, EnvHost } from '@rocketflare/kit-core/platform/host'
import type { JobBatch, JobMessage } from '@rocketflare/kit-core/platform/types'

/** One Cloudflare message as a `JobMessage`: the same id, body, attempts, ack and retry. */
function jobMessageOf(message: Message<unknown>): JobMessage {
  return {
    id: message.id,
    body: message.body,
    attempts: message.attempts,
    ack: () => message.ack(),
    retry: options => message.retry(options),
  }
}

/** A Cloudflare batch as a `JobBatch`. `ackAll` is the batch's own. */
export function jobBatchOf(batch: MessageBatch<unknown>): JobBatch {
  return {
    queue: batch.queue,
    messages: batch.messages.map(jobMessageOf),
    ackAll: () => batch.ackAll(),
  }
}

/** The Worker's `queue` handler for the app's host (`worker.ts`). */
export function queueHandler<E extends RegisteredBindings>(host: CoreHost & EnvHost<E>) {
  return async (batch: MessageBatch<unknown>, env: E, _ctx: ExecutionContext): Promise<void> => {
    const config = host.config(env)
    const platform = host.platform(env, config)
    const logger = loggerFor(config, { handler: 'queue', queue: batch.queue }, platform.telemetry)

    if (isJobsQueue(batch.queue, config)) {
      logger.info({ messages: batch.messages.length }, 'queue: processing jobs batch')
      return processJobsBatch(jobBatchOf(batch), {
        env,
        config,
        logger,
        platform,
        units: host.units,
        contracts: host.contracts,
        createDb: () => host.database(env, config),
      })
    }

    logger.warn(
      { messages: batch.messages.length },
      'queue: no consumer registered for this queue; acknowledging batch'
    )
    batch.ackAll()
  }
}
