/**
 * The Cloudflare `Platform`: the app's Worker bindings mapped to kit-core's neutral interface
 * (`../types.ts`). Called by the app's `src/kit.ts` once per invocation — cheap closures, no I/O,
 * never cached. Every member is built here; each answers `null` without its binding.
 */
import type { AppConfig } from '../../kit-config/registry'
import type { JobsQueue, Platform } from '../types'
import { type AiBindings, cloudflareAi, cloudflareConverter } from './ai'
import { cloudflareJobs, type JobsBindings } from './jobs'
import { cloudflarePublicSiteSwitches } from './public-site-switches'
import { cloudflareLocks, cloudflareRateLimiter, type RateLimitBindings } from './rate-limits'
import { cloudflareRealtime, type HubBindings } from './realtime'
import { cloudflareRuns, cloudflareVersionId, type RunBindings } from './runs'
import { cloudflareBucket, cloudflareStorage, type StorageBindings } from './storage'

/** The bindings this builder reads. Grows a member as each capability moves onto the platform. */
export type CloudflareBindings = AiBindings &
  HubBindings &
  JobsBindings &
  RateLimitBindings &
  RunBindings &
  StorageBindings

/**
 * The runtime's platform: `jobs` is the raw `JOBS_QUEUE` producer. The app gives it its job
 * contracts (`platformWithContracts`, `kit.platform`) before any kit code is handed it.
 */
export function cloudflarePlatform(
  env: CloudflareBindings,
  config: AppConfig
): Platform<JobsQueue> {
  return {
    jobs: cloudflareJobs(env),
    storage: cloudflareStorage(env, config),
    bucket: (binding, s3Name) => cloudflareBucket(env, config, binding, s3Name),
    realtime: cloudflareRealtime(env),
    runs: cloudflareRuns(env),
    rateLimiter: cloudflareRateLimiter(env),
    locks: cloudflareLocks(env),
    publicSiteSwitches: cloudflarePublicSiteSwitches(env),
    ai: cloudflareAi(env),
    converter: cloudflareConverter(env),
    versionId: cloudflareVersionId(env),
  }
}
