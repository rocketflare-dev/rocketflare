/**
 * A suspended organisation runs nothing on a cron tick. A per-tenant task (`perTenantTask`,
 * `iterateTenants`) is never called for it, even when nothing else leaves it out, and every task
 * of the tick, an `allTenants` one included, finds it in `ctx.tenantsOff`, so work done for an
 * organisation skips it as it skips one where the unit is off. An active organisation still runs.
 */

import {
  createExecutionContext,
  createTestEnv,
  waitOnExecutionContext,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { runCron } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { describe, expect, it } from 'vitest'
import type { ScheduledTask, TaskContext } from '../../../src/jobs/internal/scheduled'
import { iterateTenants } from '../../../src/jobs/internal/tenant-tasks'

const db = setupTestDatabase()
const CRON = '7 7 7 7 *'

async function twoOrganisations() {
  const active = (await createTestTenant(db)).id
  const suspended = (await createTestTenant(db, { status: 'suspended' })).id
  return { active, suspended }
}

async function tick(task: ScheduledTask, tenants: string[]) {
  const ctx = createExecutionContext()
  const reports = await runCron(CRON, createTestEnv(), ctx, {
    registry: { [CRON]: [task] },
    tenants,
  })
  await waitOnExecutionContext(ctx)
  return reports
}

describe('a cron tick and a suspended organisation', () => {
  it('never calls a per-tenant task for a suspended organisation', async () => {
    const { active, suspended } = await twoOrganisations()
    const seen: string[] = []
    const task = iterateTenants('suspendedRecorder', async ({ tenantId }) => {
      seen.push(tenantId)
    })
    const reports = await tick(task, [active, suspended])
    expect(reports.map(r => r.status)).toEqual(['ok'])
    expect(seen).toContain(active)
    expect(seen).not.toContain(suspended)
  })

  it('tells an all-tenants task the suspended organisations in tenantsOff', async () => {
    const { active, suspended } = await twoOrganisations()
    let off: ReadonlySet<string> | undefined
    const task: ScheduledTask = {
      name: 'suspendedAllTenants',
      allTenants: true,
      async run(ctx) {
        off = ctx.tenantsOff
      },
    }
    const reports = await tick(task, [active, suspended])
    expect(reports.map(r => r.status)).toEqual(['ok'])
    expect(off?.has(suspended)).toBe(true)
    expect(off?.has(active)).toBe(false)
  })

  it('leaves a suspended organisation out of the per-tenant iteration itself', async () => {
    const { active, suspended } = await twoOrganisations()
    const seen: string[] = []
    const task = iterateTenants(
      'suspendedIteration',
      async ({ tenantId }) => {
        seen.push(tenantId)
      },
      { candidates: async () => [active, suspended] }
    )
    // Run directly, with no `tenantsOff`: the iteration alone must leave it out.
    await task.run({ db, logger: { error: () => {} } } as unknown as TaskContext)
    expect(seen).toEqual([active])
  })
})
