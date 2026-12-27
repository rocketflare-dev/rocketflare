/**
 * Holding connections whose credential was given for somewhere else: `needs_reconnect`, the sealed
 * credential deleted in the same transaction as the change that moved them, so it can never follow.
 */
import type { IntegrationProblem } from '@rocketflare/kit-contracts/integrations'
import { and, eq, inArray, isNull, ne, or, type SQL } from 'drizzle-orm'
import type { IntegrationsScope } from './connections'
import type { IntegrationDefinition } from './define'
import { optionLabel } from './placement'
import { integrationConnections, integrationCredentials } from './schema'

async function hold(
  tx: IntegrationsScope['db'],
  tenantId: string,
  integrationId: string,
  which: SQL | undefined,
  problem: Omit<IntegrationProblem, 'at'>
): Promise<void> {
  const held = await tx
    .update(integrationConnections)
    .set({ state: 'needs_reconnect', lastProblem: { ...problem, at: new Date() } })
    .where(
      and(
        eq(integrationConnections.tenantId, tenantId),
        eq(integrationConnections.integrationId, integrationId),
        ne(integrationConnections.state, 'disconnected'),
        which
      )
    )
    .returning({ id: integrationConnections.id })
  if (held.length === 0) return
  await tx.delete(integrationCredentials).where(
    and(
      eq(integrationCredentials.tenantId, tenantId),
      inArray(
        integrationCredentials.connectionId,
        held.map(h => h.id)
      )
    )
  )
}

/**
 * Every person's own connection of an integration whose address moved. Its owner gave the
 * credential for the old host; only they may give one for the new host, by reconnecting.
 */
export function holdPersonalConnections(
  tx: IntegrationsScope['db'],
  tenantId: string,
  integrationId: string
): Promise<void> {
  return hold(tx, tenantId, integrationId, eq(integrationConnections.ownerType, 'user'), {
    code: 'address_changed',
    message:
      'The address of this integration changed. Reconnect your account to use it at the new address.',
  })
}

/**
 * Every connection, the organisation's and people's own, whose key was given for another value of
 * the setting it follows (`apiKeyAuth({ follows })`) than the one chosen now.
 */
export function holdKeysOfOtherSetting(
  tx: IntegrationsScope['db'],
  tenantId: string,
  definition: IntegrationDefinition,
  chosen: string | null
): Promise<void> {
  const other =
    chosen === null
      ? undefined
      : or(isNull(integrationConnections.keySetting), ne(integrationConnections.keySetting, chosen))
  const label = optionLabel(definition, chosen)
  return hold(tx, tenantId, definition.id, other, {
    code: 'setting_changed',
    message: label
      ? `${definition.title} now uses ${label}. Reconnect with a key for it.`
      : `The settings of ${definition.title} changed. Reconnect it with a new key.`,
  })
}
