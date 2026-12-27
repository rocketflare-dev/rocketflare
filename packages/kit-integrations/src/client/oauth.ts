/**
 * The OAuth 2 mechanics, pure of the database: PKCE (S256), the authorize URL, and the token
 * endpoint (authorization code, refresh token, client credentials). The flows that use them and
 * store their results are `connect.ts` and `tokens.ts`.
 *
 * - The token endpoint is reached with the same pin as every call: https, no port, and a host in
 *   the integration's `hosts`. A `{tenant}` placeholder in a URL is filled only with a vendor
 *   tenant id of `[A-Za-z0-9._-]`, so a stored value cannot rewrite the path.
 * - A refusal is an `OAuthGrantError` carrying the vendor's `error` code and nothing else: the
 *   response body is never kept, so a token or a hint of one cannot reach a log or a response.
 */
import type { OAuth2Auth } from '../define'
import { IntegrationError, OAuthGrantError } from './errors'
import { hostAllowed } from './url-guard'

export const TOKEN_TIMEOUT_MS = 15_000
const TOKEN_MAX_BYTES = 64 * 1024

function base64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** A PKCE pair: a 256-bit verifier and its S256 challenge (RFC 7636). */
export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: base64Url(new Uint8Array(digest)) }
}

/** The endpoints a declaration names; an integration that discovers its own (`discover`) names none. */
export function declaredEndpoints(oauth: OAuth2Auth): { authorizeUrl: string; tokenUrl: string } {
  if (!oauth.authorizeUrl || !oauth.tokenUrl) {
    throw new IntegrationError('credential_missing', 'This integration names no sign-in endpoints')
  }
  return { authorizeUrl: oauth.authorizeUrl, tokenUrl: oauth.tokenUrl }
}

/** Fill `{tenant}` in a vendor URL template; `common` until the installation is bound. */
export function fillTenant(template: string, externalTenantId: string | null): string {
  const tenant =
    externalTenantId && /^[A-Za-z0-9._-]{1,128}$/.test(externalTenantId)
      ? externalTenantId
      : 'common'
  return template.replaceAll('{tenant}', tenant)
}

/** Scopes as one text, parted as the vendor wants them (`OAuth2Auth.scopeSeparator`). */
function scopeText(
  scopes: readonly string[],
  oauth: { readonly scopeSeparator?: string } = {}
): string {
  return scopes.join(oauth.scopeSeparator ?? ' ')
}

/** The `scope` of a `client_credentials` grant. */
export const appOnlyScope = (
  oauth: Pick<OAuth2Auth, 'clientCredentialsScope' | 'scopes' | 'scopeSeparator'>
): string => oauth.clientCredentialsScope ?? scopeText(oauth.scopes, oauth)

/** The URL a person is sent to: code flow with PKCE S256, or an admin-consent grant. */
export function authorizationUrl(input: {
  readonly base: string
  readonly clientId: string
  readonly redirectUri: string
  readonly state: string
  /** Absent for an admin-consent URL, which has no code to protect. */
  readonly challenge?: string
  readonly scopes?: readonly string[]
  readonly scopeSeparator?: string
}): string {
  const url = new URL(input.base)
  url.searchParams.set('client_id', input.clientId)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('state', input.state)
  if (input.challenge) {
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('code_challenge', input.challenge)
    url.searchParams.set('code_challenge_method', 'S256')
    if (input.scopes?.length) url.searchParams.set('scope', scopeText(input.scopes, input))
  }
  return url.toString()
}

/** What a token endpoint answered, as the kit stores it. */
export interface TokenGrant {
  readonly accessToken: string
  readonly refreshToken: string | null
  readonly expiresAt: Date | null
  readonly scopes: readonly string[]
  /** The `id_token` of an OpenID sign-in, to name the account with (`account`); never stored. */
  readonly idToken: string | null
}

/** The vendor's `error` when it has a code's shape; anything else could be more of the body. */
function refusalCode(error: unknown): string {
  return typeof error === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(error) ? error : 'token_error'
}

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

/** POST a grant to `tokenUrl` (pinned to `hosts`) and read the answer. */
export async function requestToken(
  fetchImpl: FetchLike,
  tokenUrl: string,
  hosts: readonly string[],
  body: Record<string, string>,
  now: Date = new Date()
): Promise<TokenGrant> {
  const url = new URL(tokenUrl)
  if (!hostAllowed(url, hosts)) {
    throw new IntegrationError('host_not_allowed', `The token endpoint host is not allowed`)
  }
  let response: Response
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(body).toString(),
      // 'manual', never 'error': workerd refuses 'error' (no fetch_redirect_error flag). A 3xx is
      // refused just below, so a redirect is never followed with the grant in it.
      redirect: 'manual',
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    })
  } catch {
    throw new IntegrationError('token_unavailable', 'The token endpoint could not be reached')
  }
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => {})
    throw new IntegrationError('token_unavailable', 'The token endpoint answered with a redirect')
  }
  const text = await readCapped(response)
  let json: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed && typeof parsed === 'object') json = parsed as Record<string, unknown>
  } catch {
    // not JSON: handled below by status
  }
  const accessToken = json.access_token
  const granted = typeof accessToken === 'string' && accessToken !== ''
  // GitHub refuses a grant with a 200 and an `error`, so a refusal is read from the body too.
  if (!response.ok || (json.error && !granted)) {
    const error = refusalCode(json.error)
    // A 5xx is the vendor failing, not our grant being refused.
    if (response.status >= 500) {
      throw new IntegrationError('token_unavailable', 'The token endpoint is unavailable', {
        status: response.status,
      })
    }
    throw new OAuthGrantError(error, response.status)
  }
  if (!granted) {
    throw new IntegrationError('token_unavailable', 'The token endpoint sent no access token')
  }
  const expiresIn = Number(json.expires_in)
  return {
    accessToken,
    refreshToken:
      typeof json.refresh_token === 'string' && json.refresh_token ? json.refresh_token : null,
    expiresAt:
      Number.isFinite(expiresIn) && expiresIn > 0
        ? new Date(now.getTime() + expiresIn * 1000)
        : null,
    scopes: typeof json.scope === 'string' ? json.scope.split(/[\s,]+/).filter(Boolean) : [],
    idToken: typeof json.id_token === 'string' && json.id_token ? json.id_token : null,
  }
}

/** `fetch` with no credential, that refuses any host the integration did not declare, and any redirect. */
export function pinnedFetch(fetchImpl: typeof fetch, hosts: readonly string[]): typeof fetch {
  return (input, init) => {
    const raw = typeof input === 'string' || input instanceof URL ? input : input.url
    let url: URL | null = null
    try {
      url = new URL(raw)
    } catch {
      // refused below
    }
    if (!url || !hostAllowed(url, hosts)) {
      throw new IntegrationError('host_not_allowed', "The URL is not on this integration's hosts")
    }
    // 'manual', never 'error' (workerd refuses it): a 3xx comes back as a refusal, never followed.
    return fetchImpl(input, { ...init, redirect: 'manual' }).then(response => {
      if (response.status >= 300 && response.status < 400) {
        void response.body?.cancel().catch(() => {})
        throw new IntegrationError('host_not_allowed', 'The vendor answered with a redirect')
      }
      return response
    })
  }
}

export const REVOKE_TIMEOUT_MS = 5_000

/**
 * RFC 7009: POST the token to `revocationUrl` (pinned to `hosts`), under a short timeout. Any
 * non-2xx or a failure to connect throws a sentence with no URL, token or body.
 */
export async function requestRevocation(
  fetchImpl: FetchLike,
  revocationUrl: string,
  hosts: readonly string[],
  body: Record<string, string>,
  timeoutMs: number = REVOKE_TIMEOUT_MS
): Promise<void> {
  const url = new URL(revocationUrl)
  if (!hostAllowed(url, hosts)) {
    throw new IntegrationError('host_not_allowed', 'The revocation endpoint host is not allowed')
  }
  let response: Response
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(body).toString(),
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    throw new IntegrationError('request_failed', 'The revocation endpoint could not be reached')
  }
  await response.body?.cancel().catch(() => {})
  if (!response.ok) {
    throw new IntegrationError('request_failed', 'The revocation endpoint refused the request', {
      status: response.status,
    })
  }
}

async function readCapped(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > TOKEN_MAX_BYTES) {
      await reader.cancel()
      throw new IntegrationError('response_too_large', 'The token endpoint answer was too large')
    }
    chunks.push(value)
  }
  const joined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    joined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(joined)
}
