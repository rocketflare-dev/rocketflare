/**
 * The jobs conformance suite (`@testkit/conformance/platform/jobs`) over the kit's two
 * implementations: the Cloudflare one — the `JOBS_QUEUE` binding with the given contracts on it,
 * as the app builds `platform.jobs`, its consumer side the queue entry's `jobBatchOf` over the
 * binding fake's delivery — and the in-memory recorder the test kit hands tests
 * (`RecordingJobsQueue`). Another runtime runs the same suite with its own implementation.
 */

import { platformWithContracts } from '@rocketflare/kit-core/jobs/validated-jobs'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import { jobBatchOf } from '@rocketflare/kit-platform-cloudflare/queue'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { RecordingJobsQueue } from '@rocketflare/kit-testkit/fixtures/platform'
import { describeJobs, type JobsImplementation } from '@testkit/conformance/platform/jobs'
import { loadConfig } from '@/config'

const cloudflare: JobsImplementation = {
  name: 'Cloudflare Queues',
  create(contracts) {
    const env = createTestEnv()
    const platform = platformWithContracts(cloudflarePlatform(env, loadConfig(env)), {
      units: [],
      jobs: contracts,
    } as never)
    const queue = stubs(env).queue
    return {
      jobs: platform.jobs as NonNullable<typeof platform.jobs>,
      queued: () =>
        queue.messages.map(m => ({
          body: m.body,
          delaySeconds: (m.options as { delaySeconds?: number } | undefined)?.delaySeconds ?? 0,
        })),
      deliver() {
        const { batch, outcomes } = queue.deliver('rocketflare-jobs')
        return { batch: jobBatchOf(batch), outcome: id => outcomes.get(id) }
      },
    }
  },
}

const memory: JobsImplementation = {
  name: 'in-memory recorder',
  create(contracts) {
    const jobs = new RecordingJobsQueue(contracts)
    return {
      jobs,
      queued: () => jobs.sent.map(m => ({ body: m.body, delaySeconds: m.delaySeconds ?? 0 })),
      deliver() {
        const { batch, outcomes } = jobs.deliver()
        return { batch, outcome: id => outcomes.get(id) }
      },
    }
  },
}

describeJobs(cloudflare)
describeJobs(memory)
