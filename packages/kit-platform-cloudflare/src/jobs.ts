/**
 * `JobsQueue` over the `JOBS_QUEUE` Queues producer binding. The binding already has the neutral
 * shape (`send(body, { delaySeconds })`, `sendBatch([{ body, delaySeconds }])`), so the member IS
 * the binding: nothing is wrapped, and a test's `RecordingQueue` behind the binding is the queue
 * every caller sends to. The only file that reads `JOBS_QUEUE` for the kit; kit code holds a
 * `JobsQueue` (`platform.jobs`) and never sees the binding.
 */
import type { JobsQueue } from '@rocketflare/kit-core/platform/types'

/** The producer binding as this file uses it. */
export interface JobsBindings {
  JOBS_QUEUE?: Queue
}

/**
 * The queue, or `null` without the binding (tests, a toml without `[[queues.producers]]`): each
 * caller then does what it always did — `requireJobsQueue` throws `JobsQueueNotConfiguredError`,
 * the best-effort enqueues log and carry on.
 */
export function cloudflareJobs(env: JobsBindings): JobsQueue | null {
  return env.JOBS_QUEUE ?? null
}
