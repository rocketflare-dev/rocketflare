/**
 * The kit's job and cron composition, pinned across the move of dispatch onto `kit.units`: which
 * handler runs for each job type, and which tasks run for each cron expression, in which order.
 * The fixture was generated from the code BEFORE the move (the consumer's merged handler table and
 * `SCHEDULED_TASKS`; kit-core's upload prune has since joined its unit's other tasks), so a
 * difference here is a behaviour change, never a refactor. Kit-only: it
 * pins the kit's exact makeup (the example plugin and domains included), which an app changes, and
 * reads it without the plugins kit.yml's CI job adds (`./added-plugins.ts`).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { jobDispatchOf } from '@rocketflare/kit-core/jobs/internal/consumer'
import { scheduledTasksOf } from '@rocketflare/kit-core/jobs/internal/scheduled'
import { describe, expect, it } from 'vitest'
import { kit } from '@/kit'
import { shippedUnits } from './added-plugins'

interface Composition {
  jobs: Record<string, string>
  crons: Record<string, string[]>
}

const before: Composition = JSON.parse(
  readFileSync(path.join(import.meta.dirname, 'fixtures/units-dispatch-before.json'), 'utf8')
)

/** The composition as the dispatchers derive it from the app's units today. */
function composedNow(): Composition {
  const units = shippedUnits(kit.units)
  const { handlers } = jobDispatchOf(units)
  const jobs = Object.fromEntries(
    Object.entries(handlers)
      .map(([type, handler]) => [type, handler.name] as const)
      .sort(([a], [b]) => a.localeCompare(b))
  )
  const crons = Object.fromEntries(
    Object.entries(scheduledTasksOf(units)).map(([cron, tasks]) => [cron, tasks.map(t => t.name)])
  )
  return { jobs, crons }
}

describe('the kit composition across units dispatch', () => {
  it('runs the same handler for every job type', () => {
    expect(composedNow().jobs).toEqual(before.jobs)
  })

  it('runs the same tasks in the same order for every cron expression', () => {
    // Unit by unit (core, ai, agents, mcp), then every plugin's and domain's.
    expect(composedNow().crons).toEqual(before.crons)
  })
})
