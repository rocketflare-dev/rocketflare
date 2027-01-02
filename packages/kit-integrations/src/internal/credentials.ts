/**
 * The credential vault: a connection's sealed values (`integration_credentials`), one row per
 * name. Every value is sealed with the keyring (`@rocketflare/kit-sdk/secrets`, `kid` in the value)
 * and **bound to its row**: the AAD is the table and the row's id, so a ciphertext copied into
 * another row, or another connection, stops opening.
 *
 * Nothing here returns a stored value to a route: `readCredentials` is for the client, at the
 * last moment before a call, and its result never leaves the process that asked.
 */
import {
  type KeyringConfig,
  openSecret,
  sealedKeyId,
  sealSecret,
} from '@rocketflare/kit-core/identity/providers/internal/keyring'
import { and, eq } from 'drizzle-orm'
import { integrationCredentials } from '../schema'
import type { IntegrationsDatabase } from './database'

/** The AAD a credential row's value is bound to. */
export const credentialAad = (rowId: string) => `integration_credentials:${rowId}`

/** The AAD an installation's own-app secret is bound to. */
export const ownAppSecretAad = (installationId: string) =>
  `integration_installations:${installationId}:own_app_secret`

/**
 * The AAD a webhook endpoint's secret is bound to. The current and the previous secret share it, so
 * a rotation moves a ciphertext from one column to the other without opening it.
 */
export const webhookSecretAad = (endpointId: string) =>
  `integration_webhook_endpoints:${endpointId}:secret`

/** The AAD a remote MCP server's registered OAuth client is bound to. */
export const mcpOAuthClientAad = (serverId: string) =>
  `integration_mcp_servers:${serverId}:oauth_client`

type SecretsKeys = KeyringConfig

/** One sealed value to store: a field of the credential, and when it stops working. */
export interface CredentialInput {
  readonly name: string
  readonly value: string
  readonly expiresAt?: Date | null
}

/**
 * Store (or replace) one named value of a connection. The connection must be this tenant's: the
 * caller has already loaded it by tenant and id. `knownId`: the row that held this name when the
 * caller read the connection, which saves looking it up; a row gone since is looked up after all.
 */
export async function putCredential(
  db: IntegrationsDatabase,
  config: SecretsKeys,
  scope: { tenantId: string; connectionId: string },
  input: CredentialInput,
  knownId?: string
): Promise<void> {
  const existing = async () =>
    (
      await db
        .select({ id: integrationCredentials.id })
        .from(integrationCredentials)
        .where(
          and(
            eq(integrationCredentials.tenantId, scope.tenantId),
            eq(integrationCredentials.connectionId, scope.connectionId),
            eq(integrationCredentials.name, input.name)
          )
        )
    )[0]
  const expiresAt = input.expiresAt ?? null
  const update = async (id: string): Promise<boolean> => {
    const valueEnc = await sealSecret(config, input.value, { aad: credentialAad(id) })
    const updated = await db
      .update(integrationCredentials)
      .set({ valueEnc, kid: sealedKeyId(valueEnc), expiresAt })
      .where(
        and(
          eq(integrationCredentials.id, id),
          eq(integrationCredentials.tenantId, scope.tenantId),
          eq(integrationCredentials.connectionId, scope.connectionId),
          eq(integrationCredentials.name, input.name)
        )
      )
      .returning({ id: integrationCredentials.id })
    return updated.length > 0
  }
  if (knownId && (await update(knownId))) return
  const found = await existing()
  if (found) {
    await update(found.id)
    return
  }
  const id = crypto.randomUUID()
  const valueEnc = await sealSecret(config, input.value, { aad: credentialAad(id) })
  const inserted = await db
    .insert(integrationCredentials)
    .values({
      id,
      tenantId: scope.tenantId,
      connectionId: scope.connectionId,
      name: input.name,
      valueEnc,
      kid: sealedKeyId(valueEnc),
      expiresAt,
    })
    .onConflictDoNothing()
    .returning({ id: integrationCredentials.id })
  if (inserted.length > 0) return
  // Another writer stored this name between our read and insert: replace its value under its id.
  const raced = await existing()
  if (raced) await update(raced.id)
}

/** A connection's credential, opened: each name's value, and the earliest expiry among them. */
export interface OpenedCredentials {
  readonly values: Readonly<Record<string, string>>
  readonly expiresAt: Readonly<Record<string, Date | null>>
  /** The row each name is stored in: `putCredential`'s `knownId`. */
  readonly ids: Readonly<Record<string, string>>
}

/** Open every value of a connection. Only the client calls this, just before a call. */
export async function readCredentials(
  db: IntegrationsDatabase,
  config: SecretsKeys,
  scope: { tenantId: string; connectionId: string }
): Promise<OpenedCredentials> {
  const rows = await db
    .select()
    .from(integrationCredentials)
    .where(
      and(
        eq(integrationCredentials.tenantId, scope.tenantId),
        eq(integrationCredentials.connectionId, scope.connectionId)
      )
    )
  const values: Record<string, string> = {}
  const expiresAt: Record<string, Date | null> = {}
  const ids: Record<string, string> = {}
  for (const row of rows) {
    const aad = credentialAad(row.id)
    values[row.name] = await openSecret(config, row.valueEnc, { aad })
    expiresAt[row.name] = row.expiresAt
    ids[row.name] = row.id
    // A value sealed before the keyring (version 0) has no binding to its row: it opens, and is
    // sealed again bound to this row now. A v1 value never takes this path, so its binding is
    // never weakened: a v1 value copied from another row fails `openSecret` above.
    if (sealedKeyId(row.valueEnc) === null)
      await bindLegacy(db, config, row, values[row.name] as string)
  }
  return { values, expiresAt, ids }
}

/** Seal a legacy value again, bound to its row; written only if the row still holds what was read. */
async function bindLegacy(
  db: IntegrationsDatabase,
  config: SecretsKeys,
  row: { id: string; tenantId: string; valueEnc: string },
  plaintext: string
): Promise<void> {
  const valueEnc = await sealSecret(config, plaintext, { aad: credentialAad(row.id) })
  await db
    .update(integrationCredentials)
    .set({ valueEnc, kid: sealedKeyId(valueEnc) })
    .where(
      and(
        eq(integrationCredentials.id, row.id),
        eq(integrationCredentials.tenantId, row.tenantId),
        eq(integrationCredentials.valueEnc, row.valueEnc)
      )
    )
}

/** Which names a connection holds, never a value. */
export async function credentialNames(
  db: IntegrationsDatabase,
  scope: { tenantId: string; connectionId: string }
): Promise<string[]> {
  const rows = await db
    .select({ name: integrationCredentials.name })
    .from(integrationCredentials)
    .where(
      and(
        eq(integrationCredentials.tenantId, scope.tenantId),
        eq(integrationCredentials.connectionId, scope.connectionId)
      )
    )
  return rows.map(r => r.name).sort()
}

/** Delete every value of a connection (a disconnect). */
export async function deleteCredentials(
  db: IntegrationsDatabase,
  scope: { tenantId: string; connectionId: string }
): Promise<void> {
  await db
    .delete(integrationCredentials)
    .where(
      and(
        eq(integrationCredentials.tenantId, scope.tenantId),
        eq(integrationCredentials.connectionId, scope.connectionId)
      )
    )
}
