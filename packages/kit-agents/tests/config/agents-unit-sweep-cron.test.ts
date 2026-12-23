import type { PromptDefinition } from '@rocketflare/kit-contracts/ai/prompts'
import { describe, expect, it } from 'vitest'
import { type AnyAgentDefinition, createAgentDirectory } from '../../src/definition'
import {
  createKitAgentsUnit as createUnit,
  DEFAULT_AGENT_SWEEP_CRON,
  type KitAgentsUnitOptions,
} from '../../src/unit'

const agents = createAgentDirectory<AnyAgentDefinition>({})
const names = (tasks: readonly { name: string }[] | undefined) => (tasks ?? []).map(t => t.name)

/** The unit's crons, read by any expression: the sweep's key is the app's choice. */
const createKitAgentsUnit = (
  directory: typeof agents,
  prompts: Readonly<Record<string, PromptDefinition>> = {},
  options: KitAgentsUnitOptions = {}
) => ({
  scheduledTasks: createUnit(directory, prompts, options).scheduledTasks as Record<
    string,
    readonly { name: string }[]
  >,
})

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

  it("carries the expression for the other kit units' hourly tasks (`kitHourlyCron`)", () => {
    expect(createUnit(agents).kitHourlyCron).toBe(DEFAULT_AGENT_SWEEP_CRON)
    expect(createUnit(agents, {}, { sweepCron: '*/10 * * * *' }).kitHourlyCron).toBe('*/10 * * * *')
  })

  it('keeps the prunes when the sweep shares their nightly expression', () => {
    const { scheduledTasks } = createKitAgentsUnit(agents, {}, { sweepCron: '0 4 * * *' })
    expect(Object.keys(scheduledTasks)).toEqual(['0 4 * * *'])
    const nightly = names(scheduledTasks['0 4 * * *'])
    expect(nightly).toHaveLength(4)
    expect(nightly.slice(2)).toEqual(['sweepLostRuns', 'sendReminders'])
  })
})
