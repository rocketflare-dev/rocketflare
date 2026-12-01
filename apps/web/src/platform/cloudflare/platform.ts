/**
 * The Cloudflare `Platform`: the app's Worker bindings mapped to kit-core's neutral interface
 * (`../types.ts`). Called by the app's `src/host.ts` once per invocation — cheap closures, no I/O,
 * never cached. A member still `null` here is one whose callers read the binding directly today;
 * the comment beside it names the change that moves it.
 */
import type { AppConfig } from '../../config'
import { EMPTY_PLATFORM, type Platform } from '../types'
import { type AiBindings, cloudflareAi, cloudflareConverter } from './ai'
import { cloudflareJobs, type JobsBindings } from './jobs'
import { cloudflareLocks, cloudflareRateLimiter, type RateLimitBindings } from './rate-limits'
import { cloudflareRealtime, type HubBindings } from './realtime'
import { cloudflareBucket, cloudflareStorage, type StorageBindings } from './storage'

/** The bindings this builder reads. Grows a member as each capability moves onto the platform. */
export type CloudflareBindings = AiBindings &
  HubBindings &
  JobsBindings &
  RateLimitBindings &
  StorageBindings

export function cloudflarePlatform(env: CloudflareBindings, config: AppConfig): Platform {
  return {
    ...EMPTY_PLATFORM,
    jobs: cloudflareJobs(env),
    storage: cloudflareStorage(env, config),
    bucket: (binding, s3Name) => cloudflareBucket(env, config, binding, s3Name),
    realtime: cloudflareRealtime(env),
    // runs ← AGENT_RUN_WORKFLOW, versionId ← CF_VERSION_METADATA: the run-engine change.
    rateLimiter: cloudflareRateLimiter(env),
    locks: cloudflareLocks(env),
    ai: cloudflareAi(env),
    converter: cloudflareConverter(env),
  }
}
