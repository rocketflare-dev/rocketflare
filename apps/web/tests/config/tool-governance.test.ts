/**
 * The autonomy tier and the trifecta at the gate (`src/api/services/ai/tools/governance.ts`,
 * `src/api/services/agents/inventory.ts`): every installed unit's tool set and chat's and the
 * agents' whole sets are built by CALLING each `tools(ctx)` with the stub context, every flag on,
 * and judged — and, for a builder the stub could not call, its `defineTool` calls are judged
 * statically. A set that breaks the trifecta FAILS here and in `pnpm plugin check`, and is refused
 * at run time (`packages/kit-agents/tests/api/agent-autonomy.test.ts`, `tests/api/egress-guard.test.ts`); an agent
 * whose `maxAutonomy` is below what it is offered is a warning, refused at run time if its loop
 * really holds those tools.
 */

import { fileURLToPath } from 'node:url'
import type { AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import {
  buildInventory,
  governanceFindings,
  inventoryAgent,
  inventoryTool,
} from '@rocketflare/kit-agents/governance/inventory'
import { installedToolUnits } from '@rocketflare/kit-ai/knowledge/tools/internal/tool-units'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { readToolEgress, stubToolContext } from '@rocketflare/kit-ai/tool-loop/internal/egress'
import {
  AgentAutonomyExceededError,
  AgentTrifectaError,
  admitAgentTools,
  assessToolSet,
  autonomyTier,
  refuseChatTrifecta,
  surfaceToolSet,
} from '@rocketflare/kit-ai/tool-loop/internal/governance'
import type { ServerUnit } from '@rocketflare/kit-sdk/plugin-types'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import {
  declaredToolEgress,
  governanceProblems,
  staticTrifectaFindings,
  unitToolDeclarations,
} from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
import { contracts } from '@rocketflare/shared/contracts'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { serverUnits } from '@/units/server'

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

const silent = { warn: () => {}, error: () => {} }

describe('the installed units', () => {
  it('fails every set that breaks the trifecta, and warns for an agent ceiling', async () => {
    const inventory = await buildInventory({
      loadConfig,
      units: testHost.units,
      contracts: testHost.contracts,
      agents: agentDirectory,
    })
    const say = (line: string) => process.stderr.write(`${line}\n`)
    const findings = governanceFindings(inventory)
    for (const f of findings.filter(f => f.kind === 'autonomy'))
      say(`warn: ${f.message} (.claude/rules/kit/tools.md)`)
    // And over the defineTool calls of a builder the stub context could not call.
    const report = await readToolEgress(
      installedToolUnits(testHost.units),
      stubToolContext(testHost, loadConfig)
    )
    const declarations = unitToolDeclarations(
      fileURLToPath(new URL('../../../..', import.meta.url)),
      serverUnits.map(u => ({ kind: u.kind, id: u.id }))
    )
    const judged = { ...report, governance: findings }
    const trifectas = [
      ...findings.filter(f => f.kind === 'trifecta'),
      ...staticTrifectaFindings(judged, declarations),
    ].map(f => `${f.message} — answer each egress tool (.claude/rules/kit/tools.md "The trifecta")`)
    expect(trifectas).toEqual([])
    expect(inventory.units[0]?.id).toBe('core')
    expect(inventory.trifectaEnforcement).toBe('refuse')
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
    const broken = await buildInventory({
      loadConfig,
      agents: agentDirectory,
      units: [unit('sales', [reader(), sender()])],
      contracts,
    })
    expect(broken.units.find(u => u.id === 'sales')?.assessment.trifecta).toEqual({
      violated: true,
      readers: ['notes_read'],
      egress: ['hook_post'],
      answered: [],
    })
    expect(governanceFindings(broken)).toContainEqual(
      expect.objectContaining({ kind: 'trifecta', unit: 'sales', unitKind: 'domain' })
    )

    const gated = await buildInventory({
      loadConfig,
      agents: agentDirectory,
      units: [unit('sales', [reader(), sender('hook_post', { requiresApproval: true })])],
      contracts,
    })
    expect(gated.units.find(u => u.id === 'sales')?.assessment.trifecta.violated).toBe(false)
    expect(governanceFindings(gated).filter(f => f.unit === 'sales')).toEqual([])
  })

  it('reads the VALUE: a tool cast with `as Tool` and no answers is a reader AND egress', () => {
    expect(assessToolSet([tool('cast')]).trifecta).toEqual({
      violated: true,
      readers: ['cast'],
      egress: ['cast'],
      answered: [],
    })
  })

  // The web-knowledge shape: a search sent to a contracted provider, and a page fetch whose URL
  // must come from the person or that search.
  const search = (extra: Partial<Tool> = {}) =>
    tool('web_search', { egress: true, readsContent: true, ...extra })
  const fetchPage = (extra: Partial<Tool> = {}) =>
    tool('fetch_page', { egress: true, readsContent: true, ...extra })
  const accepted = { egressAccepted: 'the query goes to the contracted search provider' }
  const guarded = { egressGuard: { urlInput: 'url', urlFrom: ['user', 'web_search'] } }

  it('refuses an unguarded trio and passes it once a source rule and an acceptance answer it', async () => {
    const trio = [reader(), search(), fetchPage()]
    expect(assessToolSet(trio).trifecta).toMatchObject({
      violated: true,
      egress: ['web_search', 'fetch_page'],
    })
    expect(() => admitAgentTools({ key: 'web.research' }, trio, silent)).toThrow(AgentTrifectaError)
    const broken = await buildInventory({
      loadConfig,
      agents: agentDirectory,
      units: [unit('web', trio)],
      contracts,
    })
    expect(governanceFindings(broken)).toContainEqual(
      expect.objectContaining({ kind: 'trifecta', unit: 'web' })
    )

    const answered = [reader(), search(accepted), fetchPage(guarded)]
    expect(assessToolSet(answered).trifecta).toEqual({
      violated: false,
      readers: ['notes_read', 'web_search', 'fetch_page'],
      egress: [],
      answered: ['web_search', 'fetch_page'],
    })
    expect(admitAgentTools({ key: 'web.research' }, answered, silent).trifecta.violated).toBe(false)
    const fixed = await buildInventory({
      loadConfig,
      agents: agentDirectory,
      units: [unit('web', answered)],
      contracts,
    })
    expect(governanceFindings(fixed).filter(f => f.unit === 'web')).toEqual([])
    const tools = fixed.units.find(u => u.id === 'web')?.tools ?? []
    expect(tools.find(t => t.name === 'web_search')?.egressAccepted).toBe(accepted.egressAccepted)
    expect(tools.find(t => t.name === 'fetch_page')?.egressGuard).toEqual(guarded.egressGuard)
  })

  it('an acceptance with no reason answers nothing', () => {
    expect(assessToolSet([reader(), search({ egressAccepted: '  ' })]).trifecta.violated).toBe(true)
  })

  it("chat keeps a refused tool on the list, answering 'trifecta_refused' instead of running", async () => {
    let ran = false
    const sends = sender('hook_post', {
      handler: async () => {
        ran = true
        return 'sent'
      },
    })
    const out = refuseChatTrifecta([reader(), sends], silent)
    expect(out.map(t => t.name)).toEqual(['notes_read', 'hook_post'])
    const answer = JSON.parse((await out[1]?.handler?.({})) ?? '{}')
    expect(answer).toMatchObject({ error: 'trifecta_refused', tool: 'hook_post' })
    expect(ran).toBe(false)
    // An answered set is untouched.
    const fine = [reader(), search(accepted)]
    expect(refuseChatTrifecta(fine, silent)).toEqual(fine)
  })

  it("blames the unit whose egress tool meets another unit's content in chat", async () => {
    const inventory = await buildInventory({
      loadConfig,
      agents: agentDirectory,
      units: [unit('reads', [reader('r_notes')]), unit('sends', [sender('s_post')])],
      contracts,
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
  it('fails a trifecta and warns for an agent ceiling, under the ids the matrix counts', () => {
    const problems = governanceProblems({
      governance: [
        { kind: 'trifecta', unit: 'web', unitKind: 'plugin', message: 'm' },
        { kind: 'autonomy', unit: 'sales', unitKind: 'domain', agent: 'sales.q', message: 'n' },
      ],
    })
    expect(problems.map(p => [p.severity, p.id, p.file])).toEqual([
      ['fail', 'web:trifecta', 'apps/web/src/plugins/web/'],
      ['warn', 'sales:autonomy:sales.q', 'apps/web/src/sales/'],
    ])
    expect(governanceProblems(null)).toEqual([])
  })

  // A builder that reads its settings row before it builds throws under the stub context (as a
  // web-fetching plugin does), so the values show none of its tools: its defineTool calls are
  // judged instead, so the trifecta check does not miss it.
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
      ['fail', 'web:trifecta'],
    ])
  })

  it('reads a source rule and a recorded acceptance off the defineTool calls', () => {
    const source = `
      defineTool({ name: 'web_search', egress: true, readsContent: true,
        egressAccepted: 'the query goes to the search provider', schema })
      defineTool({ name: 'fetch_page', egress: true, readsContent: true,
        egressGuard: { urlInput: 'url', urlFrom: ['user', WEB_SEARCH_TOOL] }, schema })
      defineTool({ name: 'empty', egress: true, egressAccepted: '', schema })
    `
    expect(declaredToolEgress(source).map(t => [t.name, t.answered])).toEqual([
      ['web_search', true],
      ['fetch_page', true],
      ['empty', false],
    ])
    const declarations = [
      { pluginId: 'web', kind: 'plugin', file: 'w.ts', tools: declaredToolEgress(source) },
    ]
    const report = {
      tools: [{ kind: 'core', unit: 'core', tool: 'search_knowledge', egress: false }],
      unreadable: [{ kind: 'plugin', unit: 'web', error: 'no database' }],
      governance: [],
    }
    // Only the acceptance with no reason is left to break it.
    expect(staticTrifectaFindings(report, declarations)[0]?.message).toMatch(/\(empty\)/)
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
