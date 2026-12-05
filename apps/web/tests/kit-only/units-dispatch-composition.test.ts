/**
 * The kit's job and cron composition, pinned across the move of dispatch onto `kit.units`: which
 * handler runs for each job type, and which tasks run for each cron expression, in which order.
 * The fixture was generated from the code BEFORE the move (the consumer's merged handler table and
 * `SCHEDULED_TASKS`), so a difference here is a behaviour change, never a refactor. Kit-only: it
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

  it('runs the same tasks for every cron expression', () => {
    const now = composedNow().crons
    expect(Object.keys(now).sort()).toEqual(Object.keys(before.crons).sort())
    for (const [cron, tasks] of Object.entries(before.crons)) {
      expect([...(now[cron] ?? [])].sort(), cron).toEqual([...tasks].sort())
    }
  })

  it('runs them in the same order but one: the upload prune runs with the rest of kit-core', () => {
    // The kit's tasks now run unit by unit (core, ai, agents, mcp): kit-core's upload prune moves
    // from after the MCP prune to after the events prune. Each task is independent and try/caught
    // on its own, and every plugin's and domain's task still runs after all of the kit's.
    const nightly = [...(before.crons['0 4 * * *'] ?? [])]
    nightly.splice(nightly.indexOf('prunePendingUploads'), 1)
    nightly.splice(nightly.indexOf('pruneEvents') + 1, 0, 'prunePendingUploads')
    expect(composedNow().crons).toEqual({ ...before.crons, '0 4 * * *': nightly })
  })
})
