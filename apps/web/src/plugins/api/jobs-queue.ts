/**
 * The jobs queue behind a plugin context's `enqueue` / `enqueueMany` / `emit`.
 *
 * Plugin contexts do not carry the platform yet, so the queue is built from the context's bindings
 * here (`jobsOf`), the one place this entry reaches the Cloudflare platform for jobs — the same
 * object the request's or the batch's `platform.jobs` is. When the contexts carry the platform,
 * `jobsOf` reads `ctx.platform.jobs` instead. A missing queue keeps its meaning: `enqueue` throws
 * `JobsQueueNotConfiguredError` rather than running the work inline.
 */
import { cloudflareJobs } from '../../platform/cloudflare/jobs'
import type { JobsQueue } from '../../platform/types'
import type { PluginBindings } from './types'

/** The queue for a plugin context's bindings; `null` without one. */
export function jobsOf(env: PluginBindings): JobsQueue | null {
  return cloudflareJobs(env)
}
