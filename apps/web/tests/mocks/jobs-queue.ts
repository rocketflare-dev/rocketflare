/**
 * A neutral jobs producer (`ValidatedJobs`, `src/platform/types.ts`) that records what it was asked
 * to send — the fake for tests of platform-neutral code, which never needs a Queues binding to see
 * an enqueue. It validates exactly as the platform's producer does (`jobsWithContracts` over a
 * recorder), so a bad envelope is refused here too and nothing is recorded. `sent` holds every
 * message in call order, a `sendBatch` flattened into it with each message's own delay; `jobs` is
 * just the envelopes.
 *
 * The job contracts are the constructor's: the app's `contracts.jobs`, or a function answering
 * them, read at the first send. The test kit's `RecordingJobsQueue` (`@testkit/unit`) supplies the
 * app's own.
 */
import type { JobEnvelope } from '@rocketflare/shared/kit/jobs'
import type {
  JobContracts,
  JobSendOptions,
  JobSendRequest,
  JobsQueue,
  ValidatedJobs,
} from '@/platform/types'
import { jobsWithContracts } from '@/platform/validated-jobs'

export interface RecordedJob {
  body: JobEnvelope
  delaySeconds?: number
}

export class RecordingJobsQueue implements ValidatedJobs {
  readonly sent: RecordedJob[] = []
  readonly #contracts: JobContracts | (() => JobContracts)
  readonly #transport: JobsQueue = {
    send: async (body, options) => {
      this.sent.push(record(body, options?.delaySeconds))
    },
    sendBatch: async (messages, options) => {
      for (const m of messages)
        this.sent.push(record(m.body, m.delaySeconds ?? options?.delaySeconds))
    },
  }

  constructor(contracts: JobContracts | (() => JobContracts)) {
    this.#contracts = contracts
  }

  get contracts(): JobContracts {
    return typeof this.#contracts === 'function' ? this.#contracts() : this.#contracts
  }

  get jobs(): JobEnvelope[] {
    return this.sent.map(m => m.body)
  }

  send(body: JobEnvelope, options?: JobSendOptions): Promise<JobEnvelope> {
    return jobsWithContracts(this.#transport, this.contracts).send(body, options)
  }

  sendBatch(messages: Iterable<JobSendRequest>, options?: JobSendOptions): Promise<JobEnvelope[]> {
    return jobsWithContracts(this.#transport, this.contracts).sendBatch(messages, options)
  }

  clear(): void {
    this.sent.length = 0
  }
}

function record(body: JobEnvelope, delaySeconds: number | undefined): RecordedJob {
  return delaySeconds === undefined ? { body } : { body, delaySeconds }
}
