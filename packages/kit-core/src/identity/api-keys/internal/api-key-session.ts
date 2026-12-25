/**
 * How a Bearer API key's auth context is told apart from a cookie session: its session id is
 * `api-key:<keyId>`. A leaf module (types only), so route helpers can ask without loading the
 * auth middleware — which reaches the plugin barrel — at module scope.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { ForbiddenError } from '../../../http/errors'
import type { AuthContext } from '../../../http/types'

export const API_KEY_SESSION_PREFIX = 'api-key:'

export function isApiKeySession(auth: Pick<AuthContext, 'session'>): boolean {
  return auth.session.id.startsWith(API_KEY_SESSION_PREFIX)
}

/**
 * The id of the API key behind this request, or `null` for any other credential: a cookie
 * session, an MCP token. Only the id: the secret is never on the auth context to begin with.
 */
export function apiKeyIdOf(auth: Pick<AuthContext, 'session'>): string | null {
  return isApiKeySession(auth) ? auth.session.id.slice(API_KEY_SESSION_PREFIX.length) : null
}

/**
 * 403 `insufficient_scope` for an API key: what is about the person's whole account (create an
 * organisation, their pending invitations, an access request) needs a signed-in session, because a
 * key acts only within its organisation. `withAccountAuth` raises it in a route; a service about
 * the account asserts it again, so a rewritten route that reads auth with `withAuth` cannot skip it.
 */
export function assertAccountSession(auth: Pick<AuthContext, 'session'>): void {
  if (isApiKeySession(auth)) {
    throw new ForbiddenError(
      'An API key acts only within its own organisation; sign in to do this',
      ERROR_CODES.insufficientScope
    )
  }
}
