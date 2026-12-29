/**
 * The Cloudflare `Platform`: the app's Worker bindings mapped to kit-core's neutral interface
 * (`@rocketflare/kit-core/platform/types`). Called by the app's `src/kit.ts` once per invocation —
 * cheap closures, no I/O, never cached. Every member is built here; each answers `null` without its
 * binding.
 */
import type { CoreConfig } from '@rocketflare/kit-core/config'
import type { JobsQueue, Platform } from '@rocketflare/kit-core/platform/types'
import { type AiBindings, cloudflareAi, cloudflareConverter } from './ai'
import { cloudflareDispatch, type DispatchBindings } from './dispatch'
import {
  cloudflareLocks,
  cloudflareRateLimiter,
  type RateLimitBindings,
} from './internal/rate-limits'
import { cloudflareJobs, type JobsBindings } from './jobs'
import { cloudflareMailer, type MailerBindings } from './mailer'
import { cloudflarePublicSiteSwitches } from './public-site-switches'
import { cloudflareRealtime, type HubBindings, type HubInstrumentation } from './realtime'
import { cloudflareRuns, cloudflareVersionId, type RunBindings } from './runs'
import { cloudflareBucket, cloudflareStorage, type StorageBindings } from './storage'

/** The bindings this builder reads. Grows a member as each capability moves onto the platform. */
export type CloudflareBindings = AiBindings &
  DispatchBindings &
  HubBindings &
  JobsBindings &
  MailerBindings &
  RateLimitBindings &
  RunBindings &
  StorageBindings

export interface CloudflarePlatformOptions {
  /** Wraps every call to the realtime hub: an app's own tracer puts a span around it. */
  readonly instrumentHub?: HubInstrumentation
}

/**
 * The runtime's platform: `jobs` is the raw `JOBS_QUEUE` producer. The app gives it its job
 * contracts (`platformWithContracts`, `kit.platform`) before any kit code is handed it.
 */
export function cloudflarePlatform(
  env: CloudflareBindings,
  config: CoreConfig,
  options: CloudflarePlatformOptions = {}
): Platform<JobsQueue> {
  return {
    jobs: cloudflareJobs(env),
    storage: cloudflareStorage(env, config),
    bucket: (binding, s3Name) => cloudflareBucket(env, config, binding, s3Name),
    realtime: cloudflareRealtime(env, config, options.instrumentHub),
    runs: cloudflareRuns(env),
    rateLimiter: cloudflareRateLimiter(env, config),
    locks: cloudflareLocks(env),
    publicSiteSwitches: cloudflarePublicSiteSwitches(env),
    ai: cloudflareAi(env),
    converter: cloudflareConverter(env),
    mailer: cloudflareMailer(env),
    versionId: cloudflareVersionId(env),
    dispatch: cloudflareDispatch(env, config),
  }
}
