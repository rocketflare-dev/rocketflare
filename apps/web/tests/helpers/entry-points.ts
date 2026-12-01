/**
 * The cron and email entry points as a test drives them: the kit's own invocation builder
 * (`invocationOf`, what `scheduledHandler(kit)` / `emailHandler(kit)` call) over a host made of
 * the app's own `kit` (its config, platform, database, units and contracts), so the dispatch, its
 * database handle and the close-after-deferred rule run exactly as deployed.
 *
 * `runCron(cron, env, ctx)` is the signature `@testkit/integration` has always published under
 * `dispatchScheduled` (still exported there, deprecated): a plugin's test passes the expression its
 * manifest declares and reads the report. Named apart from the kit's own `dispatchScheduled(host,
 * inv, cron)` in `@/api/scheduled`, which takes a host and an invocation rather than a test env.
 * The units are the app's own (`kit.units`), read when the test dispatches, so a fixture spliced
 * in with `withServerPlugins` is dispatched — and governed by its kill switch — as a real one is.
 *
 * The app's `kit` arrives through `./test-app.ts`, handed in by the app's `tests/test-app.ts`:
 * this module imports nothing of the app's.
 */

import { createMiddleware } from 'hono/factory'
import { dispatchEmail as dispatchEmailFor, type EmailHandler } from '@/api/email'
import { contractsMiddleware } from '@/api/middleware/contracts'
import { databaseMiddleware } from '@/api/middleware/database'
import { unitsMiddleware } from '@/api/middleware/units'
import {
  dispatchScheduled as dispatchScheduledFor,
  type ScheduledTask,
  scheduledTasksOf,
  type TaskReport,
} from '@/api/scheduled'
import type { AppEnv } from '@/api/types'
import { liveList, liveRecord } from '@/api/utils/core/live-record'
import { invocationOf } from '@/platform/cloudflare/invocation'
import type { CoreHost, EnvHost } from '@/platform/host'
import type { InboundEmail, WaitUntil } from '@/platform/types'
import type { TestEnv } from '../mocks/bindings'
import { loadTestApp, needTestApp, testApp } from './test-app'

needTestApp()

/** The app's `kit`, as far as an entry point reads it, over a test env's fakes. */
export const testHost: CoreHost & EnvHost<TestEnv> = {
  // Read from the app on every access, as `kit.units` joins its barrels on every read.
  units: liveList(() => testApp().kit.units),
  // Read from the app on every access, like the units.
  get contracts() {
    return testApp().kit.contracts
  },
  // The app's own loader (`kit.config`), read like the platform.
  config: env => testApp().kit.config(env),
  // The app's own: its jobs producer validates against the app's job contracts.
  platform: (env, config) => testApp().kit.platform(env, config),
  database: (env, config) => testApp().kit.database(env, config),
}

/**
 * The merged cron table — the kit's tasks, then every installed plugin's and domain's — derived
 * from the app's units on every read, as the dispatcher derives it on every tick. Read-only.
 */
export const SCHEDULED_TASKS: Readonly<Record<string, readonly ScheduledTask[]>> = liveRecord(() =>
  scheduledTasksOf(testHost.units)
)

/** One cron tick through the real dispatcher; a report per task registered for `cron`. */
export async function runCron(
  cron: string,
  env: TestEnv,
  ctx: WaitUntil,
  registry?: Readonly<Record<string, readonly ScheduledTask[]>>
): Promise<TaskReport[]> {
  await loadTestApp()
  return dispatchScheduledFor(testHost, invocationOf(testHost, env, ctx), cron, registry)
}

/** One inbound message through the real dispatcher (the kit's is `dispatchEmail`, `@/api/email`). */
export async function receiveEmail(
  message: InboundEmail,
  env: TestEnv,
  ctx: WaitUntil,
  registry?: readonly EmailHandler[]
): Promise<void> {
  await loadTestApp()
  return dispatchEmailFor(testHost, invocationOf(testHost, env, ctx), message, registry)
}

/**
 * The request's database middleware over the same opener, for a test that mounts a bare router
 * with its own middleware chain instead of the app.
 */
export const testDatabaseMiddleware = databaseMiddleware(c =>
  testHost.database(c.env as TestEnv, c.get('config'))
)

/**
 * The app's unit list on the request (`kit.units`), as `api/index.ts` mounts it, for a test that
 * mounts a bare router with its own middleware chain instead of the app.
 */
export const testUnitsMiddleware = unitsMiddleware(testHost.units)

/**
 * The app's contracts on the request (`kit.contracts`), as `api/index.ts` mounts them, for a bare
 * router of a test's own. Read when the request runs, so importing this needs no app yet.
 */
export const testContractsMiddleware = createMiddleware<AppEnv>((c, next) =>
  contractsMiddleware(testHost.contracts)(c, next)
)
