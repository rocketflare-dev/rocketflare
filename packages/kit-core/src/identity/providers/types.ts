/**
 * The provider contract: one generic `/auth/:provider` router drives every entry in the
 * registry, so adding GitHub or Slack is one file here, not a copied route. `emailVerified` is
 * part of the profile on purpose — the router refuses to link or admit by email when it is
 * explicitly `false`.
 */
import type { OAuthProviderName } from '@rocketflare/kit-contracts/identity/auth'
import type { CoreConfig } from '../../config'

export interface OAuthProfile {
  /** The provider's stable subject id (`sub`), never the email. */
  providerUserId: string
  email: string
  /**
   * `undefined` = the provider did not say; only an explicit `false` is refused, and only where
   * the address is trusted — matching or admitting an account; a linked identity still signs in.
   */
  emailVerified?: boolean
  name: string | null
  avatarUrl: string | null
  /**
   * Google's `hd`: the Workspace domain that manages the account; absent for a consumer account,
   * whatever its address. Under `ALLOWED_EMAIL_DOMAINS` a Google sign-in needs it listed too.
   */
  hostedDomain?: string
  /** Group names the issuer asserted (OIDC `groups`). Read, never stored — a known gap. */
  groups?: string[]
  /**
   * The VERIFIED id_token's payload (OIDC only) — what IdP-managed tenancy reads its claims from
   * (`OIDC_MANAGED_TENANCY`). Never stored.
   */
  idTokenClaims?: Record<string, unknown>
}

export interface OAuthTokenSet {
  accessToken: string
  refreshToken: string | null
  expiresAt: Date | null
  /** The OIDC `id_token`, when the token response carried one. Never stored. */
  idToken?: string | null
}

/** What the callback checks the code exchange against: the values bound to the flow cookie. */
export interface CodeExchangeChecks {
  state: string
  verifier: string
  nonce?: string
}

/** The client the router needs (`openid.ts`) — so tests can substitute a stub. */
export interface OAuthClient {
  /** `nonce` is sent by providers that verify an `id_token` (OIDC); the others ignore it. */
  createAuthorizationURL(
    state: string,
    codeVerifier: string,
    scopes: string[],
    nonce?: string
  ): URL | Promise<URL>
  /** `callbackParams` is the callback's whole query: `code`, `state`, and `iss` where sent. */
  validateAuthorizationCode(
    callbackParams: URLSearchParams,
    checks: CodeExchangeChecks
  ): Promise<OAuthTokenSet>
}

/** What the callback knows beyond the tokens — the config, and the nonce bound to the flow. */
export interface ProfileContext {
  cfg: CoreConfig
  nonce?: string
}

export interface ProviderDefinition {
  id: OAuthProviderName
  label: string
  scopes: string[]
  /** The credentials it needs are present (client id + secret; OIDC: issuer + client id). */
  configured(cfg: CoreConfig): boolean
  client(cfg: CoreConfig, redirectUri: string): OAuthClient
  /** Scopes for THIS deployment when they are configurable (OIDC); else `scopes`. */
  scopesFor?(cfg: CoreConfig): string[]
  fetchProfile(tokens: OAuthTokenSet, ctx: ProfileContext): Promise<OAuthProfile>
}

/**
 * The one domain `ALLOWED_EMAIL_DOMAINS` lists, for a provider's sign-in hint (Google's `hd`,
 * Microsoft's `domain_hint`); null with none or several. A hint, never the check.
 */
export function singleAllowedDomain(cfg: Pick<CoreConfig, 'ALLOWED_EMAIL_DOMAINS'>): string | null {
  return cfg.ALLOWED_EMAIL_DOMAINS.length === 1 ? (cfg.ALLOWED_EMAIL_DOMAINS[0] ?? null) : null
}

export async function fetchJson<T>(url: string, accessToken: string, what: string): Promise<T> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch ${what}: ${res.status} ${await res.text()}`)
  }
  return (await res.json()) as T
}
