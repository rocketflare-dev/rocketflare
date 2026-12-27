/**
 * The settings page's view of the tools: every tool the organisation has (core and each plugin's),
 * whether it can reach a client at all, whether the current settings expose it, and how often it
 * was called in the last 30 days. Built from the admin's own tool context, so a plugin tool that
 * only exists for some tenants shows exactly when it exists for this one.
 */

import {
  assembleAgentTools,
  CORE_TOOL_NAMES,
  openUnits,
  pluginTools,
} from '@rocketflare/kit-ai/knowledge/tools'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import {
  isRemoteMcpTool,
  mcpToolProfile,
  mcpUnavailableReason,
  mcpWithoutApproval,
  realTool,
} from '@rocketflare/kit-ai/tool-loop/internal/surfaces'
import type { McpSettings, McpToolListing } from '@rocketflare/kit-contracts/mcp'
import { and, count, eq, gte } from 'drizzle-orm'
import type { McpDatabase } from './internal/database'
import { exposedOverMcp, isReadOnlyTool } from './internal/settings'
import { mcpToolCalls } from './schema'

const DAY_MS = 24 * 60 * 60 * 1000

/** Which plugin contributes each tool name; a name no plugin claims is core's. */
async function pluginOfTool(ctx: AgentToolContext): Promise<Map<string, string>> {
  const owners = new Map<string, string>()
  const units = openUnits(ctx)
  const built = await Promise.allSettled(units.map(async p => (await pluginTools(p, ctx)) ?? []))
  built.forEach((result, i) => {
    const id = units[i]?.id
    if (result.status !== 'fulfilled' || !id) return
    // First come, and never a core name — the same rule the tool builder admits by, so a plugin
    // shadowing a name is not credited with the tool that actually answers to it.
    for (const tool of result.value)
      if (!owners.has(tool.name) && !CORE_TOOL_NAMES.includes(tool.name)) owners.set(tool.name, id)
  })
  return owners
}

export async function callCountsByTool(
  db: McpDatabase,
  tenantId: string,
  now = new Date()
): Promise<Map<string, number>> {
  const rows = await db
    .select({ tool: mcpToolCalls.tool, calls: count() })
    .from(mcpToolCalls)
    .where(
      and(
        eq(mcpToolCalls.tenantId, tenantId),
        gte(mcpToolCalls.createdAt, new Date(now.getTime() - 30 * DAY_MS))
      )
    )
    .groupBy(mcpToolCalls.tool)
  return new Map(rows.map(r => [r.tool, Number(r.calls)]))
}

export function toToolListing(
  tool: Tool,
  settings: McpSettings,
  provider: string,
  calls30d: number
): McpToolListing {
  const profile = mcpToolProfile(tool)
  return {
    name: tool.name,
    provider,
    title: profile.title ?? null,
    description: tool.description,
    scope: profile.scope,
    readOnly: isReadOnlyTool(tool),
    annotations: profile.annotations,
    unavailableReason: mcpUnavailableReason(tool),
    withoutApproval: mcpWithoutApproval(tool),
    exposed: exposedOverMcp(tool, settings),
    calls30d,
  }
}

export async function listMcpTools(
  db: McpDatabase,
  ctx: AgentToolContext,
  settings: McpSettings
): Promise<McpToolListing[]> {
  // Listed, never run: a tool with no `egress` answer is shown here (and refused when called).
  const [{ tools }, owners, counts] = await Promise.all([
    assembleAgentTools(ctx),
    pluginOfTool(ctx),
    callCountsByTool(db, ctx.scope.tenantId),
  ])
  // A remote MCP server's tool is not this server's to offer: it is not listed at all.
  return tools
    .filter(tool => !isRemoteMcpTool(tool))
    .map(realTool)
    .map(tool =>
      toToolListing(tool, settings, owners.get(tool.name) ?? 'core', counts.get(tool.name) ?? 0)
    )
}
