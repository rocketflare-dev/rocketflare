/**
 * Revoking a connection's credential at the vendor, before it is deleted (disconnect, remove).
 * **Best effort**: it never throws and never blocks the disconnect. A failure is logged (the
 * integration, the connection and a code, never a token, URL or body) and returned as a sentence
 * the person reads on the connection.
 *
 * - `oauth2Auth({ revocationUrl })`: RFC 7009. The refresh token when there is one (the vendor
 *   then ends its access tokens too), else the access token; client authentication as the token
 *   endpoint uses it (`client_id`, `client_secret` in the body).
 * - `revoke(ctx)`: the integration's own call, through its pinned client, after the URL. For a sign-in
 *   it is handed the app's id and secret too, with a `fetch` that carries no credential.
 * - Neither declared, or no credential stored: nothing is called.
 * - A remote MCP server's connection: RFC 7009 at the revocation endpoint its authorization server
 *   advertised, when it advertised one (`revokeAtMcpServer`).
 *
 * Every call goes to the integration's pinned `hosts` and is cut off after `REVOKE_TIMEOUT_MS`.
 */
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { and, eq } from 'drizzle-orm'
import { installationBaseUrl } from './base-url'
import { type AppCredentials, appCredentials } from './client/app'
import { type ActingParty, createIntegrationClient } from './client/client'
import type { ClientEnv } from './client/env'
import { fillTenant, pinnedFetch, REVOKE_TIMEOUT_MS, requestRevocation } from './client/oauth'
import { stillPlaced } from './client/still-placed'
import type { ConnectionRow, IntegrationsScope } from './connections'
import type { OAuth2Auth } from './define'
import { readCredentials } from './internal/credentials'
import { MCP_GRANT_ISSUER_FIELD, mcpOAuthApp } from './mcp'
import { placedDefinition } from './placement'
import { registeredIntegration } from './registry'
import { integrationInstallations, integrationMcpServers } from './schema'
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
  if (row.mcpServerId) return revokeAtMcpServer(scope, row, row.mcpServerId)
  const { db, cfg, units } = scope
  const registered = registeredIntegration(units, row.integrationId)
  if (!registered) return null
  // Its own environment's addresses; one that may call nowhere has nowhere to be revoked.
  const definition = placedDefinition(registered.definition, row)
  if (!definition) return null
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
    await stillPlaced(env, registered.definition, row)
    const refreshToken = values.refresh ?? null
    const accessToken = values.access ?? Object.values(values)[0] ?? null
    if (!refreshToken && !accessToken) return null
    const [installation] = await db
      .select()
      .from(integrationInstallations)
      .where(
        and(
          eq(integrationInstallations.tenantId, row.tenantId),
          eq(integrationInstallations.id, row.installationId)
        )
      )
    if (oauth && revocationUrl) {
      step = 'revocation_url'
      const token = refreshToken ?? accessToken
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
      // As the client tells them apart: only a sign-in stores a token or how it was granted.
      const signedIn = oauth && !oauth.discover && Boolean(values.access || values.grant)
      const app =
        signedIn && installation
          ? await appCredentials(cfg as never, installation, oauth).catch(() => undefined)
          : null
      const signal = AbortSignal.timeout(REVOKE_TIMEOUT_MS)
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), REVOKE_TIMEOUT_MS)
      })
      try {
        await Promise.race([
          definition.revoke({
            client,
            refreshToken,
            accessToken,
            get app() {
              return appForHook(app)
            },
            fetch: pinnedFetch(env.fetch ?? fetch, definition.hosts),
            signal,
          }),
          timeout,
        ])
      } finally {
        clearTimeout(timer)
      }
    }
    return null
  } catch (error) {
    return revokeFailed(scope, row, step, error)
  }
}

/** The app as a `revoke` hook reads it; `undefined` is a sign-in whose app is not set up any more. */
function appForHook(found: AppCredentials | null | undefined) {
  if (found === undefined) throw new Error('the app of this sign-in is not set up')
  if (found === null) return null
  const { clientId, clientSecret } = found
  return { clientId, ...(clientSecret && { clientSecret }) }
}

/** A failed revocation logged (never the error itself: a vendor's message or a URL may carry a token). */
function revokeFailed(scope: Revoker, row: ConnectionRow, step: string, error: unknown): string {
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

/**
 * A remote MCP server's connection: RFC 7009 at the revocation endpoint its authorization server
 * advertised at discovery (already through the URL guard, and the only host this call may reach),
 * as the client the server knows the app by. A server with no such endpoint, or a key or no
 * sign-in, has nothing to call.
 */
async function revokeAtMcpServer(
  scope: Revoker,
  row: ConnectionRow,
  serverId: string
): Promise<string | null> {
  const { db, cfg } = scope
  let step = 'read'
  try {
    const [server] = await db
      .select()
      .from(integrationMcpServers)
      .where(
        and(
          eq(integrationMcpServers.tenantId, row.tenantId),
          eq(integrationMcpServers.id, serverId)
        )
      )
    const endpoint = server?.auth.kind === 'oauth2' ? server.oauth?.revocationEndpoint : null
    if (!server || !endpoint) return null
    const { values } = await readCredentials(db, cfg, {
      tenantId: row.tenantId,
      connectionId: row.id,
    })
    const refreshToken = values.refresh ?? null
    const token = refreshToken ?? values.access ?? null
    if (!token) return null
    // A grant from another authorization server is never sent to this one, not even to revoke it.
    const issuer = values[MCP_GRANT_ISSUER_FIELD]
    if (issuer !== undefined && issuer !== server.oauth?.issuer) return null
    step = 'revocation_url'
    const app = await mcpOAuthApp(cfg, server)
    await requestRevocation(scope.client?.fetch ?? fetch, endpoint, [new URL(endpoint).hostname], {
      token,
      token_type_hint: refreshToken ? 'refresh_token' : 'access_token',
      client_id: app.clientId,
      ...(app.clientSecret ? { client_secret: app.clientSecret } : {}),
    })
    return null
  } catch (error) {
    return revokeFailed(scope, row, step, error)
  }
}
