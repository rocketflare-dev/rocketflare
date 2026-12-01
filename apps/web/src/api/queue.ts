/**
 * Queue consumer dispatcher: one `queue` export routing on `batch.queue`. The jobs queue is
 * matched by PREFIX (`isJobsQueue`) because the NAME differs per environment
 * (`rocketflare-jobs` / `rocketflare-jobs-staging` — queue names are account-scoped) while the
 * binding and the code are identical. Any other queue is logged and acked so an accidentally bound
 * queue cannot retry forever. Config is validated like `fetch`.
 *
 * The app's host (`src/host.ts`, passed by `worker.ts`) builds the batch's config and platform;
 * every job of the batch shares that platform (`JobContext.platform`).
 */
import { loadConfig } from '../config'
import type { EnvHost } from '../platform/host'
import { EMPTY_PLATFORM } from '../platform/types'
import { processJobsBatch } from './queues/jobs'
import { isJobsQueue } from './services/jobs'
import type { AppBindings } from './types'
import { loggerFor } from './utils/core/logger'

/** Without the app's host (a test driving the consumer directly): validated config, no platform. */
const BARE_HOST: EnvHost = { config: loadConfig, platform: () => EMPTY_PLATFORM }

export async function queue(
  batch: MessageBatch<unknown>,
  env: AppBindings,
  _ctx: ExecutionContext,
  host: EnvHost = BARE_HOST
): Promise<void> {
  const config = host.config(env)
  const logger = loggerFor(config, { handler: 'queue', queue: batch.queue })

  if (isJobsQueue(batch.queue)) {
    logger.info({ messages: batch.messages.length }, 'queue: processing jobs batch')
    return processJobsBatch(batch, { env, config, logger, platform: host.platform(env, config) })
  }

  logger.warn(
    { messages: batch.messages.length },
    'queue: no consumer registered for this queue; acknowledging batch'
  )
  batch.ackAll()
}
