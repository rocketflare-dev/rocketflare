/**
 * The organisations an integrations task has anything to do for: one distinct read per table,
 * across every organisation, that answers tenant ids only. The unit's scheduled tasks (`./unit.ts`)
 * iterate these, so an organisation that never installed an integration is never read beyond it. Every read after
 * is under the tenant id handed on, and the scheduler still leaves out organisations where the
 * `integrations` flag or the unit is off.
 *
 * What each task touches, so what its list must cover:
 * - health: connections (their counters, probes, webhook subscriptions, expiry reminders) and
 *   installations (an own app's secret about to expire);
 * - rotation: the secrets of connections (credentials belong to one), installations and remote MCP
 *   servers;
 * - retention: counters, refresh claims and outbound deliveries (each belongs to a connection),
 *   notices and the inbox (which can outlive their connection).
 */
import type { IntegrationsDatabase } from './internal/database'
import {
  integrationConnections,
  integrationInbox,
  integrationInstallations,
  integrationMcpServers,
  integrationNotices,
} from './schema'

/** The tables a task's list reads, by name. */
const TABLES = {
  connections: integrationConnections,
  installations: integrationInstallations,
  mcpServers: integrationMcpServers,
  notices: integrationNotices,
  inbox: integrationInbox,
} as const

/** The distinct tenant ids of every row in the named tables. */
async function tenantsIn(
  db: IntegrationsDatabase,
  names: readonly (keyof typeof TABLES)[]
): Promise<Set<string>> {
  const lists = await Promise.all(
    names.map(async name => {
      const table = TABLES[name] as typeof integrationConnections
      const rows = await db.selectDistinct({ tenantId: table.tenantId }).from(table)
      return rows.map(r => r.tenantId)
    })
  )
  return new Set(lists.flat())
}

/** The organisations the hourly health task settles, probes and reminds. */
export function tenantsWithConnections(db: IntegrationsDatabase): Promise<Set<string>> {
  return tenantsIn(db, ['connections', 'installations'])
}

/** The organisations holding a sealed integration secret, for the nightly re-seal. */
export function tenantsWithSecrets(db: IntegrationsDatabase): Promise<Set<string>> {
  return tenantsIn(db, ['connections', 'installations', 'mcpServers'])
}

/** The organisations holding operational rows, for the nightly retention. */
export function tenantsWithOperationalRows(db: IntegrationsDatabase): Promise<Set<string>> {
  return tenantsIn(db, ['connections', 'notices', 'inbox'])
}
