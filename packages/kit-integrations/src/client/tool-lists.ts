/**
 * How old a kept `tools/list` may be, and who asks for it again. A workspace keeps one list a server
 * (a declared product's on its installation, an added server's on its row) for as long as its MCP tool
 * cache setting says (`integration_org_settings.mcp_tools_cache_minutes`); what the server says
 * (`ttlMs`) does not count, because one that says "no time at all" had every answer wait for it.
 *
 * **An answer never waits for a list it already has.** It uses the kept one, whatever its age, and one
 * older than the setting is queued to be fetched again (`integrations.list-tools`), once for the
 * workspace: the claim is a conditional update of the row that holds the list. The server checks every
 * call itself, so an old list can only describe a tool as it was. The hourly check fetches one too
 * (`mcp-declared.ts`, `../mcp.ts`), which is all there is where no queue is bound.
 */
import {
  DEFAULT_MCP_TOOLS_CACHE_MINUTES,
  type IntegrationMcpServerPolicy,
} from '@rocketflare/kit-contracts/integrations'
import { enqueueJob } from '@rocketflare/kit-core/jobs/internal/producer'
import { and, eq, sql } from 'drizzle-orm'
import { integrationInstallations, integrationMcpServers, integrationOrgSettings } from '../schema'
import type { ClientEnv } from './env'

/** Once a list is asked for again, nobody asks for it again for this long, however that ends. */
export const RELIST_CLAIM_MS = 10 * 60_000

/** What the organisation chose for its MCP servers. */
export interface McpSettings {
  readonly policy: IntegrationMcpServerPolicy
  /** How long a kept list stands before it is asked for again. */
  readonly keepMs: number
}

/** The organisation's MCP settings (no row: every default), read for this call, never kept. */
export async function mcpSettingsOf(
  env: Pick<ClientEnv, 'db' | 'cfg'>,
  tenantId: string
): Promise<McpSettings> {
  const [row] = await env.db
    .select({
      policy: integrationOrgSettings.mcpServers,
      minutes: integrationOrgSettings.mcpToolsCacheMinutes,
    })
    .from(integrationOrgSettings)
    .where(eq(integrationOrgSettings.tenantId, tenantId))
  return {
    policy: row?.policy ?? env.cfg.INTEGRATIONS_MCP_SERVERS_DEFAULT,
    keepMs: (row?.minutes ?? DEFAULT_MCP_TOOLS_CACHE_MINUTES) * 60_000,
  }
}

/** Is a list fetched at `fetchedAt` still within `keepMs`? One never fetched is not. */
export function listFresh(
  fetchedAt: Date | string | null | undefined,
  keepMs: number,
  now: Date
): boolean {
  return !!fetchedAt && new Date(fetchedAt).getTime() + keepMs > now.getTime()
}

/** Which kept list to fetch again, and over whose connection. */
export interface Relist {
  readonly tenantId: string
  readonly integrationId: string
  readonly connectionId: string
  /** The server an organisation added; absent for a declared integration. */
  readonly mcpServerId?: string
}

/**
 * Queue one fetch of a stale list, unless somebody has within {@link RELIST_CLAIM_MS}. Best effort:
 * the kept list stands, so nothing here fails or holds up an answer beyond the one statement.
 */
export async function queueRelist(
  env: Pick<ClientEnv, 'db' | 'now' | 'jobs'>,
  relist: Relist
): Promise<boolean> {
  if (!env.jobs) return false
  try {
    if (!(await claimRelist(env, relist))) return false
    await enqueueJob(env.jobs, { type: 'integrations.list-tools', payload: relist })
    return true
  } catch {
    return false
  }
}

async function claimRelist(
  env: Pick<ClientEnv, 'db' | 'now'>,
  { tenantId, integrationId, mcpServerId }: Relist
): Promise<boolean> {
  const now = (env.now ?? (() => new Date()))()
  const until = new Date(now.getTime() + RELIST_CLAIM_MS).toISOString()
  const claim = JSON.stringify({ retryAt: until })
  if (mcpServerId) {
    const column = integrationMcpServers.toolsCache
    const won = await env.db
      .update(integrationMcpServers)
      .set({ toolsCache: sql`${column} || ${claim}::jsonb` })
      .where(
        and(
          eq(integrationMcpServers.tenantId, tenantId),
          eq(integrationMcpServers.id, mcpServerId),
          sql`coalesce((${column} ->> 'retryAt')::timestamptz, '-infinity') <= ${now.toISOString()}::timestamptz`
        )
      )
      .returning({ id: integrationMcpServers.id })
    return won.length > 0
  }
  const column = integrationInstallations.mcpTools
  const won = await env.db
    .update(integrationInstallations)
    .set({ mcpTools: sql`${column} || ${claim}::jsonb` })
    .where(
      and(
        eq(integrationInstallations.tenantId, tenantId),
        eq(integrationInstallations.integrationId, integrationId),
        sql`coalesce((${column} ->> 'retryAt')::timestamptz, '-infinity') <= ${now.toISOString()}::timestamptz`
      )
    )
    .returning({ id: integrationInstallations.id })
  return won.length > 0
}
