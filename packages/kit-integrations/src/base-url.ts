/**
 * The address an installation holds, for the paths that build a client from a connection row
 * instead of resolving one (`resolveConnection` answers it with the row): connect, probe, revoke.
 */
import { and, eq } from 'drizzle-orm'
import type { ConnectionRow } from './connections'
import type { IntegrationsDatabase } from './internal/database'
import { integrationInstallations } from './schema'

export async function installationBaseUrl(
  db: IntegrationsDatabase,
  row: Pick<ConnectionRow, 'tenantId' | 'installationId'>
): Promise<string | null> {
  const [installation] = await db
    .select({ baseUrl: integrationInstallations.baseUrl })
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, row.tenantId),
        eq(integrationInstallations.id, row.installationId)
      )
    )
  return installation?.baseUrl ?? null
}
