/**
 * A neutral `JobsQueue` (`src/platform/types.ts`) that records what it was asked to send — the fake
 * for tests of platform-neutral code, which never needs a Queues binding to see an enqueue.
 * `sent` holds every message in call order, a `sendBatch` flattened into it with each message's
 * own delay; `jobs` is just the envelopes.
 */
import type { JobEnvelope } from '@rocketflare/shared/jobs'
import type { JobSendOptions, JobSendRequest, JobsQueue } from '@/platform/types'

export interface RecordedJob {
  body: JobEnvelope
  delaySeconds?: number
}

export class RecordingJobsQueue implements JobsQueue {
  readonly sent: RecordedJob[] = []

  get jobs(): JobEnvelope[] {
    return this.sent.map(m => m.body)
  }

  async send(body: JobEnvelope, options?: JobSendOptions): Promise<void> {
    this.sent.push(record(body, options?.delaySeconds))
  }

  async sendBatch(messages: Iterable<JobSendRequest>, options?: JobSendOptions): Promise<void> {
    for (const m of messages)
      this.sent.push(record(m.body, m.delaySeconds ?? options?.delaySeconds))
  }

  clear(): void {
    this.sent.length = 0
  }
}

function record(body: JobEnvelope, delaySeconds: number | undefined): RecordedJob {
  return delaySeconds === undefined ? { body } : { body, delaySeconds }
}
