/**
 * The agent services take the app's agents as an `AgentDirectory` argument: a directory built BY
 * HAND over two definitions drives them (the picker list, the trigger subscribers, the approver
 * rule, the autonomy and budget targets), so the kit's agent code needs no app registry to
 * answer. The agents unit carries a directory and `agentDirectoryOf(units)` reads it back, or
 * throws `AgentDirectoryMissingError` for a list with no agents unit. The app's own directory is
 * the app's `tests/config/agent-directory.test.ts`. No database.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { assertBudgetTarget } from '../../src/budgets/budgets'
import {
  type AnyAgentEntry,
  agentDefinitions,
  agentOf,
  createAgentDirectory,
  isInstalledAgent,
} from '../../src/definition'
import { assertAutonomyTarget } from '../../src/governance/autonomy-limits'
import { agentTriggerSubscribers, bindableAgents } from '../../src/runs/internal/triggers'
import { approversFor } from '../../src/runs/internal/visibility'
import { AgentDirectoryMissingError, agentDirectoryOf, createKitAgentsUnit } from '../../src/unit'

const SUBMITTED = 'handmade.form.submitted'

const entry = (key: string, extra: Partial<AnyAgentEntry> = {}): AnyAgentEntry =>
  ({
    meta: {
      key,
      title: `Title of ${key}`,
      description: `About ${key}`,
      promptKey: key,
      exclusive: false,
      inputSchema: z.object({}),
      outputSchema: z.object({}),
    },
    ...extra,
  }) as unknown as AnyAgentEntry

const agents = createAgentDirectory(
  {
    'handmade.picker': entry('handmade.picker', {
      bindable: [{ event: SUBMITTED, input: () => ({}) }] as unknown as AnyAgentEntry['bindable'],
    }),
    'handmade.auto': entry('handmade.auto', {
      meta: { ...entry('handmade.auto').meta, approvers: 'admin' },
      triggers: [{ event: SUBMITTED, input: () => ({}) }] as unknown as AnyAgentEntry['triggers'],
    }),
  },
  key => (key === 'handmade.auto' ? 'handmade' : 'core')
)

describe('a hand-built AgentDirectory', () => {
  it('answers its own agents and nothing else, toString included', () => {
    expect(agents.keys()).toEqual(['handmade.picker', 'handmade.auto'])
    expect(agentDefinitions(agents).map(a => a.meta.key)).toEqual(agents.keys())
    expect(isInstalledAgent(agents, 'handmade.auto')).toBe(true)
    expect(isInstalledAgent(agents, 'other.not-installed')).toBe(false)
    expect(agents.get('toString')).toBeUndefined()
    expect(agents.unitOf('handmade.auto')).toBe('handmade')
    expect(agents.unitOf('handmade.picker')).toBe('core')
    expect(() => agentOf(agents, 'nope')).toThrow('Unknown agent: nope')
  })

  it('drives the event services: the picker list and one subscriber per trigger', () => {
    expect(bindableAgents(SUBMITTED, agents)).toEqual([
      {
        key: 'handmade.picker',
        title: 'Title of handmade.picker',
        description: 'About handmade.picker',
      },
    ])
    expect(bindableAgents('handmade.other', agents)).toEqual([])
    expect(agentTriggerSubscribers(agents).map(s => [s.id, s.event])).toEqual([
      ['trigger:handmade.auto:0', SUBMITTED],
    ])
  })

  it('drives the approver rule and the admin targets', () => {
    expect(approversFor(agents, 'handmade.auto')).toBe('admin')
    expect(approversFor(agents, 'handmade.picker')).toBe('requester')
    expect(approversFor(agents, 'other.not-installed')).toBe('requester')
    expect(() =>
      assertAutonomyTarget(agents, testHost.units, 'agent', 'handmade.auto')
    ).not.toThrow()
    expect(() =>
      assertAutonomyTarget(agents, testHost.units, 'agent', 'other.not-installed')
    ).toThrow(
      expect.objectContaining({ statusCode: 404, code: ERROR_CODES.autonomyTargetNotFound })
    )
    expect(() =>
      assertBudgetTarget(agents, testHost.units, 'agent', 'handmade.picker')
    ).not.toThrow()
    expect(() =>
      assertBudgetTarget(agents, testHost.units, 'agent', 'other.not-installed')
    ).toThrow(expect.objectContaining({ statusCode: 404, code: 'budget_target_not_found' }))
  })
})

describe('agentDirectoryOf', () => {
  it('reads back the directory the agents unit was built over, wherever it sits in the list', () => {
    const unit = createKitAgentsUnit(agents as never)
    expect(agentDirectoryOf([unit])).toBe(agents)
    const other = { id: 'other', kind: 'domain' } as const
    expect(agentDirectoryOf([other, unit, other])).toBe(agents)
  })

  it('throws a named error for a list with no agents unit — never an empty directory', () => {
    const cases = [
      [],
      [{ id: 'fixture', kind: 'plugin' } as const],
      // The agents unit's id without the directory: a hand-built stand-in carries no agents.
      [{ id: KIT_UNIT_IDS.agents, kind: 'kit' } as const],
    ]
    for (const units of cases) {
      expect(() => agentDirectoryOf(units)).toThrow(AgentDirectoryMissingError)
      expect(() => agentDirectoryOf(units)).toThrow(/No agents unit \(kit:agents\)/)
    }
  })
})
