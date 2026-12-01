/**
 * The cron and email entry points as a test drives them: the kit's own invocation builder
 * (`invocationOf`, what `scheduledHandler(host)` / `emailHandler(host)` call) over a host made of
 * the same Cloudflare builders the app's `src/host.ts` uses, so the dispatch, its database handle and
 * the close-after-deferred rule run exactly as deployed.
 *
 * `dispatchScheduled(cron, env, ctx)` keeps the signature `@testkit/integration` has always
 * published: a plugin's test passes the expression its manifest declares and reads the report.
 * The units are the app's own (`host.units`), read when the test dispatches, so a fixture spliced
 * in with `withServerPlugins` is dispatched — and governed by its kill switch — as a real one is.
 */

import { dispatchEmail as dispatchEmailFor, type EmailHandler } from '@/api/email'
import { databaseMiddleware } from '@/api/middleware/database'
import { unitsMiddleware } from '@/api/middleware/units'
import {
  dispatchScheduled as dispatchScheduledFor,
  type ScheduledTask,
  scheduledTasksOf,
  type TaskReport,
} from '@/api/scheduled'
import { liveRecord } from '@/api/utils/core/live-record'
import { loadConfig } from '@/config'
import { host } from '@/host'
import { cloudflareDatabase } from '@/platform/cloudflare/database'
import { invocationOf } from '@/platform/cloudflare/invocation'
import { cloudflarePlatform } from '@/platform/cloudflare/platform'
import type { CoreHost, EnvHost } from '@/platform/host'
import type { InboundEmail, WaitUntil } from '@/platform/types'
import type { TestEnv } from '../mocks/bindings'

/** The app's host, as far as an entry point reads it, over a test env's fakes. */
export const testHost: CoreHost & EnvHost<TestEnv> = {
  units: host.units,
  config: env => loadConfig(env),
  platform: (env, config) => cloudflarePlatform(env, config),
  database: (env, config) => cloudflareDatabase(env, config),
}

/**
 * The merged cron table — the kit's tasks, then every installed plugin's and domain's — derived
 * from the app's units on every read, as the dispatcher derives it on every tick. Read-only.
 */
export const SCHEDULED_TASKS: Readonly<Record<string, readonly ScheduledTask[]>> = liveRecord(() =>
  scheduledTasksOf(host.units)
)

/** One cron tick through the real dispatcher; a report per task registered for `cron`. */
export function dispatchScheduled(
  cron: string,
  env: TestEnv,
  ctx: WaitUntil,
  registry?: Readonly<Record<string, readonly ScheduledTask[]>>
): Promise<TaskReport[]> {
  return dispatchScheduledFor(testHost, invocationOf(testHost, env, ctx), cron, registry)
}

/** One inbound message through the real dispatcher. */
export function dispatchEmail(
  message: InboundEmail,
  env: TestEnv,
  ctx: WaitUntil,
  registry?: readonly EmailHandler[]
): Promise<void> {
  return dispatchEmailFor(testHost, invocationOf(testHost, env, ctx), message, registry)
}

/**
 * The request's database middleware over the same opener, for a test that mounts a bare router
 * with its own middleware chain instead of the app.
 */
export const testDatabaseMiddleware = databaseMiddleware(c =>
  cloudflareDatabase(c.env, c.get('config'))
)

/**
 * The app's unit list on the request (`host.units`), as `api/index.ts` mounts it, for a test that
 * mounts a bare router with its own middleware chain instead of the app.
 */
export const testUnitsMiddleware = unitsMiddleware(host.units)
