/**
 * Whose OAuth app an installation uses, resolved at the last moment: the operator's (client id and
 * secret from the deployment's secrets, named by `oauth2Auth({ operatorApp })`) or the
 * organisation's own (the client id in the row, the secret sealed bound to the installation).
 * Never returned to a route: callers here are the connect flows and the token refresh.
 */
import { openSecret } from '@rocketflare/kit-core/identity/providers/internal/keyring'
import type { OAuth2Auth } from '../define'
import { ownAppSecretAad } from '../internal/credentials'
import type { integrationInstallations } from '../schema'
import { IntegrationError } from './errors'

type InstallationRow = typeof integrationInstallations.$inferSelect

export interface AppCredentials {
  readonly clientId: string
  /** Null for a public client (a code flow with PKCE and no secret). */
  readonly clientSecret: string | null
}

export async function appCredentials(
  cfg: Readonly<Record<string, unknown>>,
  installation: Pick<InstallationRow, 'id' | 'appMode' | 'ownAppClientId' | 'ownAppSecretEnc'>,
  oauth: OAuth2Auth
): Promise<AppCredentials> {
  if (installation.appMode === 'own_app') {
    if (!installation.ownAppClientId) {
      throw new IntegrationError('credential_missing', 'The organisation has no app set up')
    }
    const clientSecret = installation.ownAppSecretEnc
      ? await openSecret(cfg as never, installation.ownAppSecretEnc, {
          aad: ownAppSecretAad(installation.id),
        })
      : null
    return { clientId: installation.ownAppClientId, clientSecret }
  }
  const keys = oauth.operatorApp
  const clientId = keys ? cfg[keys.clientIdKey] : undefined
  const clientSecret = keys ? cfg[keys.clientSecretKey] : undefined
  if (typeof clientId !== 'string' || !clientId) {
    throw new IntegrationError(
      'credential_missing',
      'This integration is not set up on this server'
    )
  }
  return {
    clientId,
    clientSecret: typeof clientSecret === 'string' && clientSecret ? clientSecret : null,
  }
}
