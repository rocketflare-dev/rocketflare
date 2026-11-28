/**
 * The autonomy tier and the trifecta at the gate (`src/api/services/agents/tools/governance.ts`,
 * `src/api/services/agents/inventory.ts`): every installed unit's tool set and chat's and the
 * agents' whole sets are built by CALLING each `tools(ctx)` with the stub context, every flag on,
 * and judged — and, for a builder the stub could not call, its `defineTool` calls are judged
 * statically. In this release a finding is a WARNING — printed here, so the gate shows it, and
 * raised by `pnpm plugin check` — never a failure; the runtime refuses an agent loop above its
 * `maxAutonomy` (`tests/api/agent-autonomy.test.ts`).
 */
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  buildInventory,
  governanceFindings,
  inventoryAgent,
  inventoryTool,
} from '@/api/services/agents/inventory'
import type { AnyAgentDefinition } from '@/api/services/agents/registry'
import { installedToolUnits, readToolEgress } from '@/api/services/agents/tools/egress'
import {
  AgentAutonomyExceededError,
  admitAgentTools,
  assessToolSet,
  autonomyTier,
  surfaceToolSet,
  TRIFECTA_ENFORCEMENT,
} from '@/api/services/agents/tools/governance'
import type { Tool } from '@/api/services/ai/agent-loop'
import type { ServerUnit } from '@/plugins/types'
import { serverUnits } from '@/units/server'
import {
  declaredToolEgress,
  governanceProblems,
  staticTrifectaFindings,
  unitToolDeclarations,
} from '../../../../scripts/lib/plugin-lib.mjs'

const tool = (name: string, extra: Partial<Tool> = {}): Tool =>
  ({
    name,
    description: name,
    schema: z.object({}),
    handler: async () => '',
    ...extra,
  }) as Tool

/** A read that returns organisation text and sends nothing out. */
const reader = (name = 'notes_read') => tool(name, { egress: false })
/** A write that stays inside the organisation and returns no text. */
const writer = (name = 'notes_save', extra: Partial<Tool> = {}) =>
  tool(name, { sideEffects: true, egress: false, readsContent: false, ...extra })
/** Egress with no content of its own. */
const sender = (name = 'hook_post', extra: Partial<Tool> = {}) =>
  tool(name, { egress: true, readsContent: false, ...extra })

const unit = (id: string, tools: Tool[], extra: Record<string, unknown> = {}) =>
  ({ id, kind: 'domain', shared: { id }, tools: () => tools, ...extra }) as unknown as ServerUnit

const silent = { warn: () => {} }

describe('the installed units', () => {
  it('warns (never fails) for every set that breaks the trifecta or an agent ceiling', async () => {
    const inventory = await buildInventory()
    const say = (line: string) => process.stderr.write(`${line}\n`)
    for (const f of governanceFindings(inventory))
      say(`warn: ${f.message} (.claude/rules/tools.md)`)
    // And over the defineTool calls of a builder the stub context could not call.
    const report = await readToolEgress(installedToolUnits())
    const declarations = unitToolDeclarations(
      fileURLToPath(new URL('../../../..', import.meta.url)),
      serverUnits.map(u => ({ kind: u.kind, id: u.id }))
    )
    const judged = { ...report, governance: governanceFindings(inventory) }
    for (const f of staticTrifectaFindings(judged, declarations))
      say(`warn: ${f.message} (.claude/rules/tools.md)`)
    expect(inventory.units[0]?.id).toBe('core')
    expect(inventory.trifectaEnforcement).toBe(TRIFECTA_ENFORCEMENT)
  })
})

describe('the autonomy tier', () => {
  it('suggest when every tool only reads, approve when every actor asks, act otherwise', () => {
    expect(autonomyTier([reader()]).tier).toBe('suggest')
    expect(autonomyTier([reader(), writer('w', { requiresApproval: true })])).toEqual({
      tier: 'approve',
      raisedBy: ['w'],
    })
    expect(autonomyTier([reader(), writer('w'), sender('s', { requiresApproval: true })])).toEqual({
      tier: 'act',
      raisedBy: ['w'],
    })
    expect(autonomyTier([]).tier).toBe('suggest')
  })

  it('counts a tool with no egress answer as egress, and a conditional gate as no gate', () => {
    expect(autonomyTier([tool('cast')]).tier).toBe('act')
    expect(autonomyTier([writer('w', { requiresApprovalWhen: () => true })]).tier).toBe('act')
  })
})

describe('the trifecta', () => {
  it('fails a set with a readsContent tool and an unapproved egress tool; approval passes it', async () => {
    const broken = await buildInventory({ units: [unit('sales', [reader(), sender()])] })
    expect(broken.units.find(u => u.id === 'sales')?.assessment.trifecta).toEqual({
      violated: true,
      readers: ['notes_read'],
      egress: ['hook_post'],
    })
    expect(governanceFindings(broken)).toContainEqual(
      expect.objectContaining({ kind: 'trifecta', unit: 'sales', unitKind: 'domain' })
    )

    const gated = await buildInventory({
      units: [unit('sales', [reader(), sender('hook_post', { requiresApproval: true })])],
    })
    expect(gated.units.find(u => u.id === 'sales')?.assessment.trifecta.violated).toBe(false)
    expect(governanceFindings(gated).filter(f => f.unit === 'sales')).toEqual([])
  })

  it('reads the VALUE: a tool cast with `as Tool` and no answers is a reader AND egress', () => {
    expect(assessToolSet([tool('cast')]).trifecta).toEqual({
      violated: true,
      readers: ['cast'],
      egress: ['cast'],
    })
  })

  it("blames the unit whose egress tool meets another unit's content in chat", async () => {
    const inventory = await buildInventory({
      units: [unit('reads', [reader('r_notes')]), unit('sends', [sender('s_post')])],
    })
    expect(inventory.surfaces.chat.trifecta.violated).toBe(true)
    expect(governanceFindings(inventory)).toContainEqual(
      expect.objectContaining({ kind: 'trifecta', unit: 'sends' })
    )
  })

  it('judges chat without its approval-gated tools, which chat never offers', () => {
    const gated = sender('s', { requiresApproval: true })
    expect(surfaceToolSet([reader(), gated], 'chat').map(t => t.name)).toEqual(['notes_read'])
    expect(surfaceToolSet([reader(), gated], 'agents')).toHaveLength(2)
    expect(inventoryTool(gated).surfaces).toEqual(['agents'])
  })
})

describe('maxAutonomy', () => {
  const agent = (maxAutonomy?: 'suggest' | 'approve') =>
    ({
      meta: { key: 'sales.qualify', title: 'Qualify', ...(maxAutonomy && { maxAutonomy }) },
      run: async () => null,
    }) as unknown as AnyAgentDefinition

  it("fails an agent asserting 'approve' that is handed an unapproved write tool", () => {
    expect(() => admitAgentTools(agent('approve').meta, [reader(), writer()], silent)).toThrow(
      AgentAutonomyExceededError
    )
    expect(
      admitAgentTools(agent('approve').meta, [writer('w', { requiresApproval: true })], silent).tier
    ).toBe('approve')
    expect(admitAgentTools(agent().meta, [writer()], silent).autonomyExceeded).toBe(false)
  })

  it('the inventory flags an agent whose ceiling is below the tools it is offered', () => {
    expect(inventoryAgent(agent('suggest'), [writer()])).toMatchObject({
      offeredTier: 'act',
      maxAutonomy: 'suggest',
      mayExceed: true,
    })
    expect(inventoryAgent(agent('suggest'), [reader()]).mayExceed).toBe(false)
  })
})

describe('plugin check — governance', () => {
  it('turns each finding into a warning under the id the matrix counts', () => {
    const problems = governanceProblems({
      governance: [
        { kind: 'trifecta', unit: 'web', unitKind: 'plugin', message: 'm' },
        { kind: 'autonomy', unit: 'sales', unitKind: 'domain', agent: 'sales.q', message: 'n' },
      ],
    })
    expect(problems.map(p => [p.severity, p.id, p.file])).toEqual([
      ['warn', 'web:trifecta', 'apps/web/src/plugins/web/'],
      ['warn', 'sales:autonomy:sales.q', 'apps/web/src/sales/'],
    ])
    expect(governanceProblems(null)).toEqual([])
  })

  // A builder that reads its settings row before it builds throws under the stub context (as a
  // web-fetching plugin does), so the values show none of its tools: its defineTool calls are
  // judged instead, so the trifecta warning does not miss it.
  const webSource = `
    export const search = defineTool({ name: 'web_search', egress: true, readsContent: false, schema })
    export const fetchPage = defineTool({ name: 'web_fetch', egress: true, schema })
  `
  const webDeclarations = () => [
    { pluginId: 'web', kind: 'plugin', file: 'w.ts', tools: declaredToolEgress(webSource) },
  ]

  it('judges the trifecta from the defineTool calls of a builder the stub could not call', () => {
    const report = {
      tools: [{ kind: 'core', unit: 'core', tool: 'search_knowledge', egress: false }],
      unreadable: [{ kind: 'plugin', unit: 'web', error: 'no database' }],
      governance: [],
    }
    const findings = staticTrifectaFindings(report, webDeclarations())
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ kind: 'trifecta', unit: 'web', unitKind: 'plugin' })
    expect(findings[0]?.message).toMatch(/web_fetch/)
    expect(governanceProblems(report, webDeclarations()).map(p => [p.severity, p.id])).toEqual([
      ['warn', 'web:trifecta'],
    ])
  })

  it('reports a statically read egress tool that meets content only in chat’s set', () => {
    const source = `defineTool({ name: 'hook_post', egress: true, readsContent: false, schema })`
    const declarations = [
      { pluginId: 'hook', kind: 'plugin', file: 'h.ts', tools: declaredToolEgress(source) },
    ]
    const report = {
      tools: [{ kind: 'core', unit: 'core', tool: 'search_knowledge', egress: false }],
      unreadable: [],
      governance: [],
    }
    expect(staticTrifectaFindings(report, declarations)[0]?.message).toMatch(/chat's/)
    // With nothing anywhere that returns content, there is no trifecta to report.
    expect(staticTrifectaFindings({ tools: [], unreadable: [] }, declarations)).toEqual([])
  })

  it('is quiet where approval gates the egress, or the value check already judged the unit', () => {
    const approved = `defineTool({ name: 'web_fetch', egress: true, requiresApproval: true, schema })`
    const declarations = [
      { pluginId: 'web', kind: 'plugin', file: 'w.ts', tools: declaredToolEgress(approved) },
    ]
    const report = { tools: [], unreadable: [], governance: [] }
    expect(staticTrifectaFindings(report, declarations)).toEqual([])
    const judged = {
      tools: [{ kind: 'plugin', unit: 'web', tool: 'web_fetch', egress: true }],
      unreadable: [],
      governance: [{ kind: 'trifecta' as const, unit: 'web', message: 'm' }],
    }
    expect(staticTrifectaFindings(judged, webDeclarations())).toEqual([])
  })
})
