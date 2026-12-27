/**
 * How each ordinary tool of an integration (`defineIntegration({ tools })`, or its `products`) may be
 * used: Always allow, Needs approval or Off, the admin's choice and under it a person's own, as an MCP
 * integration's tools have (`declared-tools.ts`). Kept in the same places, by the tool's own name
 * (`<product>.<tool>` with products).
 *
 * **With no choice made a tool is what its code says**, its own gate, card and surfaces untouched. A
 * choice replaces the gate and nothing else: the autonomy limits, an `egressGuard` and the data-leak
 * check still judge the tool that comes out (`buildAgentTools`).
 */
import type { Tool, ToolSurface } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import {
  hasApprovalGate,
  mcpWithoutApproval,
  offeredOn,
} from '@rocketflare/kit-ai/tool-loop/internal/surfaces'
import type {
  IntegrationDeclaredTools,
  IntegrationMcpToolApproval,
} from '@rocketflare/kit-contracts/integrations'
import { mcpEffectiveApproval } from '@rocketflare/kit-contracts/integrations'
import { asAppConfig } from '@rocketflare/kit-core/config/registry'
import { asAppDatabase } from '@rocketflare/kit-core/db/client'
import { BadRequestError } from '@rocketflare/kit-core/http/errors'
import { accessScopeOf } from '@rocketflare/kit-core/permissions/internal/access'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { authRequester } from '@rocketflare/kit-core/permissions/internal/member-ability'
import { MCP_TOOL_DESCRIPTION_MAX_CHARS } from './client/mcp-tool-shape'
import { delegating } from './client/running'
import { type IntegrationsScope, tenantOf } from './connections'
import { type ToolChoices, warningOf } from './declared-tools'
import type { IntegrationDefinition } from './define'
import { qualifiedTool, serversOn } from './mcp-servers'
import type { ToolRules } from './tool-rules'

/** One ordinary tool as its code wrote it, the name its choices are kept under, and its product. */
export interface NativeTool {
  readonly tool: Tool
  readonly key: string
  readonly product: string | null
}

/** Does this integration bring ordinary tools, of its own or its products'? */
export function hasNativeTools(definition: IntegrationDefinition): boolean {
  return definition.tools !== undefined || definition.products !== undefined
}

/**
 * The integration's tools as its code builds them for `ctx`: its own, or those of its products, all of
 * them or (`servers`) only those that are on. A product's tool is `<product>_<tool>` to the model.
 */
export async function buildNativeTools(
  definition: IntegrationDefinition,
  ctx: AgentToolContext,
  policy: { readonly servers?: ToolRules['servers'] } | 'all'
): Promise<NativeTool[]> {
  const client = delegating(definition.id)
  const { tools, products = {} } = definition
  if (tools) {
    return (await tools(ctx, client)).map(tool => ({ tool, key: tool.name, product: null }))
  }
  const keys =
    policy === 'all' ? Object.keys(products) : serversOn(definition, policy).map(s => `${s.key}`)
  const built = await Promise.all(
    keys.map(async product =>
      ((await products[product]?.tools(ctx, client)) ?? []).map(tool => ({
        tool: { ...tool, name: `${product}_${tool.name}` },
        key: qualifiedTool(product, tool.name),
        product,
      }))
    )
  )
  return built.flat()
}

/** A write whose author said nothing of approval is asked about. */
export const gatedByDefault = (tool: Tool): boolean =>
  tool.sideEffects === true &&
  tool.requiresApproval === undefined &&
  tool.requiresApprovalWhen === undefined

/** Where the code starts a tool, for a screen: `asksSometimes` when it asks before some uses only. */
function codedChoice(tool: Tool): {
  approval: 'allow' | 'ask'
  asksSometimes: boolean
  asksInRuns: boolean
} {
  const asks = gatedByDefault(tool) || hasApprovalGate(tool)
  return {
    approval: asks ? 'ask' : 'allow',
    asksSometimes:
      typeof tool.requiresApprovalWhen === 'function' ||
      (asks && mcpWithoutApproval(tool) !== null),
    asksInRuns: !asks && tool.asksInRuns === true,
  }
}

/**
 * What somebody chose for the tool `key`, or null while nobody has: the admin's Off, else the person's
 * own, else the admin's.
 */
export function nativeChoice(
  key: string,
  rules: Pick<ToolRules, 'choices' | 'mine'>
): IntegrationMcpToolApproval | null {
  const { choices, mine } = rules
  const admin = choices && Object.hasOwn(choices, key) ? choices[key]?.approval : undefined
  const own = mine?.get(key) ?? null
  if (!admin) return own
  return mcpEffectiveApproval('any', admin, own)
}

/**
 * The tool under a choice, or null for Off. `null` as the choice leaves it as its code wrote it, but
 * for the default gate on a write. Always allow takes away every gate, and the card that goes with one.
 * Needs approval asks before every use, tells the model of a no, and takes it off the app's MCP server,
 * where nobody can be asked.
 */
export function underChoice(tool: Tool, choice: IntegrationMcpToolApproval | null): Tool | null {
  if (choice === null) return gatedByDefault(tool) ? { ...tool, requiresApproval: true } : tool
  if (choice === 'off') return null
  const { requiresApprovalWhen: _when, asksInRuns: _runs, mcp, ...rest } = tool
  const { withoutApproval: _unasked, ...mcpRest } = mcp ?? {}
  const kept: Tool = { ...rest, ...(mcp && { mcp: mcpRest }) }
  if (choice === 'ask') return { ...kept, requiresApproval: true, onReject: 'tell_model' }
  const { approvalCard: _card, ...free } = kept
  return { ...free, requiresApproval: false }
}

/** Is a person asked before this call of the tool, made on `surface`? */
function asks(tool: Tool, input: unknown, surface: ToolSurface | undefined): boolean {
  if (surface === 'agents' && tool.asksInRuns) return true
  return tool.requiresApprovalWhen
    ? tool.requiresApprovalWhen(input)
    : tool.requiresApproval === true
}

/**
 * May a call go on under the tool as it is now (`now`, null for Off), given how it was `built`? Not one
 * turned off since, nor one a person is now asked about that nobody was asked about.
 */
export function stillAllowed(
  built: Tool,
  now: Tool | null,
  input: unknown,
  surface: ToolSurface | undefined
): 'ok' | 'off' | 'asks' {
  if (!now) return 'off'
  if (surface === 'mcp') return offeredOn(now, 'mcp') ? 'ok' : 'asks'
  return asks(now, input, surface) && !asks(built, input, surface) ? 'asks' : 'ok'
}

/** The context the builders are handed when Settings lists the tools: the caller's own, running nothing. */
function listingContext(scope: IntegrationsScope): AgentToolContext {
  const { auth } = scope
  return {
    db: asAppDatabase(scope.db as never),
    cfg: asAppConfig(scope.cfg as never),
    env: {},
    platform: {} as AgentToolContext['platform'],
    contracts: {} as AgentToolContext['contracts'],
    ...scope.tools,
    units: scope.units as unknown as AgentToolContext['units'],
    actor: actorOfAuth(auth),
    scope: accessScopeOf({ ...auth, tenantId: tenantOf(auth) }),
    can: (action, subject) => auth.ability.can(action, subject),
    features: auth.features,
    requester: authRequester(auth, scope.units as never),
  }
}

/**
 * The integration's tools as the caller's screens list them, with the admin's choice for each; those
 * of a product that is off too. Undefined for an integration with none.
 */
export async function nativeDeclaredTools(
  scope: IntegrationsScope,
  definition: IntegrationDefinition,
  choices: ToolChoices | undefined
): Promise<IntegrationDeclaredTools | undefined> {
  if (!hasNativeTools(definition)) return undefined
  const built = await buildNativeTools(definition, listingContext(scope), 'all')
  return {
    policy: 'any',
    appTools: true,
    fetchedAt: null,
    tools: built.map(({ tool, key }) => {
      const coded = codedChoice(tool)
      const chosen = nativeChoice(key, { choices, mine: null })
      const reads = tool.sideEffects !== true
      return {
        name: key,
        title: tool.mcp?.title ?? readable(tool.name),
        description: tool.description.slice(0, MCP_TOOL_DESCRIPTION_MAX_CHARS),
        readOnlyHint: reads,
        approval: chosen ?? coded.approval,
        ...(!chosen && coded.asksInRuns && { asksInRuns: true as const }),
        ...(!chosen && coded.asksSometimes && { asksSometimes: true as const }),
        ...warningOf(tool),
        sideEffects: null,
        effectiveSideEffects: reads ? ('read' as const) : ('write' as const),
        agentName: nativeToolName(definition.id, tool.name),
        problem: null,
      }
    }),
    missing: [],
  }
}

/** A tool's name to the model: the provider's own, under the integration's. */
export function nativeToolName(integrationId: string, name: string): string {
  return name.startsWith(`${integrationId}_`) ? name : `${integrationId}_${name}`
}

/**
 * The choices once `changes` are laid over `before`. Only a tool the integration has can be chosen, and
 * only how it may be used: what it does is the code's to say (both 400).
 */
export async function mergeNativeChoices(
  scope: IntegrationsScope,
  definition: IntegrationDefinition,
  before: ToolChoices | undefined,
  changes: ToolChoices
): Promise<ToolChoices> {
  const listed = await nativeDeclaredTools(scope, definition, before)
  const names = new Set(listed?.tools.map(t => t.name))
  const unknown = Object.keys(changes).filter(name => !names.has(name))
  if (unknown.length > 0) {
    throw new BadRequestError(`${definition.title} has no tool of that name`, 'unknown_tool', {
      unknown: unknown.slice(0, 20),
    })
  }
  if (Object.values(changes).some(change => change.sideEffects !== undefined)) {
    throw new BadRequestError(
      `Whether a tool of ${definition.title} changes things is set in the app's code`,
      'side_effects_fixed'
    )
  }
  const after: ToolChoices = { ...before }
  for (const [name, change] of Object.entries(changes)) {
    after[name] = { ...before?.[name], ...change }
  }
  return after
}

/** `list_things` as an admin reads it: "List things". */
function readable(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}
