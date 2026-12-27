/**
 * A person's own choices for the tools of an account they connected: an AI tool connection's, or an
 * integration's the code declares. What the admin turned Off stays off. Always allow and Needs approval
 * are where a tool starts, and the person sets either for themselves. What applies to a call made with
 * their connection is `mcpEffectiveApproval`, computed for the connection that acts and read again before
 * every call (`client/mcp-tools.ts`, `client/mcp-declared.ts`). The organisation's own connection has
 * none: only the admin's apply.
 *
 * Only the connection's owner reaches them: the connection is theirs (`ownerType: 'user'`,
 * `ownerUserId` the caller; anyone else's, and the organisation's, answers as absent) and the role
 * matrix lets them `update` that instance, so an app that narrows its roles narrows this too.
 */
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import {
  type IntegrationDeclaredTools,
  type IntegrationMcpMyToolsResponse,
  type IntegrationMcpPersonalApproval,
  type IntegrationMcpServerPolicy,
  type IntegrationMcpToolApproval,
  MCP_INTEGRATION_ID,
  mcpEffectiveApproval,
  mcpPersonalChoiceAllowed,
  mcpStricter,
  mcpToolSideEffects,
  type UpdateIntegrationMcpMyToolsRequest,
} from '@rocketflare/kit-contracts/integrations'
import { BadRequestError, ForbiddenError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import { assertCanOn, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { and, eq, inArray, ne } from 'drizzle-orm'
import { mcpToolShapes } from './client/mcp-tool-shape'
import type { McpPolicyDefaults } from './config'
import {
  admitIntegrations,
  type ConnectionRow,
  connectionInstance,
  type IntegrationsScope,
  tenantOf,
} from './connections'
import { declaredTools } from './declared-tools'
import type { IntegrationsDatabase } from './internal/database'
import { approvalOf, type McpServerRow, toMcpServer } from './mcp'
import { declaredListing } from './mcp-servers'
import { hasNativeTools, nativeDeclaredTools } from './native-tools'
import { registeredIntegration } from './registry'
import {
  integrationConnections,
  integrationInstallations,
  integrationMcpConnectionToolChoices,
  integrationMcpServers,
  integrationMcpToolExposures,
  integrationOrgSettings,
} from './schema'

const turnedOff = (tools: string[]) =>
  new BadRequestError(
    `Your organisation turned ${tools.length === 1 ? 'that tool' : 'those tools'} off, so you cannot turn ${tools.length === 1 ? 'it' : 'them'} on`,
    'looser_than_organisation',
    { tools: tools.slice(0, 20) }
  )

/** Store one choice, or with null none. */
async function keepChoice(
  db: IntegrationsDatabase,
  { tenantId, id: connectionId }: Pick<ConnectionRow, 'tenantId' | 'id'>,
  toolName: string,
  approval: IntegrationMcpPersonalApproval | null
): Promise<void> {
  const t = integrationMcpConnectionToolChoices
  if (!approval) {
    await db
      .delete(t)
      .where(
        and(eq(t.tenantId, tenantId), eq(t.connectionId, connectionId), eq(t.toolName, toolName))
      )
    return
  }
  await db
    .insert(t)
    .values({ tenantId, connectionId, toolName, approval })
    .onConflictDoUpdate({ target: [t.tenantId, t.connectionId, t.toolName], set: { approval } })
}

/** The person's choices for one connection, by tool name. */
export async function personalChoicesOf(
  db: Pick<IntegrationsDatabase, 'select'>,
  tenantId: string,
  connectionId: string
): Promise<Map<string, IntegrationMcpPersonalApproval>> {
  return (await personalChoicesOfAll(db, tenantId, [connectionId])).get(connectionId) ?? new Map()
}

/** {@link personalChoicesOf} of several connections, by connection, in one query. */
export async function personalChoicesOfAll(
  db: Pick<IntegrationsDatabase, 'select'>,
  tenantId: string,
  connectionIds: readonly string[]
): Promise<Map<string, Map<string, IntegrationMcpPersonalApproval>>> {
  const out = new Map<string, Map<string, IntegrationMcpPersonalApproval>>()
  if (connectionIds.length === 0) return out
  const rows = await db
    .select()
    .from(integrationMcpConnectionToolChoices)
    .where(
      and(
        eq(integrationMcpConnectionToolChoices.tenantId, tenantId),
        inArray(integrationMcpConnectionToolChoices.connectionId, [...connectionIds])
      )
    )
  for (const { connectionId, toolName, approval } of rows) {
    const of = out.get(connectionId) ?? new Map()
    out.set(connectionId, of.set(toolName, approval))
  }
  return out
}

/**
 * The choice that counts for a call made with `connection` by `userId`: the stored one when the
 * connection is that person's own, else none (the organisation's connection, or another person's,
 * never takes it). `mcpEffectiveApproval` lays it under an admin's Off.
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
      // One the admin has since turned off is nobody's to choose.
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
 * `PUT /api/integrations/mcp/connections/:id/tools`: each named tool as they choose, or `null`
 * back to the organisation's choice. A tool the server does not list, or one the admin turned
 * off, is a 400 and nothing is saved. A choice equal to the admin's is no choice: it is kept as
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
  if (looser.length > 0) throw turnedOff(looser.map(t => t.name))
  for (const t of request.tools) {
    const tool = listed.get(t.name)
    const admin: IntegrationMcpToolApproval = tool ? approvalOf(tool, byName.get(t.name)) : 'ask'
    const keep: IntegrationMcpPersonalApproval | null =
      t.approval && t.approval !== admin ? t.approval : null
    await keepChoice(db, connection, t.name, keep)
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

// ---- An integration the code declares ----------------------------------------------------------

/** `userId`'s own accounts at `integrationIds` that are not turned off. */
const liveOwn = (
  db: Pick<IntegrationsDatabase, 'select'>,
  tenantId: string,
  userId: string,
  integrationIds: readonly string[]
) =>
  db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, tenantId),
        inArray(integrationConnections.integrationId, [...integrationIds]),
        eq(integrationConnections.ownerType, 'user'),
        eq(integrationConnections.ownerUserId, userId),
        ne(integrationConnections.state, 'disconnected')
      )
    )

/**
 * The person's choices for the tools of a declared integration, by tool name, or null with no account
 * of their own there. A choice is made for the integration, so each of several accounts holds it; where
 * they differ (one connected since) the strictest counts.
 */
export async function ownDeclaredChoices(
  db: Pick<IntegrationsDatabase, 'select'>,
  tenantId: string,
  userId: string | null,
  integrationId: string
): Promise<Map<string, IntegrationMcpPersonalApproval> | null> {
  if (!userId) return null
  const accounts = await liveOwn(db, tenantId, userId, [integrationId])
  if (accounts.length === 0) return null
  const out = new Map<string, IntegrationMcpPersonalApproval>()
  for (const { id } of accounts) {
    for (const [name, approval] of await personalChoicesOf(db, tenantId, id)) {
      out.set(name, mcpStricter(out.get(name) ?? 'allow', approval))
    }
  }
  return out
}

/**
 * Is a person's `own` choice for a tool one of their own, and not the organisation's again? The same
 * choice still is one where the tool's start only asks sometimes: chosen, it asks every time.
 */
export function ownChoiceCounts(
  tool: Pick<IntegrationDeclaredTools['tools'][number], 'approval' | 'asksSometimes'>,
  own: IntegrationMcpToolApproval
): boolean {
  if (!mcpPersonalChoiceAllowed(tool.approval, own)) return false
  return own !== tool.approval || tool.asksSometimes === true
}

/**
 * `PUT /api/integrations/:integrationId/my-tools`: each named tool as the caller chooses for their own
 * account, or `null` back to the organisation's choice. 404 with no account of theirs there, 400 for a
 * tool the integration does not have or one the admin turned off, and then nothing is saved.
 */
export async function updateMyDeclaredToolsAs(
  scope: IntegrationsScope,
  integrationId: string,
  request: UpdateIntegrationMcpMyToolsRequest
): Promise<void> {
  const { db, auth, units } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const definition = registeredIntegration(units, integrationId)?.definition
  const accounts =
    definition && (definition.mcp || hasNativeTools(definition))
      ? (await liveOwn(db, tenantId, auth.user.id, [integrationId])).filter(row =>
          auth.ability.can('read', connectionInstance(row, tenantId))
        )
      : []
  if (!definition || accounts.length === 0) throw new NotFoundError('Not found: connection')
  for (const row of accounts) {
    assertCanOn(auth.ability, 'update', connectionInstance(row, tenantId))
  }
  const [installation] = await db
    .select()
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, tenantId),
        eq(integrationInstallations.integrationId, integrationId)
      )
    )
  const choices = installation?.policy.tools
  const declared = definition.mcp
    ? declaredTools(
        definition,
        declaredListing(definition, installation?.mcpTools ?? null),
        choices,
        'any'
      )
    : await nativeDeclaredTools(scope, definition, choices)
  const listed = new Map(declared?.tools.map(t => [t.name, t] as const))
  const unknown = request.tools.filter(t => !listed.has(t.name)).map(t => t.name)
  if (unknown.length > 0) {
    throw new BadRequestError(`${definition.title} has no tool of that name`, 'unknown_tool', {
      unknown: unknown.slice(0, 20),
    })
  }
  const off = request.tools.filter(
    t => t.approval && !mcpPersonalChoiceAllowed(listed.get(t.name)?.approval ?? 'off', t.approval)
  )
  if (off.length > 0) throw turnedOff(off.map(t => t.name))
  for (const { name, approval } of request.tools) {
    const tool = listed.get(name)
    const keep = approval && tool && ownChoiceCounts(tool, approval) ? approval : null
    for (const row of accounts) await keepChoice(db, row, name, keep)
  }
}

/** Which tool a call of it is, for a person to choose of (`Tool.ownChoice`). */
export type OwnChoice = NonNullable<Tool['ownChoice']>

/** Who answered: a request's own context (`requestCtx(c)`) is one. */
export interface OwnToolChooser {
  readonly db: IntegrationsDatabase
  readonly tenantId: string
  readonly userId: string
  readonly actor: Actor
  /** Their ability's answer. It is asked of the connection itself, which `requestCtx`'s type leaves out. */
  can(action: 'update', subject: 'IntegrationConnection'): boolean
}

/**
 * The person always allows this tool of the account they connected: what the answer "Always allow" to
 * its approval stores, and My connections then shows. 403 where their role may not change that
 * connection, as there. Nothing where no account of theirs is left.
 */
export async function alwaysAllowOwnTool(
  person: OwnToolChooser,
  { integrationId, mcpServerId, toolName }: OwnChoice
): Promise<void> {
  const { db, tenantId, userId } = person
  const accounts = (await liveOwn(db, tenantId, userId, [integrationId])).filter(
    row => row.mcpServerId === mcpServerId
  )
  if (accounts.some(row => !person.can('update', connectionInstance(row, tenantId) as never))) {
    throw new ForbiddenError('You may not change this connection')
  }
  for (const row of accounts) await keepChoice(db, row, toolName, 'allow')
}
