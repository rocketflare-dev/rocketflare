/**
 * The jobs producer: `enqueueJob(platform.jobs, input)` validates the input against
 * `jobInputSchema`, stamps the envelope (`id`, `enqueuedAt`) and sends. Routes and services call
 * this instead of doing the work inline — "a route never runs long work; it enqueues".
 *
 * The queue is passed in (never read from a global) so the same service code runs from a route
 * (`platformOf(c).jobs`), a job (`ctx.platform.jobs`), a cron, a Workflow step or a test (the
 * neutral `RecordingJobsQueue`, or `testPlatform(env).jobs` over the binding fake).
 */
import {
  type JobEnvelope,
  type JobInput,
  jobEnvelopeSchema,
  jobInputSchema,
} from '@rocketflare/shared/jobs'
import type { JobsQueue } from '../../platform/types'
import { newId } from '../utils/core/ids'

/**
 * The queue NAME prefix both tomls use (`rocketflare-jobs` in production, `-staging` on staging).
 * Queue names are account-scoped, so each environment needs its own; the consumer therefore matches
 * `batch.queue` by PREFIX rather than exact name and no application code is environment-aware.
 * ADAPTING: rename the queue in BOTH tomls and change this one constant.
 */
export const JOBS_QUEUE_NAME_PREFIX = 'rocketflare-jobs'

/** `true` for every environment's jobs queue (`rocketflare-jobs`, `rocketflare-jobs-staging`, …). */
export function isJobsQueue(queueName: string): boolean {
  return queueName.startsWith(JOBS_QUEUE_NAME_PREFIX)
}

/** The producer: the platform's neutral shape, which the binding and `RecordingQueue` both satisfy. */
export type { JobsQueue } from '../../platform/types'

export interface EnqueueOptions {
  /** Deliver no earlier than this many seconds from now (0–43200). Delays, does not dedupe. */
  delaySeconds?: number
}

/** Thrown when a code path needs the queue and the binding is missing from the toml. */
export class JobsQueueNotConfiguredError extends Error {
  constructor() {
    super(
      'JOBS_QUEUE binding is not configured: add [[queues.producers]] binding = "JOBS_QUEUE" to apps/web/wrangler*.toml and run `pnpm types`'
    )
    this.name = 'JobsQueueNotConfiguredError'
  }
}

/** The binding or a clear configuration error — never a silent no-op. */
export function requireJobsQueue(queue: JobsQueue | undefined | null): JobsQueue {
  if (!queue) throw new JobsQueueNotConfiguredError()
  return queue
}

/** Validate an input and stamp the envelope. Pure; exported so tests can assert the shape. */
export function buildJobEnvelope(input: JobInput): JobEnvelope {
  const parsed = jobInputSchema.parse(input)
  return jobEnvelopeSchema.parse({
    ...parsed,
    id: newId(),
    enqueuedAt: new Date().toISOString(),
  })
}

export async function enqueueJob(
  queue: JobsQueue | undefined | null,
  input: JobInput,
  options: EnqueueOptions = {}
): Promise<JobEnvelope> {
  const target = requireJobsQueue(queue)
  const job = buildJobEnvelope(input)
  await target.send(job, options.delaySeconds ? { delaySeconds: options.delaySeconds } : undefined)
  return job
}

/** Queues accept at most 100 messages per `sendBatch`. */
const SEND_BATCH_LIMIT = 100

export async function enqueueJobs(
  queue: JobsQueue | undefined | null,
  inputs: readonly JobInput[],
  options: EnqueueOptions = {}
): Promise<JobEnvelope[]> {
  const target = requireJobsQueue(queue)
  const jobs = inputs.map(buildJobEnvelope)
  for (let i = 0; i < jobs.length; i += SEND_BATCH_LIMIT) {
    await target.sendBatch(
      jobs.slice(i, i + SEND_BATCH_LIMIT).map(body => ({
        body,
        ...(options.delaySeconds ? { delaySeconds: options.delaySeconds } : {}),
      }))
    )
  }
  return jobs
}
