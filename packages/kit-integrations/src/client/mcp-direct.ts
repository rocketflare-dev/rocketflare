/**
 * `ctx.integrations.mcp(target)`: reviewed code calling an MCP server's tool itself. **The code
 * decides, not a model, so nothing asks a person.** `target` is a declared MCP integration's id
 * (`defineIntegration({ kind: 'mcp' })`) or the slug of a server an admin added.
 *
 * What still gates every call, read again each time:
 * - the `integrations` flag, and the organisation's MCP policy (`off` refuses all three kinds of
 *   MCP use; "every tool asks first" asks nothing of code: it governs what the MODEL may run);
 * - the installation (declared) or the organisation's MCP switch (added) being on;
 * - a connection whoever acts may use (`acting.ts`'s rules: the requester's own, else the
 *   organisation's where allowed; with nobody, the organisation's only; `actAs` only under that
 *   person's consent, and only for a declared integration);
 * - the tool being one the server lists. **Not** the admin's per-tool choices for an added server:
 *   those decide what the MODEL is offered, never what reviewed code may call.
 *
 * Every call writes the one `tool.called` row before it runs (the run's id when in one; a call
 * whose row cannot be written does not run), naming the integration, the server, the connection,
 * its owner and whom it ran as, and every request is a span carrying the same
 * (`rocketflare.integration.*`). What the server answers is returned as data: it is the server's
 * word, so code that hands it to a model treats it as untrusted (`asUntrusted`).
 */

import { recordToolCall } from '@rocketflare/kit-agents/governance/audit'
import type { IntegrationMcpTool } from '@rocketflare/kit-contracts/integrations'
import { MCP_INTEGRATION_ID } from '@rocketflare/kit-contracts/integrations'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { and, eq } from 'drizzle-orm'
import type { ConnectionRow } from '../connections'
import { mcpSessionFor, policyOn, resolveMcpConnection, withFreshMcpTools } from '../mcp'
import { declaredServers } from '../mcp-servers'
import { registeredIntegration } from '../registry'
import { integrationInstallations, integrationMcpServers } from '../schema'
import type { Resolution } from './acting'
import type { ActingParty } from './client'
import { createIntegrationClient } from './client'
import type { ContextIntegrationsDeps } from './context'
import { IntegrationError, NotConnectedError } from './errors'
import {
  cachedDeclaredMcpTools,
  declaredMcpSession,
  isDeclaredMcp,
  listDeclaredMcpTools,
} from './mcp-declared'
import { mcpAgentToolName } from './mcp-tool-shape'
import type { McpSession, McpToolResult } from './mcp-transport'
import { listFresh, mcpSettingsOf } from './tool-lists'

/** What `ctx.integrations.mcp(target)` answers. */
export interface IntegrationMcp {
  /** The tools the server lists now (cached as the server allows). No audit row: nothing runs. */
  listTools(): Promise<readonly IntegrationMcpTool[]>
  /**
   * Call `name` with `args`, with no approval. The result is the server's word: content, whether
   * it says it failed, and its structured content. Treat it as untrusted data; to hand it to a
   * model, wrap it as such (never as instructions).
   */
  callTool(name: string, args?: Record<string, unknown>): Promise<McpToolResult>
}

/** One target opened for a call: the session, the listing and what the record says. */
interface Opened {
  readonly tools: () => Promise<readonly IntegrationMcpTool[]>
  readonly relist: () => Promise<readonly IntegrationMcpTool[]>
  readonly session: McpSession
  readonly row: ConnectionRow
  readonly acting: ActingParty
  readonly unit: string
  readonly notes: Record<string, unknown>
}

const notAllowed = (message: string) => new IntegrationError('mcp_not_allowed', message)

const ownerOf = (c: Pick<ConnectionRow, 'ownerType' | 'ownerUserId'>) =>
  c.ownerType === 'user' ? `user:${c.ownerUserId}` : 'org'

/** The foundation's resolution for a declared integration (`context.ts`: the flag, then `acting.ts`). */
type Resolve = (integration: string, server?: string) => Promise<Resolution>

async function open(
  deps: ContextIntegrationsDeps,
  tenantId: string,
  target: string,
  resolve: Resolve
): Promise<Opened> {
  const { env, who } = deps
  const { policy, keepMs } = await mcpSettingsOf(env, tenantId)
  // `google/calendar`: one server of an integration that has several. A slug has no `/`.
  const [id = target, key = null] = target.split('/', 2)
  const registered = registeredIntegration(env.units, id)
  if (registered) {
    const { definition } = registered
    if (!isDeclaredMcp(definition)) {
      throw notAllowed(`${definition.title} is not an MCP integration: use client() instead`)
    }
    if (policy === 'off') {
      throw notAllowed(
        'The organisation does not allow MCP servers. An admin changes that in Settings.'
      )
    }
    const servers = declaredServers(definition)
    const server = servers.find(s => s.key === key)
    if (!server) {
      throw notAllowed(
        `Name one of the servers of ${definition.title}: ${servers.map(s => (s.key ? `${id}/${s.key}` : id)).join(', ')}`
      )
    }
    // The flag, the installation's switch, its address and who acts: the foundation's rules.
    const resolution = await resolve(id, server.key ?? undefined)
    if (!resolution.ok) throw new NotConnectedError(resolution.hint)
    const client = createIntegrationClient(env, resolution)
    const now = () => (env.now ?? (() => new Date()))()
    const relist = () => listDeclaredMcpTools(env, definition, client, resolution.row, server.key)
    return {
      tools: async () => {
        const cache = (await cachedDeclaredMcpTools(env, tenantId, definition)).of(server.key)
        return cache && listFresh(cache.fetchedAt, keepMs, now()) ? cache.tools : relist()
      },
      relist,
      session: declaredMcpSession(env, definition, client, server.key),
      row: resolution.row,
      acting: resolution.acting,
      unit: registered.unit,
      notes: { integration: definition.id, mcpServer: target },
    }
  }

  if (deps.features && !(await deps.features(tenantId)).includes('integrations')) {
    throw new NotConnectedError('Integrations are not turned on for this organisation.')
  }
  const [server] = await env.db
    .select()
    .from(integrationMcpServers)
    .where(
      and(eq(integrationMcpServers.tenantId, tenantId), eq(integrationMcpServers.slug, target))
    )
  if (!server) throw new NotConnectedError('That MCP server is not available.')
  if (!policyOn(policy)) {
    throw notAllowed(`The organisation's policy does not allow ${server.title} now.`)
  }
  const [installation] = await env.db
    .select({ enabled: integrationInstallations.enabled })
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, tenantId),
        eq(integrationInstallations.integrationId, MCP_INTEGRATION_ID)
      )
    )
  if (installation && !installation.enabled) {
    throw notAllowed('The organisation turned its AI tool connections off.')
  }
  if (who.actAs) {
    // A person's consent to be acted as is given per declared integration; an added server has none.
    throw new NotConnectedError(
      `Acting as a person is only for a declared integration; ${server.title} was added by an admin.`
    )
  }
  const runId = typeof who.runId === 'function' ? who.runId() : (who.runId ?? null)
  const requesterUserId = who.requesterUserId ?? null
  const unit = who.actor.kind === 'system' ? who.actor.unit : KIT_UNIT_IDS.integrations
  const acting: ActingParty = requesterUserId
    ? { actor: who.actor, userId: requesterUserId, actingAs: 'person', runId }
    : { actor: who.actor, userId: null, actingAs: `system:${unit}`, runId }
  const row = await resolveMcpConnection(env, server, acting)
  if (!row || row.state === 'needs_reconnect') {
    throw new NotConnectedError(
      row
        ? `The ${server.title} connection needs to be reconnected.`
        : `${server.title} is not connected for this. Ask an admin to connect it.`
    )
  }
  const session = mcpSessionFor(env, server, row, acting)
  return {
    tools: async () => (await withFreshMcpTools(env, server, acting)).tools,
    // The admin's cache is theirs to refresh: a live list here is read, never kept.
    relist: async () => (await session.listTools()).tools,
    session,
    row,
    acting,
    unit,
    notes: { integration: MCP_INTEGRATION_ID, mcpServer: server.slug, mcpServerId: server.id },
  }
}

/** `ctx.integrations.mcp(target)` for a context bound to `tenantId`. */
export function integrationMcp(
  deps: ContextIntegrationsDeps,
  tenantId: string,
  target: string,
  resolve: Resolve
): IntegrationMcp {
  return {
    async listTools() {
      return (await open(deps, tenantId, target, resolve)).tools()
    },
    async callTool(name, args = {}) {
      const opened = await open(deps, tenantId, target, resolve)
      let listed = (await opened.tools()).find(t => t.name === name)
      // A tool the cache does not hold may be new: the server is asked once before refusing.
      if (!listed) listed = (await opened.relist()).find(t => t.name === name)
      if (!listed) {
        throw new IntegrationError(
          'mcp_tool_not_found',
          `The server does not offer ${name.slice(0, 128)}`
        )
      }
      const { env, who } = deps
      const { row, acting } = opened
      const slug = String(opened.notes.mcpServer)
      let record: Awaited<ReturnType<typeof recordToolCall>>
      try {
        record = await recordToolCall(env.db as never, {
          tenantId: row.tenantId,
          tool: {
            name: mcpAgentToolName(slug.replace('/', '_'), name),
            egress: true,
            sideEffects: listed.readOnlyHint !== true,
          },
          toolCallId: null,
          input: args,
          actorUserId: who.requesterUserId ?? null,
          actor: who.actor,
          domain: opened.unit,
          fullArgs: (env.cfg as { AGENT_AUDIT_FULL_ARGS?: boolean }).AGENT_AUDIT_FULL_ARGS === true,
          runId: acting.runId ?? null,
          data: {
            ...opened.notes,
            mcpTool: name,
            direct: true,
            connectionId: row.id,
            connectionOwner: ownerOf(row),
            actingAs: acting.actingAs,
          },
        })
      } catch {
        throw new IntegrationError(
          'request_failed',
          'This call could not be recorded in the audit log, so it did not run.'
        )
      }
      const startedAt = Date.now()
      try {
        const result = await opened.session.callTool(name, args, listed.inputSchema)
        await record
          .settle(result.isError ? 'error' : 'ok', result, Date.now() - startedAt)
          .catch(() => {})
        return result
      } catch (error) {
        await record.settle('error', undefined, Date.now() - startedAt).catch(() => {})
        throw error
      }
    },
  }
}
