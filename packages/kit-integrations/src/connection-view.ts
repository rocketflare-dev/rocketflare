/**
 * A connection row as it goes on the wire (and to an integration's hooks). Kept apart from
 * `connections.ts` so the modules that talk to a vendor (`webhook-subscriptions.ts`) can build the
 * view without importing the services that call them.
 */
import type { IntegrationConnection } from '@rocketflare/kit-contracts/integrations'
import type { ConnectionRow } from './connections'

/** A row on the wire. Never a credential: the vault is a separate table nothing here reads. */
export function toConnection(row: ConnectionRow): IntegrationConnection {
  return {
    id: row.id,
    integrationId: row.integrationId,
    installationId: row.installationId,
    ownerType: row.ownerType,
    ownerUserId: row.ownerUserId,
    label: row.label,
    externalAccountId: row.externalAccountId,
    mcpServerId: row.mcpServerId,
    state: row.state,
    scopes: row.scopes,
    lastProblem: row.lastProblem,
    healthCheckedAt: row.healthCheckedAt,
    lastUsedAt: row.lastUsedAt,
    credentialExpiresAt: row.credentialExpiresAt,
    createdAt: row.createdAt,
    createdByUserId: row.createdByUserId,
    environment: row.environment,
  }
}
