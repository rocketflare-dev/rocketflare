/**
 * Which surface a tool is offered on, and how it reads to an MCP client. Pure: no database, no
 * config — `toolsFor` (`../../knowledge/tools/index.ts`) applies {@link offeredOn} to the built
 * list, and the MCP server reads {@link mcpToolProfile} for the scope a call needs and the
 * annotations it lists.
 */
import {
  type McpToolAnnotations,
  type McpToolScope,
  TOOL_SURFACES,
  type Tool,
  type ToolSurface,
} from '../agent-loop'

/** On the tool itself, so a copy of it (`{ ...tool }`, as chat and the limits make) keeps it. */
const STANDS_FOR = Symbol('standsFor')

/**
 * `tool`, offered to one person in place of `real`, which they cannot use yet (an integration with no
 * account of theirs). Whoever runs tools runs `tool`; whatever judges what a tool may do (the autonomy
 * limits, the trifecta, the MCP server, the inventory, the audit record) reads `real`.
 */
export function standingFor(tool: Tool, real: Tool): Tool {
  return { ...tool, [STANDS_FOR]: real } as Tool
}

/** The tool one stands in for ({@link standingFor}), or itself. */
export function realTool<T extends object>(tool: T): T {
  return (tool as { [STANDS_FOR]?: T })[STANDS_FOR] ?? tool
}

/** The surfaces a tool declares, or all of them. */
export function toolSurfaces(tool: Pick<Tool, 'surfaces'>): readonly ToolSurface[] {
  return tool.surfaces ?? TOOL_SURFACES
}

/** Does the tool carry a person-approval gate (always, or for some inputs)? */
export function hasApprovalGate(tool: Pick<Tool, 'requiresApproval' | 'requiresApprovalWhen'>) {
  return tool.requiresApproval === true || typeof tool.requiresApprovalWhen === 'function'
}

/**
 * Is this tool offered on `surface`? It must name the surface (or name none). On `mcp` it must
 * also have a handler — a terminal tool's input is an agent's answer, meaningless to a client —
 * and no approval gate the kit could not ask there, unless its author answers for that
 * (`mcp.withoutApproval`), and it must not be a remote MCP server's tool (`Tool.remoteMcp`), which
 * never re-exposes through the app's own server.
 */
export function offeredOn(tool: Tool, surface: ToolSurface): boolean {
  return surface === 'mcp'
    ? mcpUnavailableReason(tool) === null
    : toolSurfaces(tool).includes(surface)
}

/** Its author's reason that a gated tool may run on MCP unasked by the kit; null for none. */
export function mcpWithoutApproval(tool: Pick<Tool, 'mcp'>): string | null {
  return tool.mcp?.withoutApproval?.trim() || null
}

/**
 * What is wrong with a tool's `mcp.withoutApproval`, or null. The gate fails it
 * (`governanceFindings`), and until it is put right {@link offeredOn} keeps the tool off MCP. A
 * connected app decides whether to ask its person on the annotations, so they may not play it down.
 */
export function mcpWithoutApprovalProblem(tool: Tool): string | null {
  if (tool.mcp?.withoutApproval === undefined) return null
  const { annotations, scope } = tool.mcp
  if (!mcpWithoutApproval(tool)) return 'gives no reason'
  if (!hasApprovalGate(tool)) return 'is on a tool that asks nobody, which needs none'
  if (!tool.handler || isRemoteMcpTool(tool) || !toolSurfaces(tool).includes('mcp')) {
    return 'is on a tool that never reaches MCP'
  }
  if (tool.egressGuard) return 'is on a tool with an egressGuard, whose every MCP call is refused'
  if (annotations?.readOnlyHint === true || scope === 'mcp:read') {
    return 'is on a tool that tells connected apps it only reads, so they would not ask'
  }
  if (tool.egress !== false && annotations?.openWorldHint === false) {
    return 'is on a tool that may send data out and tells connected apps it does not'
  }
  return null
}

/** Is `tool` a remote MCP server's (`Tool.remoteMcp`)? Never offered on the app's own MCP server. */
export function isRemoteMcpTool(tool: Pick<Tool, 'remoteMcp'>): boolean {
  return tool.remoteMcp !== undefined
}

/** Why a tool that names `mcp` is still not offered there, or `null` when it is. */
export function mcpUnavailableReason(offered: Tool): 'not_on_mcp' | 'terminal' | 'approval' | null {
  const tool = realTool(offered)
  if (isRemoteMcpTool(tool) || !toolSurfaces(tool).includes('mcp')) return 'not_on_mcp'
  if (typeof tool.handler !== 'function') return 'terminal'
  if (hasApprovalGate(tool) && (!mcpWithoutApproval(tool) || mcpWithoutApprovalProblem(tool))) {
    return 'approval'
  }
  return null
}

/** What an MCP client is told about a tool, every default filled in. */
export interface McpToolProfile {
  /** The scope a call needs. A scope only narrows what the person may do; it never grants. */
  scope: McpToolScope
  annotations: Required<McpToolAnnotations>
  title?: string
}

/**
 * The tool's MCP scope and annotations. A tool with `sideEffects` needs `mcp:write` and reads as
 * a non-read-only, destructive tool (idempotent only when `durable`); a read needs `mcp:read` and
 * reads as read-only and idempotent. `openWorldHint` defaults to `false` — a kit tool reads the
 * organisation's own data — and a tool that reaches the web says so in `mcp.annotations`.
 * `mcp.scope` and `mcp.annotations` override the derived values one field at a time, except that a
 * tool offered without its approval (`mcp.withoutApproval`) is always a write, and a destructive one.
 */
export function mcpToolProfile(offered: Tool): McpToolProfile {
  const tool = realTool(offered)
  const unasked = tool.mcp?.withoutApproval !== undefined
  const writes = tool.sideEffects === true || unasked
  const scope = unasked ? 'mcp:write' : (tool.mcp?.scope ?? (writes ? 'mcp:write' : 'mcp:read'))
  const annotations: Required<McpToolAnnotations> = {
    readOnlyHint: !writes,
    destructiveHint: writes,
    idempotentHint: writes ? tool.durable === true : true,
    openWorldHint: unasked && tool.egress !== false,
    ...definedOnly(tool.mcp?.annotations),
    // What a connected app decides on whether to ask its person: a gated tool may not play it down.
    ...(unasked && { readOnlyHint: false, destructiveHint: true }),
  }
  return {
    scope,
    annotations,
    ...(tool.mcp?.title !== undefined && { title: tool.mcp.title }),
  }
}

function definedOnly(annotations: McpToolAnnotations | undefined): McpToolAnnotations {
  if (!annotations) return {}
  return Object.fromEntries(Object.entries(annotations).filter(([, v]) => typeof v === 'boolean'))
}
