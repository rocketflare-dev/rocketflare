/**
 * Home's "Connect your accounts": the reader's own accounts that agents would use for them and that
 * they have not connected (or whose sign-in stopped working), one line each, and nothing at all
 * (`null`) when nothing is outstanding, so the section is not on the page. One read, scoped to the
 * reader and their organisation: another person's connection is never read into an answer.
 *
 * A line is an integration (declared, or an AI tool connection an admin added) where ALL hold:
 * it takes a personal account (`user` or `both`); it is turned on; the organisation lets people
 * connect their own (the installation's policy, or the AI tool connection's ownership); agents or
 * workflows use something from it (a declared integration's tools, its MCP tools, or a trigger that
 * acts as people; for an AI tool connection at least one tool that is not Off); the reader's matrix
 * lets them connect it; and the reader has no working connection of their own: none (or turned
 * off), or one that needs reconnecting.
 */

import { agentDefinitions } from '@rocketflare/kit-agents/definition'
import { agentDirectoryOf } from '@rocketflare/kit-agents/unit'
import type { HomeConnectItem, HomeConnections } from '@rocketflare/kit-contracts/home'
import { MCP_INTEGRATION_ID, mcpLogoSchema } from '@rocketflare/kit-contracts/integrations'
import { hasFeature } from '@rocketflare/kit-core/features/internal/flags'
import type { HomeContext } from '@rocketflare/kit-core/home/home'
import { tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import { and, eq, inArray } from 'drizzle-orm'
import type { IntegrationsConfig } from './config'
import { connectionInstance, INTEGRATIONS_FEATURE } from './connections'
import type { IntegrationDefinition } from './define'
import type { IntegrationsDatabase } from './internal/database'
import { mcpServersForOwnAccounts } from './mcp'
import { accountAllowed } from './mcp-servers'
import { type IntegrationUnit, registeredIntegrations } from './registry'
import { integrationConnections, integrationInstallations } from './schema'

/** How many lines Home shows; the rest are a count. */
export const HOME_CONNECTION_ITEMS = 5

type ConnectionRow = typeof integrationConnections.$inferSelect

/** The states in which a person's own connection still works for them. */
const WORKING = new Set(['healthy', 'degraded', 'error'])

/** Where the person stands with one account: connected, or the line they are owed. */
function standing(
  own: readonly ConnectionRow[]
): { working: true } | { working: false; reconnect: ConnectionRow | null } {
  if (own.some(row => WORKING.has(row.state))) return { working: true }
  return { working: false, reconnect: own.find(row => row.state === 'needs_reconnect') ?? null }
}

function itemOf(
  base: Pick<HomeConnectItem, 'key' | 'integrationId' | 'mcpServerId' | 'title' | 'iconUrl'>,
  method: HomeConnectItem['method'],
  reconnect: ConnectionRow | null,
  why?: string
): HomeConnectItem {
  return reconnect
    ? {
        ...base,
        status: 'reconnect_needed',
        reason: why ?? `Reconnect ${base.title}: it stopped accepting your sign-in`,
        action: 'Reconnect',
        method,
        connectionId: reconnect.id,
      }
    : {
        ...base,
        status: 'not_connected',
        reason: `Agents use ${base.title} for you`,
        action: 'Connect',
        method,
        connectionId: null,
      }
}

/** Does anything in the app act through this integration: tools, MCP tools or a trigger acting as people? */
function usedByAgents(
  definition: IntegrationDefinition,
  units: readonly IntegrationUnit[]
): boolean {
  if (definition.tools || definition.products || definition.mcp) return true
  try {
    const prefix = `${definition.id}.`
    return agentDefinitions(agentDirectoryOf(units)).some(agent =>
      [...(agent.triggers ?? []), ...(agent.bindable ?? [])].some(
        t => String(t.event).startsWith(prefix) && t.actAs !== undefined
      )
    )
  } catch {
    return false
  }
}

function methodOf(auth: readonly { kind: string }[]): HomeConnectItem['method'] {
  if (auth.some(a => a.kind === 'oauth2')) return 'oauth2'
  return auth.some(a => a.kind === 'api_key') ? 'api_key' : 'none'
}

export async function homeConnections(ctx: HomeContext): Promise<HomeConnections | null> {
  const { auth } = ctx
  if (!hasFeature(auth, INTEGRATIONS_FEATURE)) return null
  const db = ctx.db as unknown as IntegrationsDatabase
  const units = (ctx.units ?? []) as unknown as readonly IntegrationUnit[]
  const tenantId = auth.tenantId
  const me = auth.user.id
  const may = (action: 'read' | 'create', integrationId: string) =>
    auth.ability.can(
      action,
      action === 'read'
        ? tenantInstance('Integration', { tenantId, integrationId }, tenantId)
        : tenantInstance(
            'IntegrationConnection',
            { tenantId, integrationId, ownerType: 'user', ownerUserId: me },
            tenantId
          )
    )

  const declared = registeredIntegrations(units).filter(
    ({ definition }) =>
      definition.ownership !== 'org' &&
      may('read', definition.id) &&
      may('create', definition.id) &&
      usedByAgents(definition, units)
  )
  const servers =
    may('read', MCP_INTEGRATION_ID) && may('create', MCP_INTEGRATION_ID)
      ? await mcpServersForOwnAccounts({ db, cfg: ctx.cfg as unknown as IntegrationsConfig, auth })
      : []
  if (declared.length === 0 && servers.length === 0) return null

  const ids = [
    ...declared.map(d => d.definition.id),
    ...(servers.length > 0 ? [MCP_INTEGRATION_ID] : []),
  ]
  const [installations, own] = await Promise.all([
    declared.length === 0
      ? []
      : db
          .select()
          .from(integrationInstallations)
          .where(
            and(
              eq(integrationInstallations.tenantId, tenantId),
              inArray(
                integrationInstallations.integrationId,
                declared.map(d => d.definition.id)
              )
            )
          ),
    // Only the reader's own rows are ever read: another person's connection cannot count.
    db
      .select()
      .from(integrationConnections)
      .where(
        and(
          eq(integrationConnections.tenantId, tenantId),
          eq(integrationConnections.ownerType, 'user'),
          eq(integrationConnections.ownerUserId, me),
          inArray(integrationConnections.integrationId, ids)
        )
      ),
  ])

  const lines: HomeConnectItem[] = []
  for (const { definition } of declared) {
    const installation = installations.find(i => i.integrationId === definition.id)
    if (!installation?.enabled || !installation.policy.allowUserConnections) continue
    // An integration at the organisation's own address cannot connect before it is entered.
    if (definition.baseUrl && !installation.baseUrl) continue
    const mine = own.filter(row => row.integrationId === definition.id)
    const allowed = mine.filter(row => accountAllowed(installation.policy, row))
    const barred = mine.find(row => WORKING.has(row.state) && !allowed.includes(row))
    const found = standing(allowed)
    const state =
      barred && !found.working && !found.reconnect
        ? { working: false as const, reconnect: barred }
        : found
    if (state.working) continue
    if (
      state.reconnect &&
      !auth.ability.can('update', connectionInstance(state.reconnect, tenantId))
    ) {
      continue
    }
    lines.push(
      itemOf(
        {
          key: definition.id,
          integrationId: definition.id,
          mcpServerId: null,
          title: definition.title,
          iconUrl: definition.icon ?? null,
        },
        methodOf(definition.auth),
        state.reconnect,
        state.reconnect === barred
          ? `Reconnect ${definition.title}: your organisation does not allow the account you used`
          : undefined
      )
    )
  }
  for (const server of servers) {
    const state = standing(own.filter(row => row.mcpServerId === server.id))
    if (state.working) continue
    if (
      state.reconnect &&
      !auth.ability.can('update', connectionInstance(state.reconnect, tenantId))
    ) {
      continue
    }
    lines.push(
      itemOf(
        {
          key: `mcp:${server.id}`,
          integrationId: MCP_INTEGRATION_ID,
          mcpServerId: server.id,
          title: server.title,
          iconUrl: server.logo && mcpLogoSchema.safeParse(server.logo).success ? server.logo : null,
        },
        server.auth.kind === 'oauth2'
          ? 'oauth2'
          : server.auth.kind === 'api_key'
            ? 'api_key'
            : 'none',
        state.reconnect
      )
    )
  }
  if (lines.length === 0) return null
  return { total: lines.length, items: lines.slice(0, HOME_CONNECTION_ITEMS) }
}
