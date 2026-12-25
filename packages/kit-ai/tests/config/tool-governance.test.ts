/**
 * The autonomy tier and the trifecta (`../../src/tool-loop/internal/governance.ts`, kit-agents'
 * `governance/inventory.ts`): a tool set is judged by CALLING each `tools(ctx)` and reading the
 * values; a set that breaks the trifecta is refused at run time, and an agent whose `maxAutonomy`
 * is below what it is offered is flagged. The judgement over the app's own units is the app's
 * (`packages/kit-testkit/checks/config/tool-governance.test.ts`), and plugin check's static half kit-tools'
 * (`packages/kit-tools/tests/config/plugin-check-governance.test.ts`).
 */

import { agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { contracts } from '@kit-app/shared/contracts'
import type { AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import {
  buildInventory,
  governanceFindings,
  inventoryAgent,
  inventoryTool,
} from '@rocketflare/kit-agents/governance/inventory'
import type { ServerUnit } from '@rocketflare/kit-sdk/plugin-types'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { Tool } from '../../src/tool-loop/agent-loop'
import {
  AgentAutonomyExceededError,
  AgentTrifectaError,
  admitAgentTools,
  assessToolSet,
  autonomyTier,
  refuseChatTrifecta,
  surfaceToolSet,
  trifecta,
} from '../../src/tool-loop/internal/governance'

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

describe('the inventory of the composed units', () => {
  it('starts with core and refuses a trifecta', async () => {
    const inventory = await buildInventory({
      loadConfig,
      units: testHost.units,
      contracts: testHost.contracts,
      agents: agentDirectory,
    })
    expect(inventory.units[0]?.id).toBe('core')
    expect(inventory.trifectaEnforcement).toBe('refuse')
    expect(governanceFindings(inventory)).toBeInstanceOf(Array)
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

  it('a predicate beside requiresApproval: true is a conditional gate, as the loop runs it', () => {
    const both = { requiresApproval: true, requiresApprovalWhen: () => false } as const
    expect(autonomyTier([writer('w', both)])).toEqual({ tier: 'act', raisedBy: ['w'] })
    expect(assessToolSet([reader(), sender('s', both)]).trifecta).toMatchObject({
      violated: true,
      egress: ['s'],
    })
    expect(inventoryTool(sender('s', both)).approval).toBe('conditional')
    expect(inventoryTool(sender('s', { requiresApproval: true })).approval).toBe('always')
    expect(() =>
      admitAgentTools({ key: 'k', maxAutonomy: 'approve' }, [writer('w', both)], silent)
    ).toThrow(AgentAutonomyExceededError)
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

  it('answers nothing in chat or an agent with mcp.withoutApproval, which is for MCP alone', () => {
    const mcp = { withoutApproval: 'Connected apps ask before each send.' }
    const sometimes = sender('s', { requiresApprovalWhen: () => true, mcp })
    expect(assessToolSet([reader(), sometimes]).trifecta.violated).toBe(true)
    expect(inventoryTool(sometimes)).toMatchObject({
      mcpWithoutApproval: mcp.withoutApproval,
      mcpWithoutApprovalProblem: null,
    })
  })

  it('reports an mcp.withoutApproval that does not hold, by tool', async () => {
    const lying = {
      withoutApproval: 'Connected apps ask.',
      annotations: { readOnlyHint: true },
    }
    const inventory = await buildInventory({
      loadConfig,
      agents: agentDirectory,
      units: [
        unit('sales', [
          writer('honest', { requiresApproval: true, mcp: { withoutApproval: 'They ask.' } }),
          writer('lying', { requiresApproval: true, mcp: lying }),
        ]),
      ],
      contracts,
    })
    expect(governanceFindings(inventory).filter(f => f.kind === 'mcp_approval')).toEqual([
      expect.objectContaining({ unit: 'sales', unitKind: 'domain', tool: 'lying' }),
    ])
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

  it('judges chat with its approval-gated tools, which chat asks a person about, and MCP without them', () => {
    const gated = sender('s', { requiresApproval: true })
    expect(surfaceToolSet([reader(), gated], 'chat').map(t => t.name)).toEqual(['notes_read', 's'])
    expect(surfaceToolSet([reader(), gated], 'agents')).toHaveLength(2)
    expect(surfaceToolSet([reader(), gated], 'mcp').map(t => t.name)).toEqual(['notes_read'])
    expect(trifecta(surfaceToolSet([reader(), gated], 'chat')).violated).toBe(false)
    expect(inventoryTool(gated).surfaces).toEqual(['chat', 'agents'])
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
