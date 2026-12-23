/**
 * A person's own, stricter choices for the tools of their own AI tool connection. The admin's
 * choice for a tool is the floor (`mcp.ts`, `approvalOf`); the person may only go stricter: Always
 * allow to Needs approval or Off, Needs approval to Off. What applies to a call made with their
 * connection is the strictest of the organisation's setting, the admin's choice and theirs
 * (`mcpEffectiveApproval`), computed for the connection that acts and read again before every call
 * (`client/mcp-tools.ts`). The organisation's own connection has none: only the admin's apply.
 *
 * Only the connection's owner reaches them: the connection is theirs (`ownerType: 'user'`,
 * `ownerUserId` the caller; anyone else's, and the organisation's, answers as absent) and the role
 * matrix lets them `update` that instance, so an app that narrows its roles narrows this too.
 */
import {
  type IntegrationMcpMyToolsResponse,
  type IntegrationMcpPersonalApproval,
  type IntegrationMcpServerPolicy,
  type IntegrationMcpToolApproval,
  MCP_INTEGRATION_ID,
  mcpEffectiveApproval,
  mcpPersonalChoiceAllowed,
  mcpToolSideEffects,
  type UpdateIntegrationMcpMyToolsRequest,
} from '@rocketflare/kit-contracts/integrations'
import { BadRequestError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import { assertCanOn, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { and, eq } from 'drizzle-orm'
import { mcpToolShapes } from './client/mcp-tool-shape'
import type { McpPolicyDefaults } from './config'
import {
  admitIntegrations,
  type ConnectionRow,
  connectionInstance,
  type IntegrationsScope,
  tenantOf,
} from './connections'
import type { IntegrationsDatabase } from './internal/database'
import { approvalOf, type McpServerRow, toMcpServer } from './mcp'
import {
  integrationConnections,
  integrationMcpConnectionToolChoices,
  integrationMcpServers,
  integrationMcpToolExposures,
  integrationOrgSettings,
} from './schema'

/** The person's choices for one connection, by tool name. */
export async function personalChoicesOf(
  db: Pick<IntegrationsDatabase, 'select'>,
  tenantId: string,
  connectionId: string
): Promise<Map<string, IntegrationMcpPersonalApproval>> {
  const rows = await db
    .select()
    .from(integrationMcpConnectionToolChoices)
    .where(
      and(
        eq(integrationMcpConnectionToolChoices.tenantId, tenantId),
        eq(integrationMcpConnectionToolChoices.connectionId, connectionId)
      )
    )
  return new Map(rows.map(r => [r.toolName, r.approval] as const))
}

/**
 * The choice that counts for a call made with `connection` by `userId`: the stored one when the
 * connection is that person's own, else none (the organisation's connection, or another person's,
 * never takes it). `mcpEffectiveApproval` takes the strictest, so a stored choice the admin has
 * since overtaken changes nothing.
 */
export function ownChoiceFor(
  connection: Pick<ConnectionRow, 'ownerType' | 'ownerUserId'> | null,
  userId: string | null,
  choices: ReadonlyMap<string, IntegrationMcpPersonalApproval>,
  toolName: string
): IntegrationMcpPersonalApproval | null {
  if (!connection || !userId) return null
  if (connection.ownerType !== 'user' || connection.ownerUserId !== userId) return null
  return choices.get(toolName) ?? null
}

/**
 * The caller's own AI tool connection `id`, and its server. 404 when it is another person's, the
 * organisation's, not an AI tool connection, or not there; 403 when the role matrix does not let
 * the caller `update` it.
 */
async function loadOwnMcpConnection(
  scope: Pick<IntegrationsScope, 'db' | 'auth'>,
  id: string,
  action: 'read' | 'update'
): Promise<{ connection: ConnectionRow; server: McpServerRow }> {
  const { db, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  requireUuid(id, 'connection')
  const [connection] = await db
    .select()
    .from(integrationConnections)
    .where(and(eq(integrationConnections.tenantId, tenantId), eq(integrationConnections.id, id)))
  const absent = new NotFoundError('Not found: connection')
  if (
    !connection ||
    connection.integrationId !== MCP_INTEGRATION_ID ||
    connection.ownerType !== 'user' ||
    connection.ownerUserId !== auth.user.id ||
    !connection.mcpServerId
  ) {
    throw absent
  }
  const instance = connectionInstance(connection, tenantId)
  if (!auth.ability.can('read', instance)) throw absent
  if (action !== 'read') assertCanOn(auth.ability, 'update', instance)
  const [server] = await db
    .select()
    .from(integrationMcpServers)
    .where(
      and(
        eq(integrationMcpServers.tenantId, tenantId),
        eq(integrationMcpServers.id, connection.mcpServerId)
      )
    )
  if (!server) throw absent
  return { connection, server }
}

async function respond(
  db: IntegrationsDatabase,
  cfg: McpPolicyDefaults,
  connection: ConnectionRow,
  server: McpServerRow
): Promise<IntegrationMcpMyToolsResponse> {
  const tenantId = server.tenantId
  const exposures = await db
    .select()
    .from(integrationMcpToolExposures)
    .where(
      and(
        eq(integrationMcpToolExposures.tenantId, tenantId),
        eq(integrationMcpToolExposures.serverId, server.id)
      )
    )
  const [setting] = await db
    .select({ mcpServers: integrationOrgSettings.mcpServers })
    .from(integrationOrgSettings)
    .where(eq(integrationOrgSettings.tenantId, tenantId))
  const policy: IntegrationMcpServerPolicy =
    setting?.mcpServers ?? cfg.INTEGRATIONS_MCP_SERVERS_DEFAULT
  const choices = await personalChoicesOf(db, tenantId, connection.id)
  const byName = new Map(exposures.map(e => [e.toolName, e] as const))
  const shapes = mcpToolShapes(server.slug, server.tools)
  return {
    connectionId: connection.id,
    policy,
    server: toMcpServer(server, exposures),
    fetchedAt: server.toolsFetchedAt,
    tools: server.tools.map(tool => {
      const decision = byName.get(tool.name)
      const approval = approvalOf(tool, decision)
      const stored = choices.get(tool.name) ?? null
      // Only a choice stricter than the admin's counts.
      const mine =
        stored && stored !== approval && mcpPersonalChoiceAllowed(approval, stored) ? stored : null
      const shape = shapes.get(tool.name)
      return {
        ...tool,
        approval,
        sideEffects: decision?.sideEffects ?? null,
        effectiveSideEffects: mcpToolSideEffects(tool, decision?.sideEffects ?? null),
        agentName: shape?.ok ? shape.agentName : null,
        problem: shape && !shape.ok ? shape.problem : null,
        mine,
        effective: mcpEffectiveApproval(policy, approval, mine),
      }
    }),
  }
}

/** `GET /api/integrations/mcp/connections/:id/tools`. */
export async function listMyMcpToolsAs(
  scope: IntegrationsScope,
  id: string
): Promise<IntegrationMcpMyToolsResponse> {
  const { connection, server } = await loadOwnMcpConnection(scope, id, 'read')
  return respond(scope.db, scope.cfg, connection, server)
}

/**
 * `PUT /api/integrations/mcp/connections/:id/tools`: each named tool to `ask` or `off`, or `null`
 * back to the organisation's choice. A tool the server does not list, or a choice looser than the
 * admin's, is a 400 and nothing is saved. A choice equal to the admin's is no choice: it is kept as
 * none.
 */
export async function updateMyMcpToolsAs(
  scope: IntegrationsScope,
  id: string,
  request: UpdateIntegrationMcpMyToolsRequest
): Promise<IntegrationMcpMyToolsResponse> {
  const { db } = scope
  const { connection, server } = await loadOwnMcpConnection(scope, id, 'update')
  const exposures = await db
    .select()
    .from(integrationMcpToolExposures)
    .where(
      and(
        eq(integrationMcpToolExposures.tenantId, server.tenantId),
        eq(integrationMcpToolExposures.serverId, server.id)
      )
    )
  const byName = new Map(exposures.map(e => [e.toolName, e] as const))
  const listed = new Map(server.tools.map(t => [t.name, t] as const))
  const unknown = request.tools.filter(t => !listed.has(t.name)).map(t => t.name)
  if (unknown.length > 0) {
    throw new BadRequestError(`${server.title} has no tool of that name`, 'unknown_tool', {
      unknown: unknown.slice(0, 20),
    })
  }
  const looser = request.tools.filter(t => {
    const tool = listed.get(t.name)
    if (!t.approval || !tool) return false
    return !mcpPersonalChoiceAllowed(approvalOf(tool, byName.get(t.name)), t.approval)
  })
  if (looser.length > 0) {
    throw new BadRequestError(
      `Your organisation has set ${looser.length === 1 ? 'that tool' : 'those tools'} more strictly, so you cannot make ${looser.length === 1 ? 'it' : 'them'} looser`,
      'looser_than_organisation',
      { tools: looser.map(t => t.name).slice(0, 20) }
    )
  }
  for (const t of request.tools) {
    const tool = listed.get(t.name)
    const admin: IntegrationMcpToolApproval = tool ? approvalOf(tool, byName.get(t.name)) : 'ask'
    const keep: 'ask' | 'off' | null = t.approval && t.approval !== admin ? t.approval : null
    if (!keep) {
      await db
        .delete(integrationMcpConnectionToolChoices)
        .where(
          and(
            eq(integrationMcpConnectionToolChoices.tenantId, server.tenantId),
            eq(integrationMcpConnectionToolChoices.connectionId, connection.id),
            eq(integrationMcpConnectionToolChoices.toolName, t.name)
          )
        )
      continue
    }
    await db
      .insert(integrationMcpConnectionToolChoices)
      .values({
        tenantId: server.tenantId,
        connectionId: connection.id,
        toolName: t.name,
        approval: keep,
      })
      .onConflictDoUpdate({
        target: [
          integrationMcpConnectionToolChoices.tenantId,
          integrationMcpConnectionToolChoices.connectionId,
          integrationMcpConnectionToolChoices.toolName,
        ],
        set: { approval: keep },
      })
  }
  return respond(db, scope.cfg, connection, server)
}

/** `DELETE /api/integrations/mcp/connections/:id/tools`: every tool back to the organisation's choice. */
export async function resetMyMcpToolsAs(
  scope: IntegrationsScope,
  id: string
): Promise<IntegrationMcpMyToolsResponse> {
  const { connection, server } = await loadOwnMcpConnection(scope, id, 'update')
  await scope.db
    .delete(integrationMcpConnectionToolChoices)
    .where(
      and(
        eq(integrationMcpConnectionToolChoices.tenantId, server.tenantId),
        eq(integrationMcpConnectionToolChoices.connectionId, connection.id)
      )
    )
  return respond(scope.db, scope.cfg, connection, server)
}
