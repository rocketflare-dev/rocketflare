/**
 * How an organisation's chat and agents may use each tool of a declared MCP integration: the choice
 * its code starts it with (`approval`), under the admin's own, kept per tool on the installation
 * (`policy.tools`). The same three choices an AI tool connection's tools have, by the same rules.
 */
import {
  type IntegrationDeclaredTools,
  type IntegrationMcpServerPolicy,
  type IntegrationMcpSideEffects,
  type IntegrationMcpTool,
  type IntegrationMcpToolApproval,
  type IntegrationPolicy,
  mcpDefaultApproval,
  mcpToolSideEffects,
} from '@rocketflare/kit-contracts/integrations'
import { BadRequestError } from '@rocketflare/kit-core/http/errors'
import { MCP_TOOL_DESCRIPTION_MAX_CHARS, mcpToolShapes } from './client/mcp-tool-shape'
import type { IntegrationDefinition, McpIntegrationTool } from './define'
import { type DeclaredListing, declaredServers, serverOfTool } from './mcp-servers'

/** What to read before choosing Always allow for a tool, where its author wrote something. */
export const warningOf = (tool: { readonly alwaysAllowWarning?: string }): { warning?: string } => {
  const warning = tool.alwaysAllowWarning?.trim()
  return warning ? { warning } : {}
}

export type ToolChoices = NonNullable<IntegrationPolicy['tools']>

/** What the server lists, or until it has been asked, what the code says of the tool. */
const listedOr = (
  declared: McpIntegrationTool,
  listed: IntegrationMcpTool | undefined
): Pick<IntegrationMcpTool, 'readOnlyHint'> => listed ?? { readOnlyHint: declared.reads ?? null }

/** One tool's choice now, and whether it changes things. An unlisted tool counts as one that does. */
export function declaredToolChoice(
  declared: McpIntegrationTool,
  listed: Pick<IntegrationMcpTool, 'readOnlyHint'> | undefined,
  choices: ToolChoices | undefined
): {
  approval: IntegrationMcpToolApproval
  sideEffects: IntegrationMcpSideEffects
  /** It runs without asking in chat, and asks in an agent run: the code's start, until an admin chooses. */
  asksInRuns: boolean
} {
  const own = choices && Object.hasOwn(choices, declared.name) ? choices[declared.name] : undefined
  const tool = listed ?? { readOnlyHint: null }
  const override = own?.sideEffects ?? null
  const coded = declared.approval && (declared.approval === 'never' ? 'allow' : 'ask')
  const approval = own?.approval ?? coded ?? mcpDefaultApproval(tool, override)
  return {
    approval,
    sideEffects: mcpToolSideEffects(tool, override),
    asksInRuns: approval === 'allow' && !own?.approval && declared.approvalInRuns === 'ask',
  }
}

/**
 * The choices once `changes` are laid over `before`: a field left out keeps its value. Only a tool the
 * code declares can be chosen (400). A tool now said to change things, with no choice in the same
 * entry, asks: nobody chose to let that run unasked.
 */
export function mergeToolChoices(
  definition: IntegrationDefinition,
  listing: DeclaredListing,
  before: ToolChoices | undefined,
  changes: ToolChoices
): ToolChoices {
  const declared = new Map((definition.mcp?.tools ?? []).map(t => [t.name, t]))
  const unknown = Object.keys(changes).filter(name => !declared.has(name))
  if (unknown.length > 0) {
    throw new BadRequestError(`${definition.title} has no tool of that name`, 'unknown_tool', {
      unknown: unknown.slice(0, 20),
    })
  }
  const after: ToolChoices = { ...before }
  for (const [name, change] of Object.entries(changes)) {
    const tool = declared.get(name) as McpIntegrationTool
    const listed = listedOr(
      tool,
      listing.tools.find(t => t.name === name)
    )
    const was = declaredToolChoice(tool, listed, before)
    const next = { ...before?.[name], ...change }
    const now = declaredToolChoice(tool, listed, { [name]: next })
    if (
      change.approval === undefined &&
      now.approval === 'allow' &&
      was.sideEffects === 'read' &&
      now.sideEffects === 'write'
    ) {
      next.approval = 'ask'
    }
    after[name] = next
  }
  return after
}

/** `before` with the products named in `changes` set; only ones the code declares (400). */
export function mergeServerChoices(
  definition: IntegrationDefinition,
  before: IntegrationPolicy['servers'],
  changes: NonNullable<IntegrationPolicy['servers']>
): NonNullable<IntegrationPolicy['servers']> {
  const declared = new Set(declaredServers(definition).map(s => s.key))
  const unknown = Object.keys(changes).filter(key => !declared.has(key))
  if (unknown.length > 0) {
    throw new BadRequestError(`${definition.title} has no product of that name`, 'unknown_server', {
      unknown: unknown.slice(0, 20),
    })
  }
  return { ...before, ...changes }
}

/** The declared tools as an admin's list shows them, or undefined for any other integration. */
export function declaredTools(
  definition: IntegrationDefinition,
  listing: DeclaredListing,
  choices: ToolChoices | undefined,
  policy: IntegrationMcpServerPolicy
): IntegrationDeclaredTools | undefined {
  if (!definition.mcp) return undefined
  const known = (name: string) => {
    const of = serverOfTool(definition, name)
    return of !== null && listing.of(of.server.key) !== undefined
  }
  const shapes = mcpToolShapes(definition.id, listing.tools)
  const tools = definition.mcp.tools.flatMap(declared => {
    const listed = listing.tools.find(t => t.name === declared.name)
    if (known(declared.name) && !listed) return []
    const { approval, sideEffects, asksInRuns } = declaredToolChoice(
      declared,
      listedOr(declared, listed),
      choices
    )
    const shape = shapes.get(declared.name)
    return [
      {
        name: declared.name,
        title: listed?.title ?? null,
        description: listed?.description?.slice(0, MCP_TOOL_DESCRIPTION_MAX_CHARS) ?? null,
        readOnlyHint: listedOr(declared, listed).readOnlyHint,
        approval,
        ...(asksInRuns && { asksInRuns: true as const }),
        ...warningOf(declared),
        sideEffects: choices?.[declared.name]?.sideEffects ?? null,
        effectiveSideEffects: sideEffects,
        agentName: shape?.ok ? shape.agentName : null,
        problem: shape && !shape.ok ? shape.problem : null,
      },
    ]
  })
  const one = listing.of(null)
  return {
    policy,
    // With several servers each has its own (`products`).
    fetchedAt: one ? new Date(one.fetchedAt) : null,
    tools,
    missing: definition.mcp.tools
      .map(t => t.name)
      .filter(n => known(n) && !listing.tools.some(t => t.name === n)),
  }
}
