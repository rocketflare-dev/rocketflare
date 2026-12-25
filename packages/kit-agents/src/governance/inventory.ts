/**
 * The unit inventory: for the kit's core, each installed plugin and each app domain, the tools it
 * contributes (with `egress`, `readsContent`, approval and surfaces), its agents (with the tier of
 * the tools they are offered and any `maxAutonomy`), its crons, the events it emits and handles,
 * its `dependsOn` data flows and where it is reached from outside the app shell — and every set
 * judged by the autonomy tier and the trifecta
 * (`@rocketflare/kit-ai/tool-loop/internal/governance`).
 *
 * Nothing is declared for it: it is read off the same evaluated unit list every registry reads
 * (`units/server.ts`) and the tools each builder RETURNS. Two readers, one builder:
 * `GET /api/agents/inventory` (Settings → Domains → Agents and tools, the CLI's `agents
 * inventory`) builds it with the admin's own database and every flag on; the gate
 * (`packages/kit-testkit/checks/config/tool-governance.test.ts`, `pnpm plugin check` through `scripts/tool-egress.ts`)
 * builds it with the no-database stub context the egress check uses.
 */

import type { AgentToolContext, ToolSourceUnit } from '@rocketflare/kit-ai/knowledge/tools'
import { installedToolUnits } from '@rocketflare/kit-ai/knowledge/tools/internal/tool-units'
import { TOOL_SURFACES, type Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { buildUnitTools, stubToolContext } from '@rocketflare/kit-ai/tool-loop/internal/egress'
import { egressAcceptedReason } from '@rocketflare/kit-ai/tool-loop/internal/egress-guard'
import {
  approvedAlways,
  assessToolSet,
  surfaceToolSet,
} from '@rocketflare/kit-ai/tool-loop/internal/governance'
import {
  hasApprovalGate,
  mcpWithoutApproval,
  mcpWithoutApprovalProblem,
} from '@rocketflare/kit-ai/tool-loop/internal/surfaces'
import type {
  AutonomyLimit,
  InventoryAgent,
  InventoryPublicFunction,
  InventorySurface,
  InventoryTool,
  InventoryUnit,
  ToolSetAssessment,
  UnitInventoryResponse,
} from '@rocketflare/kit-contracts/ai/governance'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { AppAbility } from '@rocketflare/kit-contracts/registry/permissions'
import { type Actor, actorOrPublic } from '@rocketflare/kit-core/permissions/internal/actor'
import { assertCan } from '@rocketflare/kit-core/permissions/internal/assert-can'
import type { ConfigLoader } from '@rocketflare/kit-core/platform/host'
import { isGovernedUnit } from '@rocketflare/kit-core/units/units'
import { type AgentDirectory, type AnyAgentEntry, agentDefinitions } from '../definition'
import { listAutonomyLimits } from './autonomy-limits'

/** One tool's facts as the inventory lists them. */
export function inventoryTool(tool: Tool): InventoryTool {
  return {
    name: tool.name,
    writes: tool.sideEffects === true,
    egress: typeof tool.egress === 'boolean' ? tool.egress : null,
    readsContent: tool.readsContent !== false,
    approval: approvedAlways(tool) ? 'always' : hasApprovalGate(tool) ? 'conditional' : 'none',
    egressGuard: tool.egressGuard
      ? { urlInput: tool.egressGuard.urlInput, urlFrom: [...tool.egressGuard.urlFrom] }
      : null,
    egressAccepted: egressAcceptedReason(tool),
    mcpWithoutApproval: mcpWithoutApproval(tool),
    mcpWithoutApprovalProblem: mcpWithoutApprovalProblem(tool),
    surfaces: TOOL_SURFACES.filter(s => surfaceToolSet([tool], s).length > 0) as InventorySurface[],
  }
}

/** One agent against the tools it is offered (`ctx.tools`: every unit's agents-surface tools). */
export function inventoryAgent(
  agent: AnyAgentEntry,
  offered: readonly Tool[],
  tenantMaxAutonomy: InventoryAgent['tenantMaxAutonomy'] = null
): InventoryAgent {
  const max = agent.meta.maxAutonomy
  const a = assessToolSet(offered, max ? { maxAutonomy: max } : {})
  return {
    key: agent.meta.key,
    title: agent.meta.title,
    ...(max && { maxAutonomy: max }),
    offeredTier: a.tier,
    mayExceed: a.autonomyExceeded,
    triggers: [...new Set((agent.triggers ?? []).map(t => String(t.event)))],
    tenantMaxAutonomy,
  }
}

/**
 * The functions one unit publishes to the others, with their callers: read from source by
 * `packages/kit-tools/bin/unit-doors.mjs` into the app's `units/public-functions.json` (a Worker cannot read its
 * source, and a bundled function does not know the name it was exported under), whose `units`
 * the app hands in. The config test fails when the file no longer matches the source.
 */
interface UnitPublicFunctions {
  readonly unit: string
  readonly functions: readonly { readonly name: string; readonly callers: readonly string[] }[]
}

function publicFunctionsOf(
  doors: readonly UnitPublicFunctions[],
  unitId: string
): InventoryPublicFunction[] {
  const door = doors.find(d => d.unit === unitId)
  return door ? door.functions.map(f => ({ name: f.name, callers: [...f.callers] })) : []
}

/**
 * What the inventory reads from a unit beside its tools: where it is reached from outside the app
 * shell, and the events its shared half declares.
 */
export interface InventorySourceUnit extends ToolSourceUnit {
  readonly mounts?: readonly unknown[]
  readonly publicMounts?: readonly unknown[]
  /** Its outside mounts: an authed one counts as `api`, a public one as `public`. */
  readonly outsideMounts?: readonly { readonly access: 'public' | 'authed' }[]
  readonly shared?: { readonly events?: Readonly<Record<string, unknown>> }
}

/** Where a unit is reached from outside the app shell. */
function unitSurfaces(unit: InventorySourceUnit | null, tools: readonly Tool[]): string[] {
  const out: string[] = []
  const outside = unit?.outsideMounts ?? []
  if (unit?.mounts?.length || outside.some(m => m.access === 'authed')) out.push('api')
  if (unit?.publicMounts?.length || outside.some(m => m.access === 'public')) out.push('public')
  if (unit?.publicSites) out.push('sites')
  if (unit?.emailHandlers?.length) out.push('email')
  if (surfaceToolSet(tools as Tool[], 'mcp').length > 0) out.push('mcp')
  return out
}

/**
 * The context every builder is called with: a request's (`ctx`), or the gate's stub (no database),
 * whose config the app's loader validates (`loadConfig`, `kit.config`).
 */
type InventoryToolContext =
  | { ctx: AgentToolContext; loadConfig?: undefined }
  | { ctx?: undefined; loadConfig: ConfigLoader }

type InventoryOptions = InventoryToolContext & InventoryOptionsBase

interface InventoryOptionsBase {
  /**
   * The app's units (`kit.units`): the governed ones are listed, each with what its builder
   * returns; the kit's own appear only as `core`, whose tools are the kit's list.
   */
  units: readonly InventorySourceUnit[]
  contracts: KitContracts
  /** The app's agents (`registry.ts` `agentDirectory`), each listed under the unit that owns it. */
  agents: AgentDirectory
  /** This organisation's autonomy limits (`autonomy_limits`). Default: none (the gate). */
  limits?: readonly AutonomyLimit[]
  /**
   * The app's public functions (`units/public-functions.json` `units`). Default: none listed —
   * the gate's findings read none.
   */
  publicFunctions?: readonly UnitPublicFunctions[]
}

/** The whole inventory, every set judged. */
export async function buildInventory(options: InventoryOptions): Promise<UnitInventoryResponse> {
  const units = options.units.filter(isGovernedUnit)
  const agents = options.agents
  const built = await buildUnitTools(
    installedToolUnits(units),
    options.ctx ?? stubToolContext(options, options.loadConfig)
  )
  const byUnit = new Map(built.map(b => [b.unit.id, b]))
  const all = built.flatMap(b => b.tools ?? [])
  const offered = surfaceToolSet(all, 'agents')
  const limitOf = (scope: AutonomyLimit['scope'], key: string) =>
    options.limits?.find(l => l.scope === scope && l.key === key)?.maxAutonomy ?? null
  const agentsOf = (id: string) =>
    agentDefinitions(agents)
      .filter(a => agents.unitOf(a.meta.key) === id)
      .map(a => inventoryAgent(a, offered, limitOf('agent', a.meta.key)))
  const readBy = (id: string) => units.filter(u => (u.dependsOn ?? []).includes(id)).map(u => u.id)

  const entry = (
    id: string,
    kind: InventoryUnit['kind'],
    unit: InventorySourceUnit | null
  ): InventoryUnit => {
    const b = byUnit.get(id)
    const tools = b?.tools ?? []
    return {
      id,
      kind,
      dependsOn: [...(unit?.dependsOn ?? [])],
      readBy: readBy(id),
      tools: tools.map(inventoryTool),
      agents: agentsOf(id),
      crons: Object.entries(unit?.scheduledTasks ?? {}).flatMap(([cron, tasks]) =>
        tasks.map(task => ({ cron, task: task.name }))
      ),
      events: {
        emits: Object.keys(unit?.shared?.events ?? {}),
        handles: [...new Set((unit?.eventHandlers ?? []).map(h => String(h.event)))],
      },
      surfaces: unitSurfaces(unit, tools),
      publicFunctions: publicFunctionsOf(options.publicFunctions ?? [], id),
      tenantMaxAutonomy: limitOf('domain', id),
      assessment: assessToolSet(tools),
      unreadable: b?.error ?? null,
    }
  }

  return {
    units: [
      entry(CORE_UNIT_ID, 'core', null),
      ...units.map(u => entry(u.id, u.kind === 'domain' ? 'domain' : 'plugin', u)),
    ],
    surfaces: {
      chat: assessToolSet(surfaceToolSet(all, 'chat')),
      agents: assessToolSet(offered),
    },
    // Refused at run time since kit 0.51 (`@rocketflare/kit-ai/tool-loop/internal/governance`);
    // there is no warn-only mode.
    trifectaEnforcement: 'refuse',
  }
}

/**
 * The context the inventory route builds with: the admin's own database, configuration, bindings
 * and platform, so a builder that reads its settings row answers, but every flag on and every
 * permission granted, so each returns the most it ever would. The tools are built, never run.
 */
interface InventoryContextBase
  extends Pick<AgentToolContext, 'db' | 'cfg' | 'env' | 'platform' | 'units' | 'contracts'> {
  tenantId: string
  userId: string
  /** The admin who asked; the tools are built, never run, so none stands in as the public. */
  actor?: Actor
}

function inventoryToolContext(base: InventoryContextBase): AgentToolContext {
  return {
    db: base.db,
    cfg: base.cfg,
    env: base.env,
    platform: base.platform,
    actor: actorOrPublic(base.actor),
    scope: { tenantId: base.tenantId, userId: base.userId, groupIds: [], bypass: true },
    can: () => true,
    features: [...base.contracts.features.FEATURE_KEYS],
    requesterUrls: new Set<string>(),
    requester: { userId: base.userId, role: 'owner', isAdmin: true, groups: [] },
    units: base.units,
    contracts: base.contracts,
  }
}

/**
 * One organisation's inventory (`GET /api/agents/inventory`): built with {@link inventoryToolContext}
 * over the admin's own database, with the organisation's autonomy limits beside each set. Admin+
 * only — it names every tool and what it can reach — so `manage Group` is asserted from `ability`
 * first (403), the subject Settings → Domains is guarded by.
 */
export async function tenantInventory(
  base: InventoryContextBase & {
    ability: Pick<AppAbility, 'can'>
    agents: AgentDirectory
    units: readonly InventorySourceUnit[]
    contracts: KitContracts
    /** The app's public functions (`units/public-functions.json` `units`): required here. */
    publicFunctions: readonly UnitPublicFunctions[]
  }
): Promise<UnitInventoryResponse> {
  assertCan(base.ability, 'manage', 'Group')
  return buildInventory({
    agents: base.agents,
    units: base.units,
    contracts: base.contracts,
    publicFunctions: base.publicFunctions,
    ctx: inventoryToolContext(base),
    limits: await listAutonomyLimits(base.db, base.tenantId),
  })
}

/**
 * What the gate reports for one finding: a set that breaks the trifecta, an agent's ceiling, or a
 * tool whose `mcp.withoutApproval` does not hold.
 */
interface GovernanceFinding {
  /** `chat_context` is kit-tools' own: a chat context whose kind or tools nothing answers to. */
  kind: 'trifecta' | 'autonomy' | 'mcp_approval' | 'chat_context'
  /** The tool, for an `mcp_approval` or `chat_context` finding. */
  tool?: string
  /** The unit, or `chat` / `agents` for a surface's whole set. */
  unit: string
  unitKind?: InventoryUnit['kind']
  /** The agent, for an `autonomy` finding. */
  agent?: string
  assessment?: ToolSetAssessment
  message: string
}

/**
 * The gate's findings over an inventory: every unit set and surface set that breaks the trifecta,
 * and every agent whose `maxAutonomy` is below the tier of the tools it is offered. The first
 * FAILS the gate and `plugin check` (and is refused at run time); the second is a warning, because
 * only run time can prove a loop really hands the model those tools.
 */
export function governanceFindings(inventory: UnitInventoryResponse): GovernanceFinding[] {
  const out: GovernanceFinding[] = []
  const trifectaOf = (u: InventoryUnit) => {
    const a = u.assessment
    if (!a.trifecta.violated) return
    out.push({
      kind: 'trifecta',
      unit: u.id,
      unitKind: u.kind,
      assessment: a,
      message:
        `${u.kind} ${u.id} holds organisation content (${a.trifecta.readers.join(', ')}) and egress that ` +
        `nothing answers — no approval, source rule or recorded acceptance ` +
        `(${a.trifecta.egress.join(', ')}) — in one tool set`,
    })
  }
  for (const u of inventory.units) trifectaOf(u)
  for (const u of inventory.units) {
    for (const { name, mcpWithoutApprovalProblem: problem } of u.tools) {
      if (!problem) continue
      const message = `${u.kind} ${u.id}'s tool ${name}: its mcp.withoutApproval ${problem}`
      out.push({ kind: 'mcp_approval', unit: u.id, unitKind: u.kind, tool: name, message })
    }
  }
  // Across units: chat's and the agents' sets join every unit's tools, so an egress tool meets
  // the core knowledge tools there. Reported against the unit that owns the egress tool, once.
  const owner = new Map(inventory.units.flatMap(u => u.tools.map(t => [t.name, u] as const)))
  const reported = new Set(out.filter(f => f.kind === 'trifecta').map(f => f.unit))
  for (const [surface, a] of Object.entries(inventory.surfaces)) {
    if (!a.trifecta.violated) continue
    for (const tool of a.trifecta.egress) {
      const u = owner.get(tool)
      if (!u || reported.has(u.id)) continue
      reported.add(u.id)
      out.push({
        kind: 'trifecta',
        unit: u.id,
        unitKind: u.kind,
        assessment: a,
        message:
          `${u.kind} ${u.id}'s tool ${tool} sends data out with no approval, source rule or ` +
          `recorded acceptance, and ${surface}'s ` +
          `tool set also holds organisation content (${a.trifecta.readers.join(', ')})`,
      })
    }
  }
  for (const u of inventory.units) {
    for (const a of u.agents) {
      if (!a.mayExceed) continue
      out.push({
        kind: 'autonomy',
        unit: u.id,
        unitKind: u.kind,
        agent: a.key,
        message:
          `the agent ${a.key} asserts maxAutonomy '${a.maxAutonomy}', but the tools it is ` +
          `offered compute to '${a.offeredTier}': a loop that hands them all to the model is ` +
          'refused at run time',
      })
    }
  }
  return out
}
