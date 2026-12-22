/**
 * A connection's access token, kept fresh. **A refresh is single-flight, by a claim row**
 * (`claims.ts`, never a `Map`): of every caller that finds the token stale, the one whose claim
 * wins calls the vendor's token endpoint; the rest wait and read what it stored. After winning, the
 * winner reads the credential again, because the caller it queued behind may just have refreshed.
 *
 * - A refresh token that the vendor rotates is stored before the new access token, so a crash
 *   between the two loses the access token (re-fetched next time), never the refresh token.
 * - `invalid_grant` means the credential is dead: the connection becomes `needs_reconnect`, with a
 *   plain problem the owner reads, and the caller gets `IntegrationError('needs_reconnect')`.
 *   Another refusal (a wrong client secret) makes it `error`; a vendor outage changes nothing.
 * - A connection made by `admin_consent` or `client_credentials` has no refresh token: a stale
 *   token is replaced by asking for a new one with the app's own identity: the installation's app
 *   (the operator's or its own), the integration's `clientCredentialsScope`, and a token URL whose
 *   `{tenant}` is the installation's `externalTenantId`. Nothing else is needed, so a connection
 *   made without the connect flow (a migration: the installation and connection rows, a cached
 *   token or none) mints on its first call and no plugin writes the vault. It counts as one of
 *   these when its stored `grant` says so, or when it has no `grant` and no refresh token and the
 *   integration declares one of those flows.
 */
import { and, eq } from 'drizzle-orm'
import { claimRefresh, releaseRefreshClaim } from '../claims'
import type { ConnectionRow } from '../connections'
import type { OAuth2Auth } from '../define'
import { putCredential, readCredentials } from '../internal/credentials'
import { MCP_GRANT_ISSUER_FIELD } from '../mcp'
import type { RegisteredIntegration } from '../registry'
import { integrationConnections, integrationInstallations } from '../schema'
import { appCredentials } from './app'
import { type ClientEnv, sleepFor } from './env'
import { IntegrationError, OAuthGrantError } from './errors'
import { discoverDeclaredOAuth, discoversOAuth } from './mcp-declared-oauth'
import { declaredEndpoints, fillTenant, requestToken } from './oauth'

/** A token this close to expiring is refreshed rather than used. */
export const TOKEN_SKEW_MS = 60_000
const POLL_MS = 150

export function oauthOf(registered: RegisteredIntegration): OAuth2Auth {
  const oauth = registered.definition.auth.find(a => a.kind === 'oauth2')
  if (!oauth) throw new IntegrationError('credential_missing', 'This integration has no OAuth')
  return oauth
}

/** Whether the integration declares a flow whose token the app mints with its own identity. */
export function declaresAppOnlyFlow(auth: readonly { kind: string }[]): boolean {
  return auth.some(
    a =>
      a.kind === 'oauth2' &&
      (a as OAuth2Auth).flows.some(
        flow => flow === 'client_credentials' || flow === 'admin_consent'
      )
  )
}

/** Move a connection to a worse state, with a problem a person can act on. */
export async function flagConnection(
  env: ClientEnv,
  row: Pick<ConnectionRow, 'id' | 'tenantId' | 'integrationId' | 'ownerType' | 'ownerUserId'>,
  state: 'needs_reconnect' | 'error' | 'degraded',
  problem: { code: string; message: string }
): Promise<void> {
  const at = (env.now ?? (() => new Date()))()
  await env.db
    .update(integrationConnections)
    .set({ state, lastProblem: { ...problem, at } })
    .where(
      and(eq(integrationConnections.tenantId, row.tenantId), eq(integrationConnections.id, row.id))
    )
  await env.onStateChange?.({
    tenantId: row.tenantId,
    connectionId: row.id,
    integrationId: row.integrationId,
    ownerType: row.ownerType,
    ownerUserId: row.ownerUserId,
    state,
    code: problem.code,
  })
}

interface Stored {
  access: string | null
  accessExpiresAt: Date | null
  refresh: string | null
  grant: string | null
  values: Readonly<Record<string, string>>
}

async function readStored(env: ClientEnv, row: ConnectionRow): Promise<Stored> {
  const { values, expiresAt } = await readCredentials(env.db, env.cfg, {
    tenantId: row.tenantId,
    connectionId: row.id,
  })
  return {
    access: values.access ?? null,
    accessExpiresAt: expiresAt.access ?? null,
    refresh: values.refresh ?? null,
    grant: values.grant ?? null,
    values,
  }
}

function usable(stored: Stored, now: Date, stale: string | undefined): boolean {
  if (!stored.access || stored.access === stale) return false
  return !stored.accessExpiresAt || stored.accessExpiresAt.getTime() - TOKEN_SKEW_MS > now.getTime()
}

/**
 * The connection's access token. `force`: the token the vendor just refused is `stale`; refresh
 * unless someone already has.
 */
export async function accessTokenFor(
  env: ClientEnv,
  registered: RegisteredIntegration,
  row: ConnectionRow,
  opts: { force?: boolean; stale?: string } = {}
): Promise<string> {
  const now = () => (env.now ?? (() => new Date()))()
  const stale = opts.force ? opts.stale : undefined
  const first = await readStored(env, row)
  if (usable(first, now(), stale) && !(opts.force && !opts.stale)) return first.access as string
  const sleep = sleepFor(env)
  const deadline = now().getTime() + (env.cfg.INTEGRATIONS_REFRESH_CLAIM_SECONDS + 5) * 1000
  for (;;) {
    const claim = await claimRefresh(
      env.db,
      { tenantId: row.tenantId, connectionId: row.id },
      env.cfg.INTEGRATIONS_REFRESH_CLAIM_SECONDS,
      now()
    )
    if (claim) {
      try {
        // The caller we queued behind may have refreshed while we waited for the claim.
        const again = await readStored(env, row)
        if (usable(again, now(), stale) && !(opts.force && !opts.stale))
          return again.access as string
        return await refresh(env, registered, row, again, now)
      } finally {
        await releaseRefreshClaim(env.db, { tenantId: row.tenantId }, claim)
      }
    }
    await sleep(POLL_MS)
    const seen = await readStored(env, row)
    if (usable(seen, now(), stale) && !(opts.force && !opts.stale)) return seen.access as string
    if (now().getTime() > deadline) {
      throw new IntegrationError('token_unavailable', 'The token could not be refreshed in time')
    }
  }
}

async function refresh(
  env: ClientEnv,
  registered: RegisteredIntegration,
  row: ConnectionRow,
  stored: Stored,
  now: () => Date
): Promise<string> {
  const { definition } = registered
  const oauth = oauthOf(registered)
  const [installation] = await env.db
    .select()
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, row.tenantId),
        eq(integrationInstallations.id, row.installationId)
      )
    )
  if (!installation) throw new IntegrationError('credential_missing', 'The installation is gone')
  // A declared MCP integration finds its sign-in again from its server: the grant is kept to the
  // issuer it was made with, and the token endpoint is the one that issuer names now.
  let found: Awaited<ReturnType<typeof discoverDeclaredOAuth>> | null = null
  if (discoversOAuth(oauth)) {
    try {
      found = await discoverDeclaredOAuth(env, definition, installation.baseUrl, now())
    } catch (error) {
      if (error instanceof IntegrationError && error.code === 'sign_in_unavailable') {
        throw new IntegrationError('token_unavailable', 'The sign-in could not be found now')
      }
      throw error
    }
  }
  const bound =
    registered.oauthClient ??
    (found
      ? {
          issuer: found.discovery.issuer,
          issuerCredential: MCP_GRANT_ISSUER_FIELD,
          tokenParams: { resource: found.discovery.resource },
          tokenHosts: [new URL(found.discovery.tokenEndpoint).hostname],
        }
      : undefined)
  const grantIssuer = bound?.issuerCredential ? stored.values[bound.issuerCredential] : undefined
  if (bound?.issuer && (grantIssuer !== undefined || found) && grantIssuer !== bound.issuer) {
    // The grant came from another authorization server: its token is never sent to this one.
    await flagConnection(env, row, 'needs_reconnect', {
      code: 'issuer_changed',
      message: `${definition.title} now signs in elsewhere. Reconnect to carry on.`,
    })
    throw new IntegrationError('needs_reconnect', 'The connection needs to be reconnected')
  }
  const app = found
    ? { clientId: found.clientId, clientSecret: null }
    : registered.oauthClient
      ? await registered.oauthClient.app()
      : await appCredentials(env.cfg as never, installation, oauth)
  const useRefresh = stored.refresh !== null
  const appOnly =
    stored.grant === 'client_credentials' || (stored.grant === null && declaresAppOnlyFlow([oauth]))
  if (!useRefresh && !appOnly) {
    await flagConnection(env, row, 'needs_reconnect', {
      code: 'no_refresh_token',
      message: `${definition.title} needs you to sign in again.`,
    })
    throw new IntegrationError('needs_reconnect', 'The connection needs to be reconnected')
  }
  const body: Record<string, string> = useRefresh
    ? {
        grant_type: 'refresh_token',
        refresh_token: stored.refresh as string,
        client_id: app.clientId,
      }
    : {
        grant_type: 'client_credentials',
        client_id: app.clientId,
        scope: oauth.clientCredentialsScope ?? oauth.scopes.join(' '),
      }
  if (app.clientSecret) body.client_secret = app.clientSecret
  Object.assign(body, bound?.tokenParams)
  const endpoints = found ? { tokenUrl: found.discovery.tokenEndpoint } : declaredEndpoints(oauth)
  if (!useRefresh && endpoints.tokenUrl.includes('{tenant}') && !installation.externalTenantId) {
    // `common` is no tenant for an app-only token: say what is missing rather than ask the vendor.
    throw new IntegrationError('credential_missing', 'The installation is not bound to a tenant')
  }
  const tokenUrl = fillTenant(endpoints.tokenUrl, installation.externalTenantId)
  try {
    const grant = await requestToken(
      env.fetch ?? fetch,
      tokenUrl,
      bound?.tokenHosts ?? definition.hosts,
      body,
      now()
    )
    const scope = { tenantId: row.tenantId, connectionId: row.id }
    // The refresh token first: losing an access token costs a refresh, losing this costs a reconnect.
    if (grant.refreshToken) {
      await putCredential(env.db, env.cfg, scope, { name: 'refresh', value: grant.refreshToken })
    }
    await putCredential(env.db, env.cfg, scope, {
      name: 'access',
      value: grant.accessToken,
      expiresAt: grant.expiresAt,
    })
    return grant.accessToken
  } catch (error) {
    if (error instanceof OAuthGrantError) {
      if (error.invalid) {
        await flagConnection(env, row, 'needs_reconnect', {
          code: 'invalid_grant',
          message: `${definition.title} stopped accepting this sign-in. Reconnect to carry on.`,
        })
        throw new IntegrationError('needs_reconnect', 'The connection needs to be reconnected')
      }
      await flagConnection(env, row, 'error', {
        code: error.oauthError,
        message: `${definition.title} refused our request. An admin should check the app's settings.`,
      })
      throw new IntegrationError('token_refused', 'The vendor refused the token request')
    }
    throw error
  }
}
