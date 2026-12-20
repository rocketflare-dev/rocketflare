/**
 * The cron and email entry points as a test drives them: the kit's own invocation builder
 * (`invocationOf`, what `scheduledHandler(kit)` / `emailHandler(kit)` call) over a host made of
 * the app's own `kit` (its config, platform, database, units and contracts), so the dispatch, its
 * database handle and the close-after-deferred rule run exactly as deployed.
 *
 * `runCron(cron, env, ctx, scope?)` is the signature `@testkit/integration` has always published
 * under `dispatchScheduled` (still exported there, deprecated): a plugin's test passes the
 * expression its manifest declares and reads the report, and `scope` narrows the tick to its own
 * unit's tasks and its own organisations (`CronScope`). Named apart from the kit's own
 * `dispatchScheduled(host, inv, cron)` in `@/api/scheduled`, which takes a host and an invocation
 * rather than a test env.
 * The units are the app's own (`kit.units`), read when the test dispatches, so a fixture spliced
 * in with `withServerPlugins` is dispatched — and governed by its kill switch — as a real one is.
 *
 * The app's `kit` arrives through `./test-app.ts`, handed in by the app's `tests/test-app.ts`:
 * this module imports nothing of the app's.
 */

import {
  dispatchEmail as dispatchEmailFor,
  type EmailHandler,
} from '@rocketflare/kit-core/email/internal/inbound'
import { contractsMiddleware } from '@rocketflare/kit-core/http/middleware/contracts'
import { databaseMiddleware } from '@rocketflare/kit-core/http/middleware/database'
import { unitsMiddleware } from '@rocketflare/kit-core/http/middleware/units'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import {
  dispatchScheduled as dispatchScheduledFor,
  type ScheduledTask,
  scheduledTasksOf,
  type TaskReport,
} from '@rocketflare/kit-core/jobs/internal/scheduled'
import { tenants as tenantsTable } from '@rocketflare/kit-core/org/tables/tenants'
import type { CoreHost, EnvHost } from '@rocketflare/kit-core/platform/host'
import type { InboundEmail, WaitUntil } from '@rocketflare/kit-core/platform/types'
import { liveList, liveRecord } from '@rocketflare/kit-core/units/live-record'
import { invocationOf } from '@rocketflare/kit-platform-cloudflare/internal/invocation'
import type { TestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createMiddleware } from 'hono/factory'
import { loadTestApp, needTestApp, testApp } from './test-app'

needTestApp()

/**
 * The host for an app's test, where code under test takes one (`createAgentRunWorkflow(testHost)`)
 * or reads the app's units, contracts, config, platform or database; never import `kit` from
 * `@/kit` in a unit's test, which the unit-boundary check refuses. Each member reads the app's own
 * `kit` (handed in through `./test-app.ts`) on every access, over a test env's fakes.
 */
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

/** A cron table: expression → tasks, as `scheduledTasksOf` derives it from the units. */
type CronTable = Readonly<Record<string, readonly ScheduledTask[]>>

/**
 * What one `runCron` tick runs. Every field is optional and they combine; without any, the tick is
 * exactly a deployed one — every task every unit registers under the expression, for every
 * organisation in the database. In the shared test database that is every tenant the suite has
 * made (about a thousand by the end of a run), and every installed unit's tasks, so a test that
 * only means its own work narrows the tick: `{ unit: 'my-plugin', tenants: [tenant.id] }`.
 */
export interface CronScope {
  /**
   * Only the tasks this unit (a plugin's or domain's id, or a kit unit's) registers under the
   * expression. Throws when it registers none there: the expression and the registration did not
   * meet, which is the failure a cron test exists to catch.
   */
  unit?: string
  /** Only the tasks with these names; each must be registered under the expression, or it throws. */
  tasks?: readonly string[]
  /**
   * Only these organisations: every other one is seen as OFF by the tick's tasks — a
   * per-organisation task (`perTenantTask`) is never called for it, an all-organisations task
   * finds it in `ctx.tenantsOff`. Organisations where the unit really is off stay off. A task that
   * ignores `tenantsOff` (a kit retention prune) still spans every organisation.
   */
  tenants?: readonly string[]
  /**
   * A table to dispatch instead of the one derived from the units: a test's own fixture tasks.
   * Ownership (and so the kill switch and the actor) is still read from the units.
   */
  registry?: CronTable
}

const SCOPE_KEYS = new Set(['unit', 'tasks', 'tenants', 'registry'])

/** The scope form, or the older fourth argument: a bare cron table. */
function scopeOf(arg: CronScope | CronTable | undefined): CronScope {
  if (!arg) return {}
  return Object.keys(arg).every(key => SCOPE_KEYS.has(key))
    ? (arg as CronScope)
    : { registry: arg as CronTable }
}

/**
 * The organisations a scoped tick's task sees as off: the unit's real ones and every organisation
 * outside `keep`. Membership is answered from `keep`, not from the list read at the start, so an
 * organisation another test file creates while the task runs is off too; iterating it gives that
 * list (with the real ones), for an all-organisations task that walks its `tenantsOff`.
 */
class OffOutside extends Set<string> {
  constructor(
    listed: Iterable<string>,
    private readonly keep: ReadonlySet<string>
  ) {
    super(listed)
  }
  override has(id: string): boolean {
    return super.has(id) || !this.keep.has(id)
  }
}

/** `task`, seeing every organisation outside `keep` as off. Same name and the same choice. */
function scopedToTenants(task: ScheduledTask, keep: ReadonlySet<string>): ScheduledTask {
  return {
    ...task,
    async run(ctx) {
      const all = await ctx.db.select({ id: tenantsTable.id }).from(tenantsTable)
      const listed = [
        ...(ctx.tenantsOff ?? []),
        ...all.map(row => row.id).filter(id => !keep.has(id)),
      ]
      return task.run({ ...ctx, tenantsOff: new OffOutside(listed, keep) })
    },
  } as ScheduledTask
}

/** `unit` with each of its tasks in `swap` replaced, so the dispatcher finds the copy's owner. */
function withSwappedTasks<U extends CoreHost['units'][number]>(
  unit: U,
  swap: ReadonlyMap<ScheduledTask, ScheduledTask>
): U {
  if (!unit.scheduledTasks) return unit
  const scheduledTasks = Object.fromEntries(
    Object.entries(unit.scheduledTasks).map(([cron, tasks]) => [
      cron,
      tasks.map(task => swap.get(task) ?? task),
    ])
  )
  return { ...unit, scheduledTasks }
}

/**
 * One cron tick through the real dispatcher; a report per task it ran. `scope` narrows it to a
 * unit's tasks, named tasks and given organisations (`CronScope`) — still dispatched by the
 * expression, so the cron and the registration are proven. A fourth argument that is a bare cron
 * table (`{ '0 4 * * *': [task] }`) is the older form of `{ registry }`, and still works.
 */
export async function runCron(
  cron: string,
  env: TestEnv,
  ctx: WaitUntil,
  scope?: CronScope | CronTable
): Promise<TaskReport[]> {
  await loadTestApp()
  const { unit, tasks: names, tenants, registry } = scopeOf(scope)
  if (unit === undefined && names === undefined && tenants === undefined) {
    return dispatchScheduledFor(testHost, invocationOf(testHost, env, ctx), cron, registry)
  }
  const units = testHost.units
  let selected = (registry ?? scheduledTasksOf(units))[cron] ?? []
  if (unit !== undefined) {
    const own = new Set(units.find(u => u.id === unit)?.scheduledTasks?.[cron] ?? [])
    selected = selected.filter(task => own.has(task))
    if (selected.length === 0) {
      throw new Error(`runCron: unit '${unit}' registers no task under '${cron}'`)
    }
  }
  if (names !== undefined) {
    const missing = names.filter(name => !selected.some(task => task.name === name))
    if (missing.length > 0) {
      throw new Error(
        `runCron: no task named ${missing.map(n => `'${n}'`).join(', ')} is registered under ` +
          `'${cron}'${unit === undefined ? '' : ` by '${unit}'`} ` +
          `(it has: ${selected.map(t => t.name).join(', ') || 'none'})`
      )
    }
    selected = selected.filter(task => names.includes(task.name))
  }
  if (tenants === undefined) {
    return dispatchScheduledFor(testHost, invocationOf(testHost, env, ctx), cron, {
      [cron]: selected,
    })
  }
  const keep = new Set(tenants)
  const swap = new Map(selected.map(task => [task, scopedToTenants(task, keep)]))
  const host: CoreHost & EnvHost<TestEnv> = {
    ...testHost,
    units: units.map(u => withSwappedTasks(u, swap)),
    contracts: testHost.contracts,
  }
  return dispatchScheduledFor(host, invocationOf(host, env, ctx), cron, {
    [cron]: selected.map(task => swap.get(task) ?? task),
  })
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
