/**
 * `integrations.list-tools`: fetch again the tools of one MCP server, or of one declared
 * integration's servers, that are older than the organisation keeps them (`client/tool-lists.ts`),
 * over the connection the message names, as the unit and never as its owner. One that has been
 * disconnected or refused since, or an organisation that turned MCP servers off, is left alone. A
 * failure is logged and not retried: the kept list stands, and the next answer after the claim asks
 * again.
 */
import { MCP_INTEGRATION_ID } from '@rocketflare/kit-contracts/integrations'
import type { JobHandler } from '@rocketflare/kit-core/jobs/internal/consumer'
import { and, eq } from 'drizzle-orm'
import { installationBaseUrl } from './base-url'
import { createIntegrationClient } from './client/client'
import type { ClientEnv } from './client/env'
import { isDeclaredMcp, listDeclaredMcpTools } from './client/mcp-declared'
import { listFresh, mcpSettingsOf } from './client/tool-lists'
import type { IntegrationsConfig } from './config'
import type { ConnectionRow } from './connections'
import { relistMcpServer } from './mcp'
import { declaredListing, permits, serversOn } from './mcp-servers'
import { type IntegrationUnit, registeredIntegration } from './registry'
import { integrationConnections, integrationInstallations } from './schema'

export const handleIntegrationsListTools: JobHandler<'integrations.list-tools'> = async (
  { payload },
  ctx
) => {
  const env: ClientEnv = {
    db: ctx.db as never,
    cfg: ctx.config as unknown as IntegrationsConfig,
    units: ctx.units as readonly IntegrationUnit[],
    ...(ctx.tracer && { tracer: ctx.tracer }),
  }
  const failed = (err: unknown, server: string | null) =>
    ctx.logger.warn(
      { err, tenantId: payload.tenantId, integration: payload.integrationId, server },
      'integrations.list-tools: a list of tools could not be fetched; the kept one stands'
    )
  const [found] = await env.db
    .select({ row: integrationConnections, installation: integrationInstallations })
    .from(integrationConnections)
    .innerJoin(
      integrationInstallations,
      and(
        eq(integrationInstallations.id, integrationConnections.installationId),
        eq(integrationInstallations.tenantId, integrationConnections.tenantId)
      )
    )
    .where(
      and(
        eq(integrationConnections.tenantId, payload.tenantId),
        eq(integrationConnections.id, payload.connectionId),
        eq(integrationConnections.integrationId, payload.integrationId)
      )
    )
  if (!found?.installation.enabled) return
  const { row, installation } = found
  if (row.state === 'disconnected' || row.state === 'needs_reconnect') return
  const { policy, keepMs } = await mcpSettingsOf(env, payload.tenantId)
  if (policy === 'off') return
  const acting = (unit: string) => ({
    actor: ctx.actor,
    userId: null,
    actingAs: `system:${unit}`,
  })
  if (row.integrationId === MCP_INTEGRATION_ID) {
    await relistMcpServer(env, row, acting('kit-integrations')).catch(err => failed(err, null))
    return
  }
  const registered = registeredIntegration(env.units, row.integrationId)
  if (!registered || !isDeclaredMcp(registered.definition)) return
  const { definition } = registered
  const kept = declaredListing(definition, installation.mcpTools)
  const now = new Date()
  const old = serversOn(definition, installation.policy)
    .filter(s => permits(row, s))
    .filter(s => !listFresh(kept.of(s.key)?.fetchedAt, keepMs, now))
  if (old.length === 0) return
  const client = createIntegrationClient(env, {
    registered,
    row: row as ConnectionRow,
    acting: acting(registered.unit),
    baseUrl: await installationBaseUrl(env.db, row),
  })
  await Promise.all(
    old.map(s =>
      listDeclaredMcpTools(env, definition, client, row, s.key).catch(err => failed(err, s.key))
    )
  )
}
