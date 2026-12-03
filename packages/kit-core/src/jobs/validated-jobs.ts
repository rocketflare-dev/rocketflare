/**
 * The jobs capability with the app's contracts: `jobsWithContracts(queue, contracts.jobs)` wraps a
 * runtime's transport so every message is parsed against the COMPOSED envelope schema before any
 * of it is sent, and `platformWithContracts(platform, contracts)` gives a runtime's platform that
 * producer. The app applies it where it builds its platform (`kit.platform`), and so does the test
 * kit, so every `platform.jobs` a caller holds validates, and no enqueue call site names a schema.
 *
 * Kit-core, platform-neutral: no runtime type, no app import; the contracts arrive as arguments.
 */
import type { KitContractsSlice } from '@rocketflare/kit-contracts/registry/contracts'
import type { JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import type {
  JobContracts,
  JobSendOptions,
  JobSendRequest,
  JobsQueue,
  Platform,
  ValidatedJobs,
} from '../platform/types'

/** Queues accept at most 100 messages per `sendBatch`. */
export const SEND_BATCH_LIMIT = 100

/** True for a producer that already validates against these contracts. */
function validatesWith(queue: JobsQueue, contracts: JobContracts): queue is ValidatedJobs {
  return (queue as Partial<ValidatedJobs>).contracts === contracts
}

/**
 * `queue` with the app's job contracts. A send parses its envelope (a `ZodError` rejects the call
 * and nothing is sent) and forwards the PARSED value; a batch parses every message first, then
 * hands the transport chunks of at most {@link SEND_BATCH_LIMIT}, each message keeping its own
 * delay. A queue that already validates against the same contracts is returned as it is, so
 * nothing is parsed twice.
 */
export function jobsWithContracts(queue: JobsQueue, contracts: JobContracts): ValidatedJobs {
  if (validatesWith(queue, contracts)) return queue
  const parse = (body: JobEnvelope): JobEnvelope => contracts.jobEnvelopeSchema.parse(body)
  return {
    contracts,
    async send(body: JobEnvelope, options?: JobSendOptions): Promise<JobEnvelope> {
      const job = parse(body)
      await queue.send(job, options)
      return job
    },
    async sendBatch(
      messages: Iterable<JobSendRequest>,
      options?: JobSendOptions
    ): Promise<JobEnvelope[]> {
      const parsed = [...messages].map(message => ({ ...message, body: parse(message.body) }))
      for (let i = 0; i < parsed.length; i += SEND_BATCH_LIMIT) {
        await queue.sendBatch(parsed.slice(i, i + SEND_BATCH_LIMIT), options)
      }
      return parsed.map(message => message.body)
    },
  }
}

/**
 * A runtime's platform (its `jobs` the raw transport, or `null` without one) with the app's job
 * contracts on `jobs`. Every other member is the platform's own.
 */
export function platformWithContracts(
  platform: Platform<JobsQueue>,
  contracts: KitContractsSlice<'jobs'>
): Platform {
  return {
    ...platform,
    jobs: platform.jobs ? jobsWithContracts(platform.jobs, contracts.jobs) : null,
  }
}
