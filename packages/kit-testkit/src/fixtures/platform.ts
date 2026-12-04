/**
 * The platform as the app builds it, over a test env's binding fakes: what a test hands a hand-built
 * `JobContext`, a run service or the jobs consumer. It is the app's own `kit.platform` (the test
 * kit receives the app through `./test-app.ts`), so its `jobs` validates every send against the
 * app's job contracts exactly as deployed, and still sends to `stubs(env).queue`; its `realtime`
 * sends to `stubs(env).hub`, its `rateLimiter` and `locks` write `stubs(env).kv` (`null` without
 * `RATE_LIMIT_KV`), its `runs` is `stubs(env).workflow`.
 *
 * Also the neutral recording producer with the app's job contracts, as `@testkit/unit` publishes
 * it: `new RecordingJobsQueue()`.
 */

import type { JobContracts, Platform, StorageService } from '@rocketflare/kit-core/platform/types'
import { RecordingJobsQueue as NeutralRecordingJobsQueue } from '@rocketflare/kit-core/testing/internal/jobs-queue'
import { cloudflareStorage } from '@rocketflare/kit-platform-cloudflare/storage'
import type { TestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { needTestApp, testApp } from './test-app'

needTestApp()

/** The app's `kit.platform` over this env (`null` members without their bindings). */
export function testPlatform(env: TestEnv): Platform {
  const { kit } = testApp()
  return kit.platform(env, kit.config(env))
}

/**
 * The file store the app builds over this env's `FILES` (`null` without it), with the app's config
 * (`kit.config`): what a test hands a service that takes `platform.storage`, reading the objects
 * back from `stubs(env).files`. Call it in a hook or a test, once the app has loaded.
 */
export function testStorage(env: TestEnv): StorageService | null {
  return cloudflareStorage(env, testApp().kit.config(env))
}

/**
 * A recording producer that validates against the app's job contracts (read at the first send),
 * or the contracts given.
 */
export class RecordingJobsQueue extends NeutralRecordingJobsQueue {
  constructor(contracts?: JobContracts) {
    super(contracts ?? (() => testApp().kit.contracts.jobs))
  }
}

export type { RecordedJob } from '@rocketflare/kit-core/testing/internal/jobs-queue'
