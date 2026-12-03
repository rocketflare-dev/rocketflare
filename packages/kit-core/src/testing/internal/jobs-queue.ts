/**
 * A neutral jobs producer (`ValidatedJobs`, `src/platform/types.ts`) that records what it was asked
 * to send — the fake for tests of platform-neutral code, which never needs a Queues binding to see
 * an enqueue. It validates exactly as the platform's producer does (`jobsWithContracts` over a
 * recorder), so a bad envelope is refused here too and nothing is recorded. `sent` holds every
 * message in call order, a `sendBatch` flattened into it with each message's own delay, each body
 * a copy taken at the send as a queue serialises it; `jobs` is just the envelopes. `deliver()`
 * hands what was sent to a consumer as a `JobBatch`. The rules it shares with every runtime's
 * producer are the platform conformance suite's (`@testkit/conformance/platform/jobs`).
 *
 * The job contracts are the constructor's: the app's `contracts.jobs`, or a function answering
 * them, read at the first send. The test kit's `RecordingJobsQueue` (`@testkit/unit`) supplies the
 * app's own.
 */
import type { JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import type {
  JobBatch,
  JobContracts,
  JobMessage,
  JobSendOptions,
  JobSendRequest,
  JobsQueue,
  ValidatedJobs,
} from '../../platform/types'
import { jobsWithContracts } from '../../jobs/validated-jobs'

export interface RecordedJob {
  body: JobEnvelope
  delaySeconds?: number
}

/** How a consumer settled one delivered message. */
export type DeliveryOutcome = { kind: 'ack' } | { kind: 'retry'; delaySeconds?: number }

/** A batch handed to a consumer, and how the consumer settled each message (by message id). */
export interface RecordedDelivery<Batch = JobBatch> {
  readonly batch: Batch
  readonly outcomes: ReadonlyMap<string, DeliveryOutcome>
}

/**
 * `messages` as one first delivery: each a `{ id, body, attempts: 1, ack, retry }` whose `ack` and
 * `retry` write `outcomes`. Shared with the Cloudflare queue fake, which wraps the same messages in
 * the binding's shape.
 */
export function recordDelivery<M extends JobMessage>(
  bodies: readonly unknown[],
  wrap: (message: JobMessage) => M = message => message as M
): { messages: M[]; outcomes: Map<string, DeliveryOutcome> } {
  const outcomes = new Map<string, DeliveryOutcome>()
  const messages = bodies.map(body => {
    const id = crypto.randomUUID()
    return wrap({
      id,
      body,
      attempts: 1,
      ack: () => void outcomes.set(id, { kind: 'ack' }),
      retry: options =>
        void outcomes.set(
          id,
          options?.delaySeconds === undefined
            ? { kind: 'retry' }
            : { kind: 'retry', delaySeconds: options.delaySeconds }
        ),
    })
  })
  return { messages, outcomes }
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

  /**
   * Everything sent so far, delivered once to a consumer as a `JobBatch` (`queue` names it): hand
   * `batch` to the consumer, then read how it settled each message from `outcomes`. Nothing is
   * taken off `sent`.
   */
  deliver(queue = 'jobs'): RecordedDelivery {
    const { messages, outcomes } = recordDelivery(this.sent.map(m => structuredClone(m.body)))
    const batch: JobBatch = {
      queue,
      messages,
      ackAll: () => {
        for (const message of messages) message.ack()
      },
    }
    return { batch, outcomes }
  }

  clear(): void {
    this.sent.length = 0
  }
}

/** A message as a queue holds it: serialised at the send, so the sender's object stays its own. */
function record(body: JobEnvelope, delaySeconds: number | undefined): RecordedJob {
  const copy = structuredClone(body)
  return delaySeconds === undefined ? { body: copy } : { body: copy, delaySeconds }
}
