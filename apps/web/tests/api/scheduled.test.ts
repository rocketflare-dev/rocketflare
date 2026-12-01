import * as integration from '@testkit/integration'
import { describe, expect, it } from 'vitest'
import type { ScheduledTask } from '@/api/scheduled'
import { kit } from '@/kit'
import { scheduledHandler } from '@/platform/cloudflare/scheduled'
import { runCron, SCHEDULED_TASKS } from '../helpers/entry-points'
import { createExecutionContext, createTestEnv, waitOnExecutionContext } from '../mocks/bindings'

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
    const reports = await runCron('0 4 * * *', env, ctx)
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
      '* * * * *': [boom, after],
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

  it('the Worker handler accepts a ScheduledController', async () => {
    const ctx = createExecutionContext()
    await expect(
      scheduledHandler(kit)(
        { cron: '0 4 * * *', scheduledTime: Date.now(), noRetry() {} },
        createTestEnv(),
        ctx
      )
    ).resolves.toBeUndefined()
    await waitOnExecutionContext(ctx)
  })
})
