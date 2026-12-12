import { describe, expect, it } from 'vitest'
import { createAgentDirectory } from '../../src/definition'
import { createKitAgentsUnit, DEFAULT_AGENT_SWEEP_CRON } from '../../src/unit'

const agents = createAgentDirectory({})
const names = (tasks: readonly { name: string }[] | undefined) => (tasks ?? []).map(t => t.name)

describe('createKitAgentsUnit({ sweepCron })', () => {
  it('sweeps hourly at :16 by default, beside the nightly prunes', () => {
    const { scheduledTasks } = createKitAgentsUnit(agents)
    expect(DEFAULT_AGENT_SWEEP_CRON).toBe('16 * * * *')
    expect(Object.keys(scheduledTasks).sort()).toEqual(['0 4 * * *', '16 * * * *'])
    expect(names(scheduledTasks['16 * * * *'])).toEqual(['sweepLostRuns', 'sendReminders'])
    expect(names(scheduledTasks['0 4 * * *'])).toHaveLength(2)
  })

  it('schedules the sweep on the expression an app names, and on no other', () => {
    const { scheduledTasks } = createKitAgentsUnit(agents, {}, { sweepCron: '*/10 * * * *' })
    expect(Object.keys(scheduledTasks).sort()).toEqual(['*/10 * * * *', '0 4 * * *'])
    expect(names(scheduledTasks['*/10 * * * *'])).toEqual(['sweepLostRuns', 'sendReminders'])
    expect(scheduledTasks).not.toHaveProperty(['16 * * * *'])
  })

  it('keeps the prunes when the sweep shares their nightly expression', () => {
    const { scheduledTasks } = createKitAgentsUnit(agents, {}, { sweepCron: '0 4 * * *' })
    expect(Object.keys(scheduledTasks)).toEqual(['0 4 * * *'])
    const nightly = names(scheduledTasks['0 4 * * *'])
    expect(nightly).toHaveLength(4)
    expect(nightly.slice(2)).toEqual(['sweepLostRuns', 'sendReminders'])
  })
})
