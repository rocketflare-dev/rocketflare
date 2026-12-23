/**
 * Job and cron dispatch over `kit.units` (`api/units.ts`), as an app composes it:
 *
 * - every job type the composed envelope knows has exactly one handler across the units — the
 *   completeness check the consumer's mapped table used to give, now that each kit package's
 *   handlers live in its own unit (a type of a kit unit the app left out has none);
 * - a kit unit's job and task are never the kill switch's business, and no kit unit appears in a
 *   list an app governs (Settings → Domains, grants);
 * - a cron task must say whether it runs per organisation or for all of them: a task that does not
 *   is a TYPE error (the `@ts-expect-error` lines below are checked by `pnpm typecheck`).
 */

import { kit } from '@kit-app/kit'
import { JOB_TYPES } from '@kit-app/shared/jobs'
import { serverUnits } from '@kit-app/units/server'
import { kitChatUnit } from '@rocketflare/kit-ai/chat/unit'
import { kitKnowledgeUnit } from '@rocketflare/kit-ai/knowledge/unit'
import type { AnyServerPlugin, DomainDefinition } from '@rocketflare/kit-sdk/plugin-types'
import { describe, expect, it } from 'vitest'
import { jobDispatchOf } from '../../src/jobs/internal/consumer'
import type { ScheduledTask } from '../../src/jobs/internal/scheduled'
import {
  declaresTenancy,
  KIT_HOURLY_CRON,
  kitHourlyCronOf,
  scheduledEntries,
  scheduledTasksOf,
} from '../../src/jobs/internal/scheduled'
import { grantableUnits } from '../../src/org/internal/domain-grants'
import { unitAccessDefaults } from '../../src/org/internal/domain-settings'
import {
  type CoreUnit,
  checkedUnits,
  isGovernedUnit,
  KIT_UNIT_IDS,
  ownerUnitId,
} from '../../src/units/units'

const KIT_IDS: readonly string[] = Object.values(KIT_UNIT_IDS)

/**
 * The kit units an app may leave out (`pnpm examples remove feature-chat|feature-knowledge`). The
 * job contract keeps their types, so a type of one the app does not register has no handler, and
 * the consumer acknowledges it without running anything.
 */
const OPTIONAL_KIT_UNITS: readonly CoreUnit[] = [kitChatUnit, kitKnowledgeUnit]
const registeredIds = new Set(kit.units.map(unit => unit.id))
const leftOutTypes = new Set(
  OPTIONAL_KIT_UNITS.filter(unit => !registeredIds.has(unit.id)).flatMap(unit =>
    Object.keys(unit.jobHandlers ?? {})
  )
)

describe('job dispatch over the units', () => {
  it('has exactly one handler for every job type the envelope knows', () => {
    const declared = new Map<string, string[]>()
    for (const unit of kit.units) {
      for (const type of Object.keys(unit.jobHandlers ?? {})) {
        declared.set(type, [...(declared.get(type) ?? []), unit.id])
      }
    }
    const problems = JOB_TYPES.flatMap(type => {
      const owners = declared.get(type) ?? []
      if (owners.length === 0 && leftOutTypes.has(type)) return []
      return owners.length === 1 ? [] : [`${type}: handled by [${owners.join(', ')}]`]
    })
    const unknown = [...declared.keys()].filter(type => !JOB_TYPES.includes(type as never))
    expect(problems).toEqual([])
    expect(unknown).toEqual([])
  })

  it('keeps the old table on a collision: the later handler runs, the first unit owns the type', () => {
    // No installed unit collides (`pnpm plugin check` refuses one), so fixtures pin the rule the
    // consumer has always had: handlers spread core-then-units (the last wins), ownership the first
    // governed unit to declare the type (`unitOfJob` was `serverUnits.find`).
    const handler = (id: string) => Object.assign(async () => {}, { id })
    const unit = (id: string, kind: CoreUnit['kind']): CoreUnit => ({
      id,
      kind,
      jobHandlers: { shared: handler(id), [`${id}.own`]: handler(id) },
    })
    const kitUnit = unit('kit:test', 'kit')
    const first = unit('first', 'plugin')
    const second = unit('second', 'domain')
    const dispatch = jobDispatchOf([kitUnit, first, second])
    expect((dispatch.handlers.shared as unknown as { id: string }).id).toBe('second')
    expect(dispatch.unitOf('shared')?.id).toBe('first')
    expect(dispatch.unitOf('kit:test.own')?.id).toBe('kit:test')
    expect(dispatch.unitOf('nobody')).toBeUndefined()
    // A kit unit declaring a unit's type after it never takes the type over.
    expect(jobDispatchOf([first, kitUnit]).unitOf('shared')?.id).toBe('first')
  })

  it('never applies the kill switch to a kit job', () => {
    const dispatch = jobDispatchOf(kit.units)
    for (const unit of kit.units.filter(u => u.kind === 'kit')) {
      for (const type of Object.keys(unit.jobHandlers ?? {})) {
        expect(dispatch.unitOf(type)?.id, type).toBe(unit.id)
        expect(ownerUnitId(dispatch.unitOf(type)), type).toBeUndefined()
      }
    }
    for (const unit of serverUnits) {
      for (const type of Object.keys(unit.jobHandlers ?? {})) {
        expect(ownerUnitId(dispatch.unitOf(type)), type).toBe(unit.id)
      }
    }
  })
})

describe('the kit units', () => {
  it('come first, then exactly the installed plugins and domains', () => {
    // Every kit unit but an optional one the app left out, in the kit's order.
    const registered = KIT_IDS.filter(
      id => registeredIds.has(id) || !OPTIONAL_KIT_UNITS.some(unit => unit.id === id)
    )
    const ids = kit.units.map(u => u.id)
    expect(ids.slice(0, registered.length)).toEqual(registered)
    expect(kit.units.filter(isGovernedUnit)).toEqual([...serverUnits])
  })

  it('appear in no list an app governs', () => {
    for (const id of KIT_IDS) {
      expect(unitAccessDefaults(kit.units).map(u => u.id)).not.toContain(id)
      expect(grantableUnits(kit.units).map(u => u.id)).not.toContain(id)
    }
  })
})

describe('cron tasks', () => {
  it('every unit task says whether it runs per organisation or for all of them', () => {
    const undeclared = Object.entries(scheduledTasksOf(kit.units)).flatMap(([cron, tasks]) =>
      tasks.filter(task => !declaresTenancy(task)).map(task => `${cron}: ${task.name}`)
    )
    expect(undeclared).toEqual([])
  })

  it("moves every kit unit's hourly task to the expression a kit unit moved the sweep to", () => {
    const task = (name: string): ScheduledTask => ({ name, allTenants: true, run: async () => {} })
    const agents: CoreUnit = {
      id: KIT_UNIT_IDS.agents,
      kind: 'kit',
      kitHourlyCron: '*/10 * * * *',
      scheduledTasks: { '*/10 * * * *': [task('sweep')] },
    }
    const integrations: CoreUnit = {
      id: KIT_UNIT_IDS.integrations,
      kind: 'kit',
      scheduledTasks: { [KIT_HOURLY_CRON]: [task('health')], '0 4 * * *': [task('prune')] },
    }
    // A plugin's or a domain's own `16 * * * *` is its own: it stays there.
    const domain: CoreUnit = {
      id: 'dispatch',
      kind: 'domain',
      scheduledTasks: { [KIT_HOURLY_CRON]: [task('poll')] },
    }
    const byCron = (units: CoreUnit[]) =>
      Object.fromEntries(
        Object.entries(scheduledTasksOf(units)).map(([cron, ts]) => [cron, ts.map(t => t.name)])
      )
    expect(byCron([agents, integrations, domain])).toEqual({
      '*/10 * * * *': ['sweep', 'health'],
      '0 4 * * *': ['prune'],
      [KIT_HOURLY_CRON]: ['poll'],
    })
    expect(kitHourlyCronOf([integrations, domain])).toBe(KIT_HOURLY_CRON)
    expect(byCron([integrations])).toEqual({
      [KIT_HOURLY_CRON]: ['health'],
      '0 4 * * *': ['prune'],
    })
    expect(scheduledEntries([agents, integrations]).map(e => [e.unit, e.cron])).toEqual([
      [KIT_UNIT_IDS.agents, '*/10 * * * *'],
      [KIT_UNIT_IDS.integrations, '*/10 * * * *'],
      [KIT_UNIT_IDS.integrations, '0 4 * * *'],
    ])

    // The assembled list says the same: each kit unit's hourly key is the moved expression, so an
    // app's own test reading `kit.units[].scheduledTasks` sees what runs; a domain's stays.
    const joined = checkedUnits('kitUnits', [agents, integrations, domain])
    expect(joined.map(u => Object.keys(u.scheduledTasks ?? {}))).toEqual([
      ['*/10 * * * *'],
      ['0 4 * * *', '*/10 * * * *'],
      [KIT_HOURLY_CRON],
    ])
    expect(joined[1]?.scheduledTasks?.['*/10 * * * *']?.map(t => t.name)).toEqual(['health'])
    expect(byCron([...joined])).toEqual(byCron([agents, integrations, domain]))
    // Nothing moved: the list and its units are the ones given.
    const unmoved = [{ ...agents, kitHourlyCron: KIT_HOURLY_CRON }, integrations]
    expect(checkedUnits('kitUnits', unmoved)).toBe(unmoved)
    // A kit unit that already runs tasks there keeps them first.
    const both: CoreUnit = {
      ...integrations,
      scheduledTasks: { '*/10 * * * *': [task('own')], [KIT_HOURLY_CRON]: [task('health')] },
    }
    expect(
      checkedUnits('kitUnits', [agents, both])[1]?.scheduledTasks?.['*/10 * * * *']?.map(
        t => t.name
      )
    ).toEqual(['own', 'health'])
  })

  it('requires the choice in the type', () => {
    const run = async () => {}
    // @ts-expect-error — a task with neither choice does not compile
    const neither: ScheduledTask = { name: 'neither', run }
    // @ts-expect-error — nor one claiming both
    const both: ScheduledTask = { name: 'both', perTenant: true, allTenants: true, run }
    const plugin: Pick<AnyServerPlugin, 'scheduledTasks'> = {
      // @ts-expect-error — a plugin's slot refuses one
      scheduledTasks: { '0 * * * *': [{ name: 'plain', run }] },
    }
    const domain: Pick<DomainDefinition, 'scheduledTasks'> = {
      // @ts-expect-error — and so does a domain's
      scheduledTasks: { '0 * * * *': [{ name: 'plain', run }] },
    }
    const fine: ScheduledTask[] = [
      { name: 'span', allTenants: true, run },
      { name: 'each', perTenant: true, run },
    ]
    expect([neither, both, plugin, domain, fine].every(Boolean)).toBe(true)
    expect(declaresTenancy(neither)).toBe(false)
    expect(fine.every(declaresTenancy)).toBe(true)
  })
})
