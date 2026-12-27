/**
 * The built-in agent tools — what the runtime puts on `ctx.tools`, tenant-scoped to
 * the run. Three always, and they answer the three questions an agent has about the knowledge base:
 * `list_documents` — what is in it; `search_knowledge` — which passages match these words (whole
 * passages, grouped by document); `get_document` — the full text of one, by window. Each answers
 * in JSON, and each dead end (no match, unknown id, no embeddings provider) answers with an
 * `error`/`hint` the model can act on plus, where useful, the documents that DO exist — a tool
 * that says only "nothing found" makes a model invent. An app appends its own tools to
 * `buildAgentTools`; an agent on `runToolLoop` passes `[...ctx.tools, ...own, terminal]`.
 * Every caller asks through `toolsFor(surface, ctx)`, which filters that one list for the surface
 * asking — chat, agents or the MCP server (`../../tool-loop/internal/surfaces.ts`).
 *
 * Every numeric input is `z.coerce.number()`: small models — the Workers AI floor among them — hand
 * back tool arguments with the numbers as strings (`"offset": "29525"`), and rejecting that wastes
 * a turn on a validation error the model often cannot diagnose. Coerce what is unambiguous; keep
 * the bounds.
 */

import { KNOWLEDGE_TOOLS } from '@rocketflare/kit-contracts/ai/embeddings'
import { MCP_TOOL_NAME_PATTERN } from '@rocketflare/kit-contracts/mcp'
import { started } from '@rocketflare/kit-core/db/internal/in-order'
import { tenantFeatures } from '@rocketflare/kit-core/features/internal/features'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access-sql'
import { isGovernedUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import type { Tool, ToolSurface } from '../../tool-loop/agent-loop'
import type { AgentToolContext, ToolSourceUnit } from '../../tool-loop/internal/context'
import { refuseUnansweredEgress } from '../../tool-loop/internal/egress-required'
import { refuseChatTrifecta } from '../../tool-loop/internal/governance'
import {
  guardMcpEgress,
  limitSurfaceTools,
  mayBeLimited,
  unitAutonomyLimits,
} from '../../tool-loop/internal/surface-limits'
import {
  hasApprovalGate,
  offeredOn,
  realTool,
  standingFor,
} from '../../tool-loop/internal/surfaces'
import { getDocumentTool } from './get-document'
import { listDocumentsTool } from './list-documents'
import { lookupFactsTool } from './lookup-facts'
import { searchKnowledgeTool } from './search-knowledge'

export type { AgentToolContext, ToolSourceUnit } from '../../tool-loop/internal/context'
export { summariseToolResult } from './internal/event-summary'

/**
 * Every built-in tool a run gets on `ctx.tools`, in the order an agent normally needs them —
 * followed by whatever the installed plugins add, which is how a plugin makes its own data
 * answerable without every agent importing it. A plugin tool is built from the same `ctx`, so it
 * is bound to the run's tenant and access scope like the three above.
 *
 * The list is UNFILTERED — every surface's tools. Callers use {@link toolsFor}; this is the one
 * place an app appends a kit-wide tool of its own.
 *
 * A plugin's `tools` may be ASYNC, and that is what lets it answer per tenant: it reads its
 * own settings row for `ctx.scope.tenantId` and returns `[]` when the tenant has not turned it on,
 * so the model never sees a tool that could only fail. **A builder that throws is logged and
 * skipped** — one broken plugin must not take chat or every agent run down with it.
 *
 * **A tool with no `egress` answer is refused**: this throws `ToolEgressUnansweredError`, naming
 * the tool and its unit, and nothing runs (`../../tool-loop/internal/egress-required.ts`). The gate
 * fails such a tool first, so only one the gate never saw reaches this.
 */
export async function buildAgentTools(ctx: AgentToolContext): Promise<Tool[]> {
  const { tools, owners } = await assembleAgentTools(ctx)
  refuseUnansweredEgress(tools, name => owners.get(name) ?? 'core')
  return tools
}

/**
 * {@link buildAgentTools} without the `egress` refusal, and with the unit each tool came from —
 * for the readers that LIST tools rather than run them (the egress check itself, the MCP settings
 * listing), so a tool without an answer is shown to fix rather than hiding the rest.
 */
export async function assembleAgentTools(
  ctx: AgentToolContext
): Promise<{ tools: Tool[]; owners: Map<string, string> }> {
  const log = loggerFor(ctx.cfg, {})
  const units = openUnits(ctx)
  // The units' builders, the kit units' (integrations) and the knowledge tools' reads start together.
  const [contributed, knowledge, kitBuilt] = await Promise.all([
    Promise.allSettled(units.map(async p => (await pluginTools(p, ctx)) ?? [])),
    knowledgeTools(ctx, units, log),
    buildKitUnitTools(ctx),
  ])
  const owners = new Map<string, string>()
  const fromPlugins = admittedPluginTools(
    contributed.map((result, i) => {
      const pluginId = units[i]?.id ?? 'unknown'
      if (result.status === 'fulfilled') {
        for (const tool of result.value) if (!owners.has(tool.name)) owners.set(tool.name, pluginId)
        return { pluginId, tools: result.value }
      }
      loggerFor(ctx.cfg, { pluginId }).warn(
        { err: result.reason },
        'plugin tools failed; its tools are left out of this run'
      )
      return { pluginId, tools: [] }
    }),
    (pluginId, tool, problem) =>
      loggerFor(ctx.cfg, { pluginId }).warn({ tool }, `plugin tool left out: ${problem}`)
  )
  const fromKitUnits = admitKitUnitTools(
    ctx,
    kitBuilt,
    new Set([...knowledge, ...fromPlugins].map(t => t.name))
  )
  for (const { tool, owner } of fromKitUnits) owners.set(tool.name, owner)
  const tools = [...knowledge, ...fromPlugins, ...fromKitUnits.map(({ tool }) => tool)]
  for (const name of CORE_TOOL_NAMES) owners.set(name, 'core')
  for (const tool of tools) toolOwners.set(tool, owners.get(tool.name) ?? 'core')
  return { tools, owners }
}

type KitUnitBuild = {
  readonly units: readonly AgentToolContext['units'][number][]
  readonly built: PromiseSettledResult<Tool[]>[]
}

/** The kit units' builders, started with the others ({@link admitKitUnitTools} admits their names). */
async function buildKitUnitTools(ctx: AgentToolContext): Promise<KitUnitBuild> {
  const units = ctx.units.filter(unit => unit.kind === 'kit' && unit.tools)
  const built = await Promise.allSettled(
    units.map(async unit => (await pluginTools(unit, ctx)) ?? [])
  )
  return { units, built }
}

/**
 * The tools a KIT unit contributes through its own `tools` builder (`kit:integrations`, whose
 * tools are the ones the plugins' and domains' integrations declare). Each tool is owned by the
 * unit that declared it, which the builder says with {@link ownTool}, else by the kit unit; names
 * are admitted by the same rule as a plugin's, and a builder that throws is logged and skipped.
 */
function admitKitUnitTools(
  ctx: AgentToolContext,
  { units: kitUnits, built }: KitUnitBuild,
  taken: ReadonlySet<string>
): { tool: Tool; owner: string }[] {
  const out: { tool: Tool; owner: string }[] = []
  const names = new Set(taken)
  built.forEach((result, i) => {
    const unit = kitUnits[i]
    if (!unit) return
    if (result.status === 'rejected') {
      loggerFor(ctx.cfg, { pluginId: unit.id }).warn(
        { err: result.reason },
        'kit unit tools failed; its tools are left out of this run'
      )
      return
    }
    for (const tool of result.value) {
      if (names.has(tool.name) || CORE_TOOL_NAMES.includes(tool.name)) continue
      names.add(tool.name)
      out.push({ tool, owner: toolOwners.get(tool) ?? unit.id })
    }
  })
  return out
}

/** Say which unit a tool built by a kit unit belongs to (an integration's tools: the declaring unit). */
export function ownTool(tool: Tool, unitId: string): Tool {
  toolOwners.set(tool, unitId)
  return tool
}

/**
 * The knowledge unit's tools, offered while it is registered (`kit:knowledge` in `ctx.units`): a
 * copy that leaves the unit out has no knowledge base, so chat, agent runs and MCP get the other
 * units' tools alone (and no plugin's `knowledgeSources` is asked). Knowledge facts ride on the
 * tenant's flag: `lookup_facts` and search's facts block. `units` are the open units, whose
 * platform sources search covers and whose `knowledgeDescription` becomes search's prompt hint.
 */
async function knowledgeTools(
  ctx: AgentToolContext,
  units: readonly ToolSourceUnit[],
  log: ReturnType<typeof loggerFor>
): Promise<Tool[]> {
  if (!knowledgeRegistered(ctx.units)) return []
  const [platformSources, features] = await Promise.all([
    pluginKnowledgeSources(units, ctx.scope, (pluginId, err) =>
      log.warn({ err, pluginId }, 'plugin knowledgeSources failed; its sources are left out')
    ),
    ctx.features ?? tenantFeatures(ctx.db, ctx.cfg, ctx, ctx.scope.tenantId),
  ])
  const facts = features.includes('knowledge-facts')
  return [
    searchKnowledgeTool(ctx, {
      platformSources,
      facts,
      recordDescriptions: units.flatMap(unit =>
        unit.knowledgeDescription?.trim() ? [unit.knowledgeDescription] : []
      ),
    }) as Tool,
    getDocumentTool(ctx) as Tool,
    listDocumentsTool(ctx) as Tool,
    ...(facts ? [lookupFactsTool(ctx) as Tool] : []),
  ]
}

/** Is the knowledge unit in this list: does the app have a knowledge base at all. */
export function knowledgeRegistered(units: readonly { readonly id: string }[]): boolean {
  return units.some(unit => unit.id === KIT_UNIT_IDS.knowledge)
}

/**
 * Could a unit's limit change this tool on chat or MCP? Only one that runs, writes or may egress
 * (a gated one too: chat asks about it, and `suggest` refuses it there). With none, the limits are
 * not read.
 */
const limitable = (tool: Tool) => !!tool.handler && mayBeLimited(realTool(tool))

/** The unit each built tool came from, by object identity (a filter keeps it). */
const toolOwners = new WeakMap<Tool, string>()

/** The unit that contributed `tool`: a plugin's or a domain's id, else `core` (an app's own too). */
export function unitOfTool(tool: Tool): string {
  return toolOwners.get(tool) ?? 'core'
}

/**
 * The units whose tools and knowledge sources this context may see, from the governed units of
 * `ctx.units` (a kit unit's tools are the core list above, never governed): the requester's
 * `domains` when some unit is closed to them, every unit when none is. With no requester, the
 * scope's `domains` when it carries them — the list the same run's knowledge reads follow: every
 * unit not turned off for work nobody requested, none for a run whose requester was since removed
 * or blocked — else every unit not in `ctx.unitsOff`. A unit closed here contributes nothing, on
 * chat, agents and MCP alike, so the model never sees a tool whose door is shut.
 */
export function openUnits(ctx: AgentToolContext): readonly ToolSourceUnit[] {
  const governed = ctx.units.filter(isGovernedUnit)
  if (ctx.requester) {
    const open = ctx.requester.domains
    return open ? governed.filter(unit => open.includes(unit.id)) : governed
  }
  const scoped = ctx.scope.domains
  if (scoped) return governed.filter(unit => scoped.includes(unit.id))
  const off = ctx.unitsOff
  return off?.size ? governed.filter(unit => !off.has(unit.id)) : governed
}

/**
 * Every name a core tool answers to, whether or not this tenant is offered it right now — and
 * whether or not the app registers the knowledge unit: the names stay reserved, so a plugin's tool
 * never takes one in a copy without knowledge.
 */
export const CORE_TOOL_NAMES: readonly string[] = Object.values(KNOWLEDGE_TOOLS)

/**
 * The plugin tools that may join the list, in plugin order. A tool is left out — reported through
 * `onDrop`, never thrown, because one bad plugin must not take chat, agents or `/mcp` down — when
 * its name is not one every surface accepts (`MCP_TOOL_NAME_PATTERN`), when it is a core tool's
 * name (a plugin must never shadow `search_knowledge`, whose visibility rules it does not share),
 * or when an earlier plugin already took it. `pnpm plugin check` refuses the same names statically;
 * this is the runtime half, for names a static read cannot see.
 */
export function admittedPluginTools(
  contributions: readonly { pluginId: string; tools: readonly Tool[] }[],
  onDrop: (pluginId: string, tool: string, problem: string) => void
): Tool[] {
  const taken = new Map<string, string>(CORE_TOOL_NAMES.map(name => [name, 'core']))
  const out: Tool[] = []
  for (const { pluginId, tools } of contributions) {
    for (const tool of tools) {
      const owner = taken.get(tool.name)
      if (!MCP_TOOL_NAME_PATTERN.test(tool.name)) {
        onDrop(pluginId, tool.name, 'the name is not 1–64 of A–Z a–z 0–9 _ -')
      } else if (owner) {
        onDrop(
          pluginId,
          tool.name,
          `the name is already ${owner === 'core' ? "a core tool's" : `'${owner}'s`}`
        )
      } else if (tool.approvalCard && !hasApprovalGate(tool)) {
        onDrop(
          pluginId,
          tool.name,
          'it has an approvalCard and no approval gate, so it would never ask'
        )
      } else {
        taken.set(tool.name, pluginId)
        out.push(tool)
      }
    }
  }
  return out
}

/**
 * The tools offered on `surface` — chat, an agent run's `ctx.tools`, or the MCP server — from the
 * one list {@link buildAgentTools} builds. A tool names its surfaces (`Tool.surfaces`, absent =
 * all); on `mcp` a terminal tool never is, nor an approval-gated one without `mcp.withoutApproval`. What a TENANT
 * exposes over MCP, and what a token's scopes allow, is the MCP server's filter on top of this.
 */
export async function toolsFor(
  surface: ToolSurface,
  ctx: AgentToolContext,
  /** Fewer of them, for a chat about one thing: before the limits and the trifecta judge the set. */
  narrow?: (tools: Tool[]) => Tool[]
): Promise<Tool[]> {
  // An agent run applies the organisation's autonomy limits in its own loop (`tightenTools`,
  // `admitAgentTools`). Chat and MCP have no agent and nobody to ask: a unit's limit makes its
  // write and egress tools refuse there instead (`../../tool-loop/internal/surface-limits.ts`).
  // The limits are read alongside the build when a unit contributes tools (the kit's knowledge
  // tools only read, so they alone never need them): one read, remembered for the invocation, which
  // MCP has already made with its member. They are applied only when a built tool could be limited.
  const limits =
    surface === 'agents' || !openUnits(ctx).some(unit => unit.tools || unit.agentTools)
      ? null
      : started(unitAutonomyLimits(ctx.db, ctx.scope.tenantId))
  const all = (await buildAgentTools(ctx))
    .filter(tool => offeredOn(tool, surface))
    .map(tool => (surface === 'agents' ? asRunsHaveIt(tool) : tool))
  const offered = narrow ? narrow(all) : all
  const tools =
    surface === 'agents' || !offered.some(limitable)
      ? offered
      : limitSurfaceTools(
          offered,
          unitOfTool,
          await (limits ?? unitAutonomyLimits(ctx.db, ctx.scope.tenantId)),
          surface
        )
  // Chat's set is judged here, per turn: the trifecta's unanswered egress tools answer
  // `trifecta_refused`. An agent's is judged in its tool loop (`ctx.admission`), where its
  // own tools join. MCP is never judged by the trifecta (the remote client runs its own loop), but
  // a tool's source rule refuses there, with no transcript to trace a URL to.
  const judged =
    surface === 'chat'
      ? refuseChatTrifecta(tools, loggerFor(ctx.cfg, {}))
      : surface === 'mcp'
        ? guardMcpEgress(tools)
        : tools
  // A refused tool is a new object: it still belongs to the unit that contributed it.
  judged.forEach((tool, i) => {
    const original = tools[i]
    if (original && tool !== original) toolOwners.set(tool, unitOfTool(original))
  })
  return judged
}

/**
 * `tool` as a run has it: asking where it {@link Tool.asksInRuns}, still its own unit's. Of one that
 * stands in for another, the other is what asks.
 */
function asRunsHaveIt(tool: Tool): Tool {
  const real = realTool(tool)
  if (!real.asksInRuns) return tool
  const asks: Tool = { ...real, requiresApproval: true, requiresApprovalWhen: undefined }
  const asking = real === tool ? asks : standingFor(tool, asks)
  toolOwners.set(asking, unitOfTool(tool))
  return asking
}

/** A plugin's tools: `tools`, or the deprecated `agentTools` it replaces when `tools` is absent. */
export function pluginTools(
  plugin: Pick<ToolSourceUnit, 'id' | 'tools' | 'agentTools'>,
  ctx: AgentToolContext
): Tool[] | Promise<Tool[]> | undefined {
  // Each unit's builder sees its OWN id, so `toolCtx(ctx).unitRole` answers for that unit.
  const own: AgentToolContext = { ...ctx, unitId: plugin.id }
  return plugin.tools ? plugin.tools(own) : plugin.agentTools?.(own)
}

/** `<plugin id>:<kind>` — what a platform source must look like (and never the core `kit:`). */
const PLATFORM_SOURCE = /^([a-z][a-z0-9-]*):\S/

/**
 * The PLATFORM sources the `search_knowledge` tool covers for this reader: the union, deduplicated
 * and in plugin order, of every plugin's `knowledgeSources(scope)`. A builder that throws is
 * reported through `onError` and contributes nothing; a source that is not `<id>:<kind>` (or is
 * `kit:`) is reported and dropped — a plugin can widen the search only onto namespaced sources.
 */
export async function pluginKnowledgeSources(
  plugins: readonly Pick<ToolSourceUnit, 'id' | 'knowledgeSources'>[],
  scope: AccessScope,
  onError: (pluginId: string, err: unknown) => void
): Promise<string[]> {
  const answers = await Promise.allSettled(
    plugins.map(async p => (await p.knowledgeSources?.(scope)) ?? [])
  )
  const out = new Set<string>()
  answers.forEach((answer, i) => {
    const pluginId = plugins[i]?.id ?? 'unknown'
    if (answer.status === 'rejected') {
      onError(pluginId, answer.reason)
      return
    }
    for (const source of answer.value) {
      const ns = PLATFORM_SOURCE.exec(source)?.[1]
      if (!ns || ns === 'kit') onError(pluginId, new Error(`not a namespaced source: "${source}"`))
      else out.add(source)
    }
  })
  return [...out]
}
