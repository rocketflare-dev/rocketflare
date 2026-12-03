/**
 * The jobs producer: `enqueueJob(platform.jobs, input)` stamps the envelope (`id`, `enqueuedAt`)
 * and sends it through the platform's producer, which validates it against the app's composed
 * envelope schema before anything reaches the queue (`ValidatedJobs`, `platform/validated-jobs.ts`)
 * and answers the envelope as parsed. Routes and services call this instead of doing the work
 * inline — "a route never runs long work; it enqueues".
 *
 * The queue is passed in (never read from a global) so the same service code runs from a route
 * (`platformOf(c).jobs`), a job (`ctx.platform.jobs`), a cron, a Workflow step or a test (the
 * neutral `RecordingJobsQueue`, or `testPlatform(env).jobs` over the binding fake). Each carries
 * the app's job contracts, so this module names no schema.
 */
import type { JobEnvelope, JobInput } from '@rocketflare/kit-contracts/registry/jobs'
import type { CoreConfig } from '../../config'
import type { ValidatedJobs } from '../../platform/types'
import { newId } from '../../crypto/internal/ids'

/**
 * The prefix of the jobs queue's NAME: `<APP_SLUG>-jobs`, the name both tomls give the queue
 * (`-staging` on staging, `-dlq` for the dead letters). Queue names are account-scoped, so each
 * environment needs its own; the consumer therefore matches `batch.queue` by PREFIX rather than
 * exact name, and no application code is environment-aware. The slug is the app's
 * (`src/brand.ts`): rename the queue in BOTH tomls when it changes.
 */
export function jobsQueuePrefix(cfg: Pick<CoreConfig, 'APP_SLUG'>): string {
  return `${cfg.APP_SLUG}-jobs`
}

/** `true` for every environment's jobs queue (`<slug>-jobs`, `<slug>-jobs-staging`, …). */
export function isJobsQueue(queueName: string, cfg: Pick<CoreConfig, 'APP_SLUG'>): boolean {
  return queueName.startsWith(jobsQueuePrefix(cfg))
}

/**
 * The transport's neutral shape (which the binding and `RecordingQueue` both satisfy), and the
 * producer callers hold: the transport with the app's job contracts.
 */
export type { JobsQueue, ValidatedJobs } from '../../platform/types'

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
export function requireJobsQueue(queue: ValidatedJobs | undefined | null): ValidatedJobs {
  if (!queue) throw new JobsQueueNotConfiguredError()
  return queue
}

/**
 * Stamp an input's envelope: a fresh `id` and `enqueuedAt`, and no `attempt` (a producer's own
 * re-enqueue count is never taken from an input) and no `actor` (who enqueued it is stamped by the
 * context's producer, `platformActingAs` in `./job-actor.ts`, never taken from an input). It does
 * NOT validate: the platform's producer parses every envelope it sends. Pure; exported so a test
 * can build a consumer's message.
 */
export function buildJobEnvelope(input: JobInput): JobEnvelope {
  const job = {
    ...input,
    id: newId(),
    enqueuedAt: new Date().toISOString(),
  } as JobEnvelope & { attempt?: number }
  delete job.attempt
  delete job.actor
  return job
}

export async function enqueueJob(
  queue: ValidatedJobs | undefined | null,
  input: JobInput,
  options: EnqueueOptions = {}
): Promise<JobEnvelope> {
  const target = requireJobsQueue(queue)
  return target.send(
    buildJobEnvelope(input),
    options.delaySeconds ? { delaySeconds: options.delaySeconds } : undefined
  )
}

/** Validated whole before any is sent; sent in the transport's batch size by the producer. */
export async function enqueueJobs(
  queue: ValidatedJobs | undefined | null,
  inputs: readonly JobInput[],
  options: EnqueueOptions = {}
): Promise<JobEnvelope[]> {
  const target = requireJobsQueue(queue)
  if (inputs.length === 0) return []
  return target.sendBatch(
    inputs.map(input => ({
      body: buildJobEnvelope(input),
      ...(options.delaySeconds ? { delaySeconds: options.delaySeconds } : {}),
    }))
  )
}
