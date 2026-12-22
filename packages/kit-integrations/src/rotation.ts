/**
 * The rotation job's body: re-seal an organisation's integration secrets under the current key.
 * An operator rotates by setting a new `OAUTH_ENCRYPTION_KEY` and moving the old one to
 * `OAUTH_ENCRYPTION_KEY_PREVIOUS` (`@rocketflare/kit-sdk/secrets`); the nightly task runs this for
 * every organisation, and the previous key may be dropped once a run reports nothing `failed` and
 * nothing `remaining` anywhere.
 *
 * Each row is opened with its own AAD and sealed again with it, and written back only if the
 * stored value is still the one that was read, so a connection that refreshed its token in the
 * meantime keeps the newer value. A row that cannot be opened (its key was dropped too early, its
 * value was copied from elsewhere) is counted, logged by the caller and left as it is: one bad row
 * never stops the rest.
 */
import {
  isSealedWithCurrentKey,
  type KeyringConfig,
  resealSecret,
  sealedKeyId,
} from '@rocketflare/kit-core/identity/providers/internal/keyring'
import { and, asc, eq, gt } from 'drizzle-orm'
import { credentialAad, mcpOAuthClientAad, ownAppSecretAad } from './internal/credentials'
import type { IntegrationsDatabase } from './internal/database'
import { integrationCredentials, integrationInstallations, integrationMcpServers } from './schema'

const BATCH = 100

/** What a rotation run did for one organisation. */
export interface RotationReport {
  /** Rows now under the current key. */
  readonly resealed: number
  /** Rows that could not be opened with either key; left unchanged. */
  readonly failed: number
  /** Rows already under the current key. */
  readonly current: number
}

/** Re-seal every credential, own-app secret and MCP server's registered client of `tenantId` not under the current key. */
export async function rotateSecrets(
  db: IntegrationsDatabase,
  config: KeyringConfig,
  tenantId: string
): Promise<RotationReport> {
  let resealed = 0
  let failed = 0
  let current = 0

  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    const rows = await db
      .select()
      .from(integrationCredentials)
      .where(
        and(eq(integrationCredentials.tenantId, tenantId), gt(integrationCredentials.id, after))
      )
      .orderBy(asc(integrationCredentials.id))
      .limit(BATCH)
    if (rows.length === 0) break
    for (const row of rows) {
      after = row.id
      try {
        const next = await resealSecret(config, row.valueEnc, { aad: credentialAad(row.id) })
        if (!next.changed) {
          current++
          continue
        }
        const written = await db
          .update(integrationCredentials)
          .set({ valueEnc: next.sealed, kid: sealedKeyId(next.sealed) })
          .where(
            and(
              eq(integrationCredentials.id, row.id),
              eq(integrationCredentials.tenantId, tenantId),
              eq(integrationCredentials.valueEnc, row.valueEnc)
            )
          )
          .returning({ id: integrationCredentials.id })
        // A concurrent refresh wrote a newer value, sealed under the current key already.
        if (written.length > 0) resealed++
        else current++
      } catch {
        failed++
      }
    }
  }

  let afterInstallation = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    const rows = await db
      .select({
        id: integrationInstallations.id,
        secret: integrationInstallations.ownAppSecretEnc,
      })
      .from(integrationInstallations)
      .where(
        and(
          eq(integrationInstallations.tenantId, tenantId),
          gt(integrationInstallations.id, afterInstallation)
        )
      )
      .orderBy(asc(integrationInstallations.id))
      .limit(BATCH)
    if (rows.length === 0) break
    for (const row of rows) {
      afterInstallation = row.id
      if (!row.secret) continue
      try {
        if (await isSealedWithCurrentKey(config, row.secret)) {
          current++
          continue
        }
        const next = await resealSecret(config, row.secret, { aad: ownAppSecretAad(row.id) })
        const written = await db
          .update(integrationInstallations)
          .set({ ownAppSecretEnc: next.sealed })
          .where(
            and(
              eq(integrationInstallations.id, row.id),
              eq(integrationInstallations.tenantId, tenantId),
              eq(integrationInstallations.ownAppSecretEnc, row.secret)
            )
          )
          .returning({ id: integrationInstallations.id })
        if (written.length > 0) resealed++
        else current++
      } catch {
        failed++
      }
    }
  }
  // A remote MCP server's registered OAuth client (`mcp-connect.ts`), bound to the server row.
  const servers = await db
    .select({ id: integrationMcpServers.id, sealed: integrationMcpServers.oauthClientEnc })
    .from(integrationMcpServers)
    .where(eq(integrationMcpServers.tenantId, tenantId))
  for (const row of servers) {
    if (!row.sealed) continue
    try {
      if (await isSealedWithCurrentKey(config, row.sealed)) {
        current++
        continue
      }
      const next = await resealSecret(config, row.sealed, { aad: mcpOAuthClientAad(row.id) })
      const written = await db
        .update(integrationMcpServers)
        .set({ oauthClientEnc: next.sealed })
        .where(
          and(
            eq(integrationMcpServers.id, row.id),
            eq(integrationMcpServers.tenantId, tenantId),
            eq(integrationMcpServers.oauthClientEnc, row.sealed)
          )
        )
        .returning({ id: integrationMcpServers.id })
      if (written.length > 0) resealed++
      else current++
    } catch {
      failed++
    }
  }
  return { resealed, failed, current }
}
