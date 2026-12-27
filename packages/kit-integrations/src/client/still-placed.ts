/**
 * The check that a credential just read is for the place this client calls (`../placement.ts`),
 * for an integration with environments or a key that follows a setting; nothing for any other.
 *
 * **Asked after the credential is read, never before.** A client holds the connection as it was when
 * the call began, and a person may reconnect it elsewhere in between. Whoever makes a connection
 * again writes its place and its credential in one transaction, so a credential of the new place is
 * always read beside a row that says so, and is refused here rather than sent to the old one.
 */
import { and, eq } from 'drizzle-orm'
import type { ConnectionRow } from '../connections'
import type { IntegrationDefinition } from '../define'
import type { IntegrationsDatabase } from '../internal/database'
import { chosenKeySetting, placedDefinition, variesByConnection } from '../placement'
import { integrationConnections, integrationInstallations } from '../schema'
import type { ClientEnv } from './env'
import { IntegrationError } from './errors'
import { flagConnection } from './flag'

const reconnect = () =>
  new IntegrationError('needs_reconnect', 'The connection needs to be reconnected')

/** The integration as this connection sees it now, or a refusal: reconnect. */
export async function stillPlaced(
  env: ClientEnv,
  definition: IntegrationDefinition,
  row: ConnectionRow
): Promise<IntegrationDefinition> {
  if (!variesByConnection(definition)) return definition
  const [now] = await env.db
    .select({
      environment: integrationConnections.environment,
      keySetting: integrationConnections.keySetting,
      settings: integrationInstallations.settings,
    })
    .from(integrationConnections)
    .innerJoin(
      integrationInstallations,
      and(
        eq(integrationInstallations.id, integrationConnections.installationId),
        eq(integrationInstallations.tenantId, integrationConnections.tenantId)
      )
    )
    .where(
      and(eq(integrationConnections.tenantId, row.tenantId), eq(integrationConnections.id, row.id))
    )
  if (!now) throw reconnect()
  const current = chosenKeySetting(definition, now.settings) === now.keySetting
  if (!current || !placedDefinition(definition, now)) {
    // It was made before the integration had places, or a setting changed while it was being made.
    await flagConnection(env, row, 'needs_reconnect', {
      code: 'setting_changed',
      message: `${definition.title} has to be connected again to be used as it is set up now.`,
    })
    throw reconnect()
  }
  const placed = placedDefinition(definition, row)
  // The connection was made again, elsewhere, while this call held it as it was.
  if (!placed || now.environment !== row.environment || now.keySetting !== row.keySetting) {
    throw reconnect()
  }
  return placed
}

/**
 * Store what a refresh brought only while the connection is still in the environment it was
 * refreshed in, its row locked: a connection made again meanwhile keeps its own credential.
 */
export async function whileInPlace(
  env: ClientEnv,
  definition: IntegrationDefinition,
  row: ConnectionRow,
  store: (db: IntegrationsDatabase) => Promise<void>
): Promise<void> {
  if (!variesByConnection(definition)) return store(env.db)
  await env.db.transaction(async tx => {
    const [now] = await tx
      .select({ environment: integrationConnections.environment })
      .from(integrationConnections)
      .where(
        and(
          eq(integrationConnections.tenantId, row.tenantId),
          eq(integrationConnections.id, row.id)
        )
      )
      .for('update')
    if (now && now.environment === row.environment) await store(tx)
  })
}
