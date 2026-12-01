/**
 * The cron and email entry points as a test drives them: the kit's own invocation builder
 * (`invocationOf`, what `scheduledHandler(host)` / `emailHandler(host)` call) over a host made of
 * the same Cloudflare builders the app's `src/host.ts` uses, so the dispatch, its database handle and
 * the close-after-deferred rule run exactly as deployed.
 *
 * `dispatchScheduled(cron, env, ctx)` keeps the signature `@testkit/integration` has always
 * published: a plugin's test passes the expression its manifest declares and reads the report.
 */
import { dispatchEmail as dispatchEmailFor, type EmailHandler } from '@/api/email'
import { databaseMiddleware } from '@/api/middleware/database'
import {
  dispatchScheduled as dispatchScheduledFor,
  SCHEDULED_TASKS,
  type ScheduledTask,
  type TaskReport,
} from '@/api/scheduled'
import { loadConfig } from '@/config'
import { cloudflareDatabase } from '@/platform/cloudflare/database'
import { invocationOf } from '@/platform/cloudflare/invocation'
import { cloudflarePlatform } from '@/platform/cloudflare/platform'
import type { EnvHost } from '@/platform/host'
import type { InboundEmail, WaitUntil } from '@/platform/types'
import type { TestEnv } from '../mocks/bindings'

/** The app's host, as far as an entry point reads it, over a test env's fakes. */
export const testHost: EnvHost<TestEnv> = {
  config: env => loadConfig(env),
  platform: (env, config) => cloudflarePlatform(env, config),
  database: (env, config) => cloudflareDatabase(env, config),
}

/** One cron tick through the real dispatcher; a report per task registered for `cron`. */
export function dispatchScheduled(
  cron: string,
  env: TestEnv,
  ctx: WaitUntil,
  registry: Record<string, ScheduledTask[]> = SCHEDULED_TASKS
): Promise<TaskReport[]> {
  return dispatchScheduledFor(invocationOf(testHost, env, ctx), cron, registry)
}

/** One inbound message through the real dispatcher. */
export function dispatchEmail(
  message: InboundEmail,
  env: TestEnv,
  ctx: WaitUntil,
  registry?: readonly EmailHandler[]
): Promise<void> {
  return dispatchEmailFor(invocationOf(testHost, env, ctx), message, registry)
}

/**
 * The request's database middleware over the same opener, for a test that mounts a bare router
 * with its own middleware chain instead of the app.
 */
export const testDatabaseMiddleware = databaseMiddleware(c =>
  cloudflareDatabase(c.env, c.get('config'))
)
