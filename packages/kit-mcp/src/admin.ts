/**
 * The MCP server as people administer it — everything `routes/mcp-settings.ts` and
 * `routes/mcp-connections.ts` answer. Each entry point makes its own checks first, in the order
 * the mounts answer them, so a router remounted without its gate exposes nothing:
 *
 * - **An organisation's settings, tools, call log and connections** (`/api/mcp/*`): the tenant's
 *   `mcp` flag (`auth.features`, never the ability; off → 404 `feature_disabled`), then `manage
 *   McpSettings` (owners and admins — not a support role: who may connect an AI client is the
 *   organisation's own decision). Every query names the auth context's tenant; a group named in
 *   the connect policy must be this tenant's (`assertGroupsInTenant`).
 * - **A person's own connections, across organisations** (`/api/mcp-connections`): the deployment
 *   gate only (`shipsCoreFeature(cfg, units, 'mcp')`, else 404 `feature_disabled`) — a
 *   person can always see and end their own, even where an organisation has since turned MCP
 *   off — then a session, never an API key (`assertAccountSession`, 403 `insufficient_scope`),
 *   then the raw id. Every query names the person.
 *
 * A settings change records one activity row per changed switch, exposure or policy through the
 * caller's `defer`.
 */

import type { ToolSourceUnit } from '@rocketflare/kit-ai/knowledge/tools'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type {
  McpSettings,
  McpSettingsResponse,
  McpToolCallListResponse,
  McpToolListResponse,
  mcpToolCallListQuerySchema,
  UpdateMcpSettingsRequest,
} from '@rocketflare/kit-contracts/mcp'
import type { McpConnection } from '@rocketflare/kit-contracts/oauth'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { asAppConfig } from '@rocketflare/kit-core/config/registry'
import { asAppDatabase, ownerDatabase } from '@rocketflare/kit-core/db/client'
import { newestFirst } from '@rocketflare/kit-core/db/internal/order'
import { hasFeature } from '@rocketflare/kit-core/features/internal/flags'
import { shipsCoreFeature } from '@rocketflare/kit-core/features/internal/resolve'
import { NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { assertAccountSession } from '@rocketflare/kit-core/identity/api-keys/internal/api-key-session'
import { assertGroupsInTenant } from '@rocketflare/kit-core/org/internal/groups'
import { accessScopeOf } from '@rocketflare/kit-core/permissions/internal/access'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { assertCan, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { McpConfig } from './config'
import {
  type ConnectionStatusFilter,
  listMcpConnections,
  revokeAllTenantConnections,
  revokeOwnConnection,
  revokeTenantConnection,
} from './connections'
import type { McpDatabase } from './internal/database'
import { getMcpSettings, updateMcpSettings } from './internal/settings'
import { mcpResourceUrl } from './internal/tokens'
import { listMcpTools } from './listing'
import { mcpToolCalls } from './schema'

const MCP_FEATURE = 'mcp'

/** `GET /api/mcp/calls`'s query, as the route validated it. */
type McpToolCallListQuery = z.output<typeof mcpToolCallListQuerySchema>

/** An organisation's MCP administration. `tenantId` is the auth context's, never the request's. */
interface McpAdminScope {
  db: McpDatabase
  tenantId: string
  auth: AuthContext
}

/** A person acting on their own connections, in whichever organisation each was made. */
interface McpOwnScope {
  db: McpDatabase
  cfg: McpConfig
  /** The installed units, for whether the deployment ships MCP at all (`shipsCoreFeature`). */
  units: readonly CoreUnit[]
  auth: Pick<AuthContext, 'session' | 'user' | 'actor'>
}

function dark(): never {
  throw new NotFoundError('Not found', ERROR_CODES.featureDisabled)
}

/** The tenant's flag first, then `manage McpSettings`: a dark surface is a 404 for every role. */
function admitAdmin(auth: AuthContext): void {
  if (!hasFeature(auth, MCP_FEATURE)) dark()
  assertCan(auth.ability, 'manage', 'McpSettings')
}

/** The deployment ships MCP, then a session: an API key acts only within its organisation. */
function admitOwn(deps: McpOwnScope): void {
  if (!shipsCoreFeature(deps.cfg, deps.units, MCP_FEATURE)) dark()
  assertAccountSession(deps.auth)
}

// ---- an organisation's settings --------------------------------------------------------------

/** `GET /api/mcp/settings`: the settings and the URLs to paste into a client. */
export async function getMcpSettingsAs(
  deps: McpAdminScope & { cfg: McpConfig }
): Promise<McpSettingsResponse> {
  const { db, tenantId, auth, cfg } = deps
  admitAdmin(auth)
  return {
    settings: await getMcpSettings(db, tenantId, cfg),
    serverUrl: mcpResourceUrl(cfg),
    organisationServerUrl: mcpResourceUrl(cfg, auth.tenant?.slug),
    serverName: cfg.APP_NAME,
  }
}

/** The activity rows a settings change records: the switch, the exposure, the connect policy. */
export function mcpSettingsEvents(
  before: McpSettings,
  after: McpSettings
): { type: string; metadata: Record<string, unknown> }[] {
  const events: { type: string; metadata: Record<string, unknown> }[] = []
  if (before.enabled !== after.enabled) {
    events.push({ type: after.enabled ? 'mcp.enabled' : 'mcp.disabled', metadata: {} })
  }
  if (
    before.exposure !== after.exposure ||
    (after.exposure === 'selected' &&
      before.exposedTools.join(',') !== after.exposedTools.join(','))
  ) {
    events.push({
      type: 'mcp.exposure_changed',
      metadata: {
        from: before.exposure,
        to: after.exposure,
        ...(after.exposure === 'selected' && { tools: after.exposedTools }),
      },
    })
  }
  if (
    before.connectPolicy !== after.connectPolicy ||
    (after.connectPolicy === 'groups' &&
      before.connectGroupIds.join(',') !== after.connectGroupIds.join(','))
  ) {
    events.push({
      type: 'mcp.connect_policy_changed',
      metadata: {
        from: before.connectPolicy,
        to: after.connectPolicy,
        ...(after.connectPolicy === 'groups' && { groupIds: after.connectGroupIds }),
      },
    })
  }
  return events
}

/** `PUT /api/mcp/settings`: any subset; a group must be this tenant's (400 otherwise). */
export async function updateMcpSettingsAs(
  deps: McpAdminScope & {
    defer: Defer
    /** The config: `MCP_ENABLED_DEFAULT` decides the switch an organisation with no row keeps. */
    cfg?: Pick<McpConfig, 'MCP_ENABLED_DEFAULT'>
  },
  request: UpdateMcpSettingsRequest
): Promise<McpSettings> {
  const { db, tenantId, auth, cfg, defer } = deps
  admitAdmin(auth)
  const patch = { ...request }
  if (patch.connectGroupIds) {
    patch.connectGroupIds = await assertGroupsInTenant(db, tenantId, patch.connectGroupIds)
  }
  const { before, after } = await updateMcpSettings(db, tenantId, auth.user.id, patch, cfg)
  for (const event of mcpSettingsEvents(before, after)) {
    defer(() =>
      recordActivityAs(
        db,
        {
          tenantId,
          userId: auth.user.id,
          type: event.type,
          subjectType: 'McpSettings',
          subjectId: tenantId,
          metadata: event.metadata,
        },
        auth.actor
      )
    )
  }
  return after
}

/** `GET /api/mcp/tools`: every tool, whether it can reach a client and whether it is exposed. */
export async function listMcpToolsAs(
  deps: McpAdminScope & {
    cfg: McpConfig
    env: object
    platform: Pick<Platform, 'ai' | 'storage'>
    /** The app's units (`unitsOf(c)`): whose tools are listed. */
    units: readonly ToolSourceUnit[]
    /** The app's contracts (`contractsOf(c)`), beside `units`. */
    contracts: KitContracts
  }
): Promise<McpToolListResponse> {
  const { db, tenantId, auth, cfg, env, platform, units, contracts } = deps
  admitAdmin(auth)
  const settings = await getMcpSettings(db, tenantId, cfg)
  const tools = await listMcpTools(
    db,
    {
      db: asAppDatabase(db),
      cfg: asAppConfig(cfg),
      env,
      platform,
      units,
      contracts,
      actor: actorOfAuth(auth),
      scope: accessScopeOf(auth),
      can: (action, subject) => auth.ability.can(action, subject),
      features: auth.features,
    },
    settings
  )
  return { tools }
}

/** `GET /api/mcp/calls`: the newest calls from this tenant's log — never their arguments. */
export async function listMcpToolCallsAs(
  deps: McpAdminScope,
  query: McpToolCallListQuery
): Promise<McpToolCallListResponse> {
  const { db, tenantId, auth } = deps
  admitAdmin(auth)
  const rows = await db
    .select()
    .from(mcpToolCalls)
    .where(
      and(
        eq(mcpToolCalls.tenantId, tenantId),
        query.tool ? eq(mcpToolCalls.tool, query.tool) : undefined,
        query.userId ? eq(mcpToolCalls.userId, query.userId) : undefined
      )
    )
    .orderBy(newestFirst(mcpToolCalls.createdAt))
    .limit(query.limit)
  return {
    items: rows.map(row => ({
      id: row.id,
      userId: row.userId,
      grantId: row.grantId,
      clientId: row.clientId,
      tool: row.tool,
      outcome: row.outcome,
      code: row.code,
      durationMs: row.durationMs,
      costMicrocents: row.costMicrocents,
      createdAt: row.createdAt,
    })),
  }
}

// ---- an organisation's connections -----------------------------------------------------------

/** `GET /api/mcp/connections`: every connection in this organisation. */
export async function listTenantMcpConnectionsAs(
  deps: McpAdminScope & { cfg: McpConfig },
  status: ConnectionStatusFilter
): Promise<McpConnection[]> {
  admitAdmin(deps.auth)
  return listMcpConnections(deps.db, deps.cfg, { tenantId: deps.tenantId, status })
}

/** `DELETE /api/mcp/connections/:id`: one connection in this organisation; another's is 404. */
export async function revokeTenantMcpConnectionAs(
  deps: McpAdminScope,
  rawId: string | undefined
): Promise<void> {
  admitAdmin(deps.auth)
  await revokeTenantConnection(deps.db, {
    tenantId: deps.tenantId,
    grantId: requireUuid(rawId, 'id'),
    actorUserId: deps.auth.user.id,
    actor: deps.auth.actor,
  })
}

/** `POST /api/mcp/connections/revoke-all`: every live connection in this organisation. */
export async function revokeAllTenantMcpConnectionsAs(deps: McpAdminScope): Promise<number> {
  admitAdmin(deps.auth)
  return revokeAllTenantConnections(deps.db, {
    tenantId: deps.tenantId,
    actorUserId: deps.auth.user.id,
    actor: deps.auth.actor,
  })
}

// ---- a person's own connections --------------------------------------------------------------

/** `GET /api/mcp-connections`: the person's own connections, in every organisation. */
export async function listMyMcpConnectionsAs(
  deps: McpOwnScope,
  status: ConnectionStatusFilter
): Promise<McpConnection[]> {
  admitOwn(deps)
  // The person's own connections, in every organisation they belong to.
  return listMcpConnections(ownerDatabase(deps.db), deps.cfg, { userId: deps.auth.user.id, status })
}

/** `DELETE /api/mcp-connections/:id`: one of the person's own; anyone else's is 404. */
export async function revokeMyMcpConnectionAs(
  deps: McpOwnScope,
  rawId: string | undefined
): Promise<void> {
  admitOwn(deps)
  await revokeOwnConnection(ownerDatabase(deps.db), {
    userId: deps.auth.user.id,
    grantId: requireUuid(rawId, 'id'),
    actor: deps.auth.actor,
  })
}
