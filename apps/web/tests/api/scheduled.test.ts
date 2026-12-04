import type { ScheduledTask } from '@rocketflare/kit-core/jobs/internal/scheduled'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { scheduledHandler } from '@rocketflare/kit-platform-cloudflare/scheduled'
import {
  createExecutionContext,
  createTestEnv,
  waitOnExecutionContext,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import * as integration from '@testkit/integration'
import { describe, expect, it } from 'vitest'
import { domainSettings } from '@/db/schema'
import { kit } from '@/kit'
import { perTenantTask } from '@/plugins/api'
import type { AnyServerPlugin } from '@/plugins/server'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { runCron, SCHEDULED_TASKS } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'

/**
 * A fixture unit with tasks on an expression nothing else registers, so a tick of it runs only
 * what this file declares: one per-organisation task, one all-organisations task, and one more
 * per-organisation task that `tasks` can leave out.
 */
const U = 'cron-scope-fixture'
const CRON = '5 5 * * *'
const eachRan: string[] = []
const otherRan: string[] = []
const spanOff: string[][] = []
const EACH = perTenantTask(`${U}.each`, async ({ tenantId }) => void eachRan.push(tenantId))
const OTHER = perTenantTask(`${U}.other`, async ({ tenantId }) => void otherRan.push(tenantId))
const SPAN: ScheduledTask = {
  name: `${U}.span`,
  allTenants: true,
  async run({ tenantsOff }) {
    spanOff.push([...(tenantsOff ?? [])])
  },
}

withServerPlugins([
  { shared: { id: U, label: U }, scheduledTasks: { [CRON]: [EACH, SPAN, OTHER] } },
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()

function reset() {
  eachRan.length = 0
  otherRan.length = 0
  spanOff.length = 0
}

describe('scheduled dispatcher', () => {
  it('registers pruneExpired and the trace-store retention on the nightly cron', () => {
    // Core first; an installed plugin may append its own tasks to a core cron.
    expect(SCHEDULED_TASKS['0 4 * * *']?.map(t => t.name).slice(0, 2)).toEqual([
      'pruneExpired',
      'pruneAiSpans',
    ])
  })

  it('runs the tasks registered for event.cron and reports each', async () => {
    const env = createTestEnv()
    const ctx = createExecutionContext()
    // The kit-core unit's tasks only: an installed plugin's nightly task is the plugin's to test.
    const reports = await runCron('0 4 * * *', env, ctx, { unit: KIT_UNIT_IDS.core })
    await waitOnExecutionContext(ctx)
    expect(reports.slice(0, 2)).toEqual([
      expect.objectContaining({ cron: '0 4 * * *', task: 'pruneExpired', status: 'ok' }),
      expect.objectContaining({ cron: '0 4 * * *', task: 'pruneAiSpans', status: 'ok' }),
    ])
  })

  it('isolates a failing task from the others', async () => {
    const boom: ScheduledTask = {
      name: 'boom',
      allTenants: true,
      run: async () => {
        throw new Error('nope')
      },
    }
    const ran: string[] = []
    const after: ScheduledTask = {
      name: 'after',
      allTenants: true,
      run: async ({ db, logger, platform }) => {
        expect(db).toBeDefined()
        expect(logger).toBeDefined()
        expect(platform.jobs).not.toBeNull()
        ran.push('after')
      },
    }
    const ctx = createExecutionContext()
    const reports = await runCron('* * * * *', createTestEnv(), ctx, {
      registry: { '* * * * *': [boom, after] },
    })
    await waitOnExecutionContext(ctx)
    expect(reports.map(r => `${r.task}:${r.status}`)).toEqual(['boom:failed', 'after:ok'])
    expect(ran).toEqual(['after'])
  })

  it('the test kit publishes the runner as runCron, and still as the deprecated dispatchScheduled', () => {
    expect(integration.runCron).toBe(runCron)
    expect(integration.dispatchScheduled).toBe(runCron)
  })

  it('an unknown cron runs nothing', async () => {
    const ctx = createExecutionContext()
    expect(await runCron('59 23 31 12 *', createTestEnv(), ctx)).toEqual([])
  })

  it('the Worker handler accepts a ScheduledController and dispatches its cron', async () => {
    // The fixture's expression: the handler's tick runs this file's tasks and nobody else's.
    reset()
    const tenant = await createTestTenant(db)
    const ctx = createExecutionContext()
    await expect(
      scheduledHandler(kit)(
        { cron: CRON, scheduledTime: Date.now(), noRetry() {} },
        createTestEnv(),
        ctx
      )
    ).resolves.toBeUndefined()
    await waitOnExecutionContext(ctx)
    expect(eachRan).toContain(tenant.id)
    expect(spanOff).toHaveLength(1)
  })
})

describe('runCron scoped to a unit, tasks and organisations', () => {
  it('runs one unit’s tasks for the organisations named, every other one seen as off', async () => {
    reset()
    const mine = await createTestTenant(db)
    const other = await createTestTenant(db)
    const ctx = createExecutionContext()
    const reports = await runCron(CRON, createTestEnv(), ctx, { unit: U, tenants: [mine.id] })
    await waitOnExecutionContext(ctx)
    expect(reports.map(r => `${r.task}:${r.status}`)).toEqual([
      `${U}.each:ok`,
      `${U}.span:ok`,
      `${U}.other:ok`,
    ])
    expect(eachRan).toEqual([mine.id])
    expect(otherRan).toEqual([mine.id])
    expect(spanOff[0]).toContain(other.id)
    expect(spanOff[0]).not.toContain(mine.id)
  })

  it('picks tasks by name, and keeps an organisation the unit is really off for off', async () => {
    reset()
    const on = await createTestTenant(db)
    const off = await createTestTenant(db)
    await db.insert(domainSettings).values({ tenantId: off.id, domain: U, enabled: false })
    const ctx = createExecutionContext()
    const reports = await runCron(CRON, createTestEnv(), ctx, {
      unit: U,
      tasks: [EACH.name],
      tenants: [on.id, off.id],
    })
    await waitOnExecutionContext(ctx)
    expect(reports.map(r => r.task)).toEqual([EACH.name])
    expect(eachRan).toEqual([on.id])
    expect(otherRan).toEqual([])
  })

  it('a unit or a task name the expression does not register throws, naming it', async () => {
    const ctx = createExecutionContext()
    await expect(runCron('0 4 * * *', createTestEnv(), ctx, { unit: U })).rejects.toThrow(
      `runCron: unit '${U}' registers no task under '0 4 * * *'`
    )
    await expect(
      runCron(CRON, createTestEnv(), ctx, { unit: U, tasks: [`${U}.gone`] })
    ).rejects.toThrow(`no task named '${U}.gone' is registered under '${CRON}' by '${U}'`)
  })

  it('a bare cron table as the fourth argument still dispatches that table', async () => {
    const ran: string[] = []
    const ctx = createExecutionContext()
    const reports = await runCron('9 9 * * *', createTestEnv(), ctx, {
      '9 9 * * *': [{ name: 'bare', allTenants: true, run: async () => void ran.push('bare') }],
    })
    await waitOnExecutionContext(ctx)
    expect(reports.map(r => `${r.task}:${r.status}`)).toEqual(['bare:ok'])
    expect(ran).toEqual(['bare'])
  })
})
