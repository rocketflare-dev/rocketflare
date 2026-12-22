/**
 * The platform admin's view of integrations (`GET /api/admin/integrations`): for each integration the
 * app declares, how many connections are in each state, and in how many organisations it is turned on.
 * **Counts and ids only.** This is a cross-tenant read, so it asserts the global-admin flag itself,
 * first (`assertGlobalAdmin`, the admin console's own door), and its two queries group by integration
 * and state without ever selecting an organisation, person, label or credential.
 */
import type { AdminIntegrationCounts } from '@rocketflare/kit-contracts/integrations'
import { assertGlobalAdmin } from '@rocketflare/kit-core/admin/admin-console'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { count, countDistinct, eq } from 'drizzle-orm'
import type { IntegrationsDatabase } from './internal/database'
import { type IntegrationUnit, registeredIntegrations } from './registry'
import { integrationConnections, integrationInstallations } from './schema'

export interface AdminIntegrationsScope {
  readonly db: IntegrationsDatabase
  readonly units: readonly IntegrationUnit[]
  readonly auth: Pick<AuthContext, 'isGlobalAdmin'>
}

export async function adminIntegrationCountsAs(
  scope: AdminIntegrationsScope
): Promise<AdminIntegrationCounts> {
  assertGlobalAdmin(scope.auth)
  const { db, units } = scope
  const [byState, enabled] = await Promise.all([
    db
      .select({
        integrationId: integrationConnections.integrationId,
        state: integrationConnections.state,
        n: count(),
      })
      .from(integrationConnections)
      .groupBy(integrationConnections.integrationId, integrationConnections.state),
    db
      .select({
        integrationId: integrationInstallations.integrationId,
        organisations: countDistinct(integrationInstallations.tenantId),
      })
      .from(integrationInstallations)
      .where(eq(integrationInstallations.enabled, true))
      .groupBy(integrationInstallations.integrationId),
  ])
  return {
    items: registeredIntegrations(units).map(({ definition }) => {
      const counts = { healthy: 0, degraded: 0, needs_reconnect: 0, error: 0, disconnected: 0 }
      for (const row of byState) {
        if (row.integrationId === definition.id) counts[row.state] = Number(row.n)
      }
      return {
        integrationId: definition.id,
        title: definition.title,
        counts,
        total: Object.values(counts).reduce((a, b) => a + b, 0),
        organisations: Number(
          enabled.find(e => e.integrationId === definition.id)?.organisations ?? 0
        ),
      }
    }),
  }
}
