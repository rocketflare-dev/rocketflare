/**
 * Revoking a connection's credential at the vendor, before it is deleted (disconnect, remove).
 * **Best effort**: it never throws and never blocks the disconnect. A failure is logged (the
 * integration, the connection and a code, never a token, URL or body) and returned as a sentence
 * the person reads on the connection.
 *
 * - `oauth2Auth({ revocationUrl })`: RFC 7009. The refresh token when there is one (the vendor
 *   then ends its access tokens too), else the access token; client authentication as the token
 *   endpoint uses it (`client_id`, `client_secret` in the body).
 * - `revoke(ctx)`: the integration's own call, through its pinned client, after the URL.
 * - Neither declared, or no credential stored: nothing is called.
 *
 * Every call goes to the integration's pinned `hosts` and is cut off after `REVOKE_TIMEOUT_MS`.
 */
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { and, eq } from 'drizzle-orm'
import { installationBaseUrl } from './base-url'
import { appCredentials } from './client/app'
import { type ActingParty, createIntegrationClient } from './client/client'
import type { ClientEnv } from './client/env'
import { fillTenant, REVOKE_TIMEOUT_MS, requestRevocation } from './client/oauth'
import type { ConnectionRow, IntegrationsScope } from './connections'
import type { OAuth2Auth } from './define'
import { readCredentials } from './internal/credentials'
import { registeredIntegration } from './registry'
import { integrationInstallations } from './schema'
import { unsubscribeAtVendor } from './webhook-subscriptions'

export const REVOKE_FAILED_CODE = 'revoke_failed'
export const REVOKE_FAILED_MESSAGE =
  'Disconnected here, but the service could not be told to revoke access. Revoke it in the service’s own settings if you need to be sure.'

type Revoker = Pick<IntegrationsScope, 'db' | 'cfg' | 'units'> & {
  /** Whom the call runs as: a person's request (`auth`), or a given party (a member leaving). */
  readonly auth?: IntegrationsScope['auth']
  readonly acting?: ActingParty
  readonly client?: Partial<ClientEnv>
  readonly logger?: Pick<Logger, 'warn'>
}

/**
 * Revoke `row`'s credential at the vendor. Returns null when it was revoked or there was nothing to
 * revoke, else the plain-words note to keep on the connection.
 */
export async function revokeAtVendor(scope: Revoker, row: ConnectionRow): Promise<string | null> {
  const { db, cfg, units } = scope
  const registered = registeredIntegration(units, row.integrationId)
  if (!registered) return null
  const { definition } = registered
  // First, while the credential still exists: the vendor stops sending before the sign-in is revoked.
  const party: ActingParty | null =
    scope.acting ??
    (scope.auth
      ? { actor: actorOfAuth(scope.auth), userId: scope.auth.user.id, actingAs: 'person' }
      : null)
  if (party && definition.webhooks?.unsubscribe) {
    await unsubscribeAtVendor(
      {
        db,
        cfg,
        units,
        actor: party.actor,
        ...(scope.client && { client: scope.client }),
        ...(scope.logger && { logger: scope.logger }),
      },
      row,
      party
    )
  }
  const oauth = definition.auth.find((a): a is OAuth2Auth => a.kind === 'oauth2')
  const revocationUrl = oauth?.revocationUrl
  if (!revocationUrl && !definition.revoke) return null
  const env: ClientEnv = { ...scope.client, db, cfg, units }
  let step = 'read'
  try {
    const { values } = await readCredentials(db, cfg, {
      tenantId: row.tenantId,
      connectionId: row.id,
    })
    const refreshToken = values.refresh ?? null
    const accessToken = values.access ?? Object.values(values)[0] ?? null
    if (!refreshToken && !accessToken) return null
    if (oauth && revocationUrl) {
      step = 'revocation_url'
      const token = refreshToken ?? accessToken
      const [installation] = await db
        .select()
        .from(integrationInstallations)
        .where(
          and(
            eq(integrationInstallations.tenantId, row.tenantId),
            eq(integrationInstallations.id, row.installationId)
          )
        )
      if (!installation || !token) throw new Error('no installation')
      const app = await appCredentials(cfg as never, installation, oauth)
      await requestRevocation(
        env.fetch ?? fetch,
        fillTenant(revocationUrl, installation.externalTenantId),
        definition.hosts,
        {
          token,
          token_type_hint: refreshToken ? 'refresh_token' : 'access_token',
          client_id: app.clientId,
          ...(app.clientSecret ? { client_secret: app.clientSecret } : {}),
        }
      )
    }
    if (definition.revoke) {
      step = 'revoke'
      if (!party) throw new Error('no acting party')
      const client = createIntegrationClient(env, {
        registered,
        row,
        acting: party,
        baseUrl: await installationBaseUrl(env.db, row),
      })
      const signal = AbortSignal.timeout(REVOKE_TIMEOUT_MS)
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), REVOKE_TIMEOUT_MS)
      })
      try {
        await Promise.race([
          definition.revoke({ client, refreshToken, accessToken, signal }),
          timeout,
        ])
      } finally {
        clearTimeout(timer)
      }
    }
    return null
  } catch (error) {
    // Never the error itself: a vendor's message or a URL may carry a token.
    const code =
      error instanceof Error && error.name === 'IntegrationError'
        ? (error as { code?: string }).code
        : undefined
    scope.logger?.warn(
      {
        tenantId: row.tenantId,
        connectionId: row.id,
        integrationId: row.integrationId,
        step,
        code,
      },
      'integrations: could not revoke a credential at the vendor; disconnecting anyway'
    )
    return REVOKE_FAILED_MESSAGE
  }
}
