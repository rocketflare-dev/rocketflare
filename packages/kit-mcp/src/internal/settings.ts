/**
 * An organisation's MCP settings, and the one rule for which tools a client may see.
 *
 * No row means every default — off (or `MCP_ENABLED_DEFAULT`), all read-only tools, everyone may
 * connect — so a tenant that never opened the page has nothing to migrate. `exposedOverMcp` is pure and is the ONLY exposure
 * decision: the `/mcp` server and the settings page's "exposed" column both call it, so the page
 * can never claim a tool is hidden that a client can call.
 */

import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import {
  mcpToolProfile,
  mcpUnavailableReason,
} from '@rocketflare/kit-ai/tool-loop/internal/surfaces'
import type {
  McpConnectPolicy,
  McpScope,
  McpSettings,
  UpdateMcpSettingsRequest,
} from '@rocketflare/kit-contracts/mcp'
import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import {
  type RoleMatrix,
  roleHolds,
  roleProperties,
  staffRoles,
} from '@rocketflare/kit-core/permissions/roles'
import { eq } from 'drizzle-orm'
import type { McpSliceConfig } from '../config'
import { type McpSettingsRow, mcpSettings } from '../schema'
import type { McpDatabase } from './database'

/** What the settings read from the config: the developer's default for an organisation with no row. */
export type McpSettingsDefaults = Pick<McpSliceConfig, 'MCP_ENABLED_DEFAULT'>

const KIT_DEFAULTS: McpSettingsDefaults = { MCP_ENABLED_DEFAULT: false }

export const DEFAULT_MCP_SETTINGS: McpSettings = {
  enabled: false,
  exposure: 'read_only',
  exposedTools: [],
  connectPolicy: 'everyone',
  connectGroupIds: [],
  updatedAt: null,
  updatedByUserId: null,
}

export function toMcpSettings(
  row: McpSettingsRow | undefined,
  defaults: McpSettingsDefaults
): McpSettings {
  if (!row) return { ...DEFAULT_MCP_SETTINGS, enabled: defaults.MCP_ENABLED_DEFAULT }
  return {
    enabled: row.enabled,
    exposure: row.exposure,
    exposedTools: row.exposedTools,
    connectPolicy: row.connectPolicy,
    connectGroupIds: row.connectGroupIds,
    updatedAt: row.updatedAt,
    updatedByUserId: row.updatedByUserId,
  }
}

/** The organisation's settings; `defaults` (the config) decide an organisation with no row. */
export async function getMcpSettings(
  db: McpDatabase,
  tenantId: string,
  defaults: McpSettingsDefaults
): Promise<McpSettings> {
  const [row] = await db.select().from(mcpSettings).where(eq(mcpSettings.tenantId, tenantId))
  return toMcpSettings(row, defaults)
}

/**
 * Upsert the fields given; returns the settings before and after (for the activity rows). A field
 * the patch leaves out keeps its value, `defaults` deciding it for an organisation with no row.
 */
export async function updateMcpSettings(
  db: McpDatabase,
  tenantId: string,
  userId: string,
  patch: UpdateMcpSettingsRequest,
  defaults: McpSettingsDefaults = KIT_DEFAULTS
): Promise<{ before: McpSettings; after: McpSettings }> {
  const before = await getMcpSettings(db, tenantId, defaults)
  const merged = { ...before, ...patch }
  const values = {
    enabled: merged.enabled,
    exposure: merged.exposure,
    exposedTools: [...new Set(merged.exposedTools)],
    connectPolicy: merged.connectPolicy,
    connectGroupIds: [...new Set(merged.connectGroupIds)],
    updatedByUserId: userId,
  }
  const [row] = await db
    .insert(mcpSettings)
    .values({ tenantId, ...values })
    .onConflictDoUpdate({ target: mcpSettings.tenantId, set: { ...values, updatedAt: new Date() } })
    .returning()
  return { before, after: toMcpSettings(row, defaults) }
}

/** A tool that changes nothing: no `sideEffects`, and its MCP scope is the read one. */
export function isReadOnlyTool(tool: Tool): boolean {
  return tool.sideEffects !== true && mcpToolProfile(tool).scope === 'mcp:read'
}

/**
 * May nothing be changed over this connection: its token lacks `mcp:write`, or the organisation
 * exposes read-only tools alone. A tool says itself whether it reads; this holds what it does as the
 * person to it (`ToolPerson.readOnly`), when it says so wrongly.
 */
export function isReadOnlyConnection(caller: {
  scopes: readonly McpScope[]
  settings: Pick<McpSettings, 'exposure'>
}): boolean {
  return !caller.scopes.includes('mcp:write') || caller.settings.exposure === 'read_only'
}

/**
 * Would a client see `tool` under `settings`? Never one that cannot reach MCP at all (not on the
 * surface, terminal, approval-gated with no `mcp.withoutApproval`); otherwise the exposure mode decides. A write tool that is
 * exposed is still listed to a read-only token — calling it answers 403 `insufficient_scope`,
 * which is how a client learns to ask for `mcp:write`.
 */
export function exposedOverMcp(
  tool: Tool,
  settings: Pick<McpSettings, 'exposure' | 'exposedTools'>
) {
  if (mcpUnavailableReason(tool)) return false
  switch (settings.exposure) {
    case 'read_only':
      return isReadOnlyTool(tool)
    case 'all':
      return true
    case 'selected':
      return settings.exposedTools.includes(tool.name)
  }
}

/**
 * May a person with this role and these groups connect a client under `policy`? A role that sets
 * the policy (`manage McpSettings` in `roles`: owner and admin in the kit's matrix) always may; a
 * platform role (`support`) never — a visiting support role acts for the platform, and a client
 * acting as one would carry that reach out of the app. Nor may an external role, or one the app no
 * longer declares: "everyone" is everyone on the organisation's staff.
 */
export function mayConnect(
  policy: { connectPolicy: McpConnectPolicy; connectGroupIds: readonly string[] },
  role: MembershipRole,
  groupIds: readonly string[],
  roles: RoleMatrix<string>
): boolean {
  if (roleProperties(roles, role).platform || !staffRoles(roles).includes(role)) return false
  if (roleHolds(roles, role, 'manage', 'McpSettings')) return true
  switch (policy.connectPolicy) {
    case 'everyone':
      return true
    case 'admins':
      return false
    case 'groups':
      return groupIds.some(id => policy.connectGroupIds.includes(id))
  }
}
