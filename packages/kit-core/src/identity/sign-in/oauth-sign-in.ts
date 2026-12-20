/**
 * OAuth / OIDC sign-in over the provider registry, both legs, as `GET /auth/:provider` and
 * `GET /auth/:provider/callback` run them. The route reads the request and applies the answer;
 * every check is here.
 *
 * **The flow cookie.** State + PKCE verifier + OIDC nonce (+ the return path, link mode) travel in
 * one `__Host-oauth_state` cookie that also names the provider, so a callback for the wrong
 * provider is rejected. It is read AND cleared on every callback, before anything else is looked
 * at. The return path is validated when the cookie is written and again when it is read
 * (`safeRedirectPath`).
 *
 * **Who the identity is.** An existing link wins (whatever the provider says of the address), then
 * email-based linking to an existing user, else `admitUser` — both of which refuse
 * `email_verified === false` with `email_unverified`. Link mode attaches the identity to the
 * signed-in account without trusting its address, and only while the same person is still signed
 * in. Tokens are AES-GCM encrypted at rest — `OAUTH_ENCRYPTION_KEY` is checked before the redirect.
 * Unknown or unconfigured provider → 404 envelope; under `AUTH_OIDC_ONLY` every provider but
 * `oidc` → `/login?error=oidc_only`. A token exchange the issuer refuses because its pre-token hook
 * denied the person (Cognito's 400 `UserLambdaValidationException`) → `/login?error=no_access`.
 *
 * **SSO required** (`ServerPlugin.ssoPolicy`): once the email is known — the verified one the
 * provider asserted AND, for a linked person, their account's — and before anyone is admitted,
 * linked or signed in, a plugin claiming either address sends the browser to
 * `/login?error=sso_required&method=<plugin id>:<method id>`. Link mode is not a sign-in and is not
 * checked.
 *
 * **`ALLOWED_EMAIL_DOMAINS`**: once the identity is resolved, the asserted address and a linked
 * person's own must both be in an allowed domain, and a Google account's Workspace (`hd`) too;
 * else `/login?error=email_domain_not_allowed`, before anything is written.
 *
 * **`OIDC_MANAGED_TENANCY`** (`identity/idp/internal/idp-tenancy.ts`): after the identity is
 * resolved and BEFORE the session, every `oidc` sign-in reconciles tenants, memberships and global
 * admin from the verified id_token's claims — here, not in `admitUser`, because a linked user never
 * reaches `admitUser`. A new person the claims admit is created whatever `SIGNUP_MODE` says. A
 * reconcile that fails signs nobody in (`oauth_failed`). Google or Microsoft refuses a person who
 * holds issuer-granted rights (`refusesNonOidcSignIn`, `/login?error=oidc_only`), before anything
 * is written: they sign in through `oidc`.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { randomNonce, randomPKCECodeVerifier, randomState } from 'openid-client'
import type { CoreConfig } from '../../config'
import { isIdpManaged, isOidcOnly, oauthRedirectUri } from '../../config'
import type { KitDatabase } from '../../db/client'
import { ConflictError, NotFoundError, UnauthorizedError } from '../../http/errors'
import type { Logger } from '../../observability/logger'
import type { Platform } from '../../platform/types'
import type { Realtime } from '../../realtime/internal/realtime'
import type { CoreUnit } from '../../units/units'
import { admitUser, emailDomainAllowed, findUserByEmail, isBootstrapAdmin } from '../admission'
import {
  idpClaimsAdmit,
  readIdpClaims,
  reconcileIdpClaims,
  refusesNonOidcSignIn,
} from '../idp/internal/idp-tenancy'
import { getProvider, type ProviderDefinition, scopesOf } from '../providers'
import { requireEncryptionKey } from '../providers/internal/oauth-encryption'
import { findProviderLink, upsertProviderLink } from '../providers/oauth-providers'
import { isAccessDeniedAtTokenExchange } from '../providers/oidc'
import {
  type CookieJar,
  clearFlowCookie,
  OAUTH_STATE_COOKIE_NAME,
  readFlowCookie,
  setFlowCookie,
} from '../sessions/cookies'
import {
  type AuthRedirect,
  type LoginErrorCode,
  loginError,
  safeRedirectPath,
} from './internal/login-redirects'
import { type CurrentAuth, establishSession, loginRequestMeta } from './login'
import { type SsoCheck, ssoAllows, ssoRequiredLoginPath } from './sso-policy'

/** What one OAuth round trip carries in the `__Host-oauth_state` cookie. */
export interface OAuthFlowState {
  provider: string
  state: string
  verifier: string
  /** OIDC replay defence: sent as `nonce`, must come back inside the verified `id_token`. */
  nonce?: string
  redirectTo: string
  /** Link mode: attach the provider to THIS signed-in user instead of logging in. */
  linkUserId?: string
}

export function encodeOAuthFlow(flow: OAuthFlowState): string {
  return btoa(JSON.stringify(flow)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** The cookie's flow, or null when absent or malformed. The return path is validated again here. */
export function decodeOAuthFlow(value: string | undefined): OAuthFlowState | null {
  if (!value) return null
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/')
    const parsed = JSON.parse(atob(padded)) as Partial<OAuthFlowState>
    if (!parsed.provider || !parsed.state || !parsed.verifier) return null
    return {
      provider: parsed.provider,
      state: parsed.state,
      verifier: parsed.verifier,
      nonce: parsed.nonce,
      redirectTo: safeRedirectPath(parsed.redirectTo),
      linkUserId: parsed.linkUserId,
    }
  } catch {
    return null
  }
}

/** Read the flow cookie and clear it: one callback, one use. */
export function takeOAuthFlow(jar: CookieJar): OAuthFlowState | null {
  const flow = decodeOAuthFlow(readFlowCookie(jar, OAUTH_STATE_COOKIE_NAME))
  clearFlowCookie(jar, OAUTH_STATE_COOKIE_NAME)
  return flow
}

/** The provider the URL names, configured for this deployment, else 404. */
export function requireConfiguredProvider(cfg: CoreConfig, id: string): ProviderDefinition {
  const def = getProvider(id)
  if (!def?.configured(cfg)) {
    throw new NotFoundError('Unknown or unconfigured provider', ERROR_CODES.notFound)
  }
  return def
}

/** `AUTH_OIDC_ONLY` hides the other providers on the login page AND refuses them here. */
export function refusedByOidcOnly(cfg: CoreConfig, def: ProviderDefinition): boolean {
  return isOidcOnly(cfg) && def.id !== 'oidc'
}

/**
 * `GET /auth/:provider`: write the flow cookie and send the browser to the provider. `link` asks to
 * attach the provider to the signed-in account (401 without a session). Throws 404 for an unknown
 * provider and 503 without `OAUTH_ENCRYPTION_KEY`.
 */
export async function startOAuthSignIn(
  deps: { config: CoreConfig; logger: Pick<Logger, 'warn'> },
  jar: CookieJar,
  input: {
    provider: string
    link: boolean
    /** `?returnUrl=` (else the older `?redirectTo=`), unvalidated. */
    returnPath: string | undefined
    currentAuth: CurrentAuth
  }
): Promise<AuthRedirect> {
  const cfg = deps.config
  const def = requireConfiguredProvider(cfg, input.provider)
  if (refusedByOidcOnly(cfg, def)) return loginError('oidc_only')
  requireEncryptionKey(cfg)

  let linkUserId: string | undefined
  if (input.link) {
    const auth = await input.currentAuth()
    if (!auth) throw new UnauthorizedError('Sign in before linking a provider')
    linkUserId = auth.user.id
  }

  const state = randomState()
  const verifier = randomPKCECodeVerifier()
  const nonce = randomNonce()
  const client = def.client(cfg, oauthRedirectUri(cfg, def.id))
  let url: URL
  try {
    url = await client.createAuthorizationURL(state, verifier, scopesOf(def, cfg), nonce)
  } catch (err) {
    // Discovery (OIDC, Microsoft) is the only thing here that can fail (issuer down, mismatch).
    deps.logger.warn({ err, provider: def.id }, 'OAuth authorization URL failed')
    return loginError('oauth_failed')
  }
  setFlowCookie(
    jar,
    OAUTH_STATE_COOKIE_NAME,
    encodeOAuthFlow({
      provider: def.id,
      state,
      verifier,
      nonce,
      redirectTo: safeRedirectPath(input.returnPath, linkUserId ? '/settings' : '/'),
      linkUserId,
    })
  )
  return { location: url.toString(), status: 302 }
}

/**
 * `ALLOWED_EMAIL_DOMAINS` over one callback: every address it names is allowed, and the provider
 * vouches for it, linked or not:
 *   - Google: the account is managed by an allowed Workspace (`hd`), since a consumer Google
 *     account can carry a company address it does not belong to. Only a bootstrap admin whose
 *     domain is NOT listed (a personal address kept for the operator) is spared `hd`; one at a
 *     listed domain is checked like everyone there.
 *   - Microsoft: the address is on a domain its directory verified (`emailVerified`), since a
 *     personal Microsoft account can carry any address as its sign-in name.
 */
function domainFenceAdmits(
  cfg: CoreConfig,
  def: ProviderDefinition,
  profile: { hostedDomain?: string; emailVerified?: boolean },
  addresses: Array<string | undefined>
): boolean {
  if (cfg.ALLOWED_EMAIL_DOMAINS.length === 0) return true
  const named = addresses.filter((a): a is string => !!a)
  if (!named.every(address => emailDomainAllowed(cfg, address))) return false
  if (def.id === 'microsoft') return profile.emailVerified === true
  if (def.id !== 'google') return true
  const sparedHd = (address: string) =>
    isBootstrapAdmin(cfg, address) &&
    !cfg.ALLOWED_EMAIL_DOMAINS.includes(address.slice(address.lastIndexOf('@') + 1).toLowerCase())
  if (named.every(sparedHd)) return true
  return !!profile.hostedDomain && cfg.ALLOWED_EMAIL_DOMAINS.includes(profile.hostedDomain)
}

/** What the callback leg needs beyond the cookie jar. */
export interface OAuthCallbackDeps {
  db: KitDatabase
  config: CoreConfig
  logger: Pick<Logger, 'info' | 'warn' | 'error'>
  sso: SsoCheck
  /** Realtime nudges for IdP-managed tenancy's membership changes. */
  realtime: Realtime
  /** Every unit (`kit.units`): an organisation created or a membership ended runs their hooks. */
  units: readonly CoreUnit[]
  contracts: KitContracts
  /**
   * The request's platform (`platformOf(c)`): a membership the claims end runs each unit's
   * `afterMembershipEnded`. Omitted, none runs.
   */
  platform?: Platform
}

/**
 * `GET /auth/:provider/callback`: verify the flow, exchange the code, resolve or admit the person,
 * then sign them in (or, in link mode, attach the identity). Every refusal is a redirect to
 * `/login?error=<code>`; a link-mode callback without the same signed-in person throws 401.
 */
export async function finishOAuthSignIn(
  deps: OAuthCallbackDeps,
  jar: CookieJar,
  input: {
    provider: string
    /** `code`, `state` and `error` as the router decoded them from the query string. */
    query: { code?: string; state?: string; error?: string }
    /** The callback's whole query (`code`, `state`, and `iss` where sent), for the exchange. */
    callbackParams: URLSearchParams
    headers: Headers
    currentAuth: CurrentAuth
  }
): Promise<AuthRedirect> {
  const { db, config: cfg, logger } = deps
  const def = requireConfiguredProvider(cfg, input.provider)
  if (refusedByOidcOnly(cfg, def)) return loginError('oidc_only')

  const flow = takeOAuthFlow(jar)
  const { code, state, error: providerError } = input.query
  if (providerError) {
    logger.warn({ provider: def.id, error: providerError }, 'OAuth provider returned an error')
    return loginError('oauth_failed')
  }
  // The state must come back, equal, for the provider the cookie names: else no exchange at all.
  if (!flow || flow.provider !== def.id || !code || !state || state !== flow.state) {
    return loginError('oauth_state_mismatch')
  }

  let profile: Awaited<ReturnType<ProviderDefinition['fetchProfile']>>
  let tokens: Awaited<
    ReturnType<ReturnType<ProviderDefinition['client']>['validateAuthorizationCode']>
  >
  try {
    const client = def.client(cfg, oauthRedirectUri(cfg, def.id))
    tokens = await client.validateAuthorizationCode(input.callbackParams, {
      state,
      verifier: flow.verifier,
      nonce: flow.nonce,
    })
    profile = await def.fetchProfile(tokens, { cfg, nonce: flow.nonce })
  } catch (err) {
    if (def.id === 'oidc' && (await isAccessDeniedAtTokenExchange(err))) {
      logger.info({ provider: def.id }, 'OIDC issuer denied the token exchange: no access')
      return loginError('no_access')
    }
    logger.warn({ err, provider: def.id }, 'OAuth code exchange or profile fetch failed')
    return loginError('oauth_failed')
  }
  if (!profile.email) return loginError('email_unverified')
  const email = profile.email.toLowerCase()

  // Link mode: attach to the signed-in user (must still be signed in, as the same person).
  if (flow.linkUserId) {
    const auth = await input.currentAuth()
    if (!auth || auth.user.id !== flow.linkUserId)
      throw new UnauthorizedError('Sign in before linking a provider')
    try {
      await upsertProviderLink(db, cfg, auth.user.id, def.id, profile, tokens, scopesOf(def, cfg))
    } catch (err) {
      if (err instanceof ConflictError) return loginError('provider_linked_elsewhere')
      throw err
    }
    return { location: flow.redirectTo, status: 302 }
  }

  // 1. Existing link for this provider identity → that user.
  const link = await findProviderLink(db, def.id, profile.providerUserId)
  let user = link
    ? await db.query.users.findFirst({ where: (u, { eq }) => eq(u.id, link.userId) })
    : undefined
  if (user?.blockedAt) return loginError('blocked')
  // Past here the address matches, links and admits: an unverified one is refused unless the
  // identity is already linked (link mode, above, attaches one without trusting its address).
  if (!user && profile.emailVerified === false) return loginError('email_unverified')

  // SSO required: before admitUser, so a refused person leaves no row and no access request.
  const sso = await deps.sso([email, user?.email])
  if (!ssoAllows(sso, 'core')) {
    return { location: ssoRequiredLoginPath(sso, { returnUrl: flow.redirectTo }), status: 302 }
  }

  // The domain fence (`ALLOWED_EMAIL_DOMAINS`): before anyone is admitted, linked or signed in,
  // and for a linked person too, who never reaches `admitUser`. Both addresses, as the SSO check.
  if (!domainFenceAdmits(cfg, def, profile, [email, user?.email])) {
    logger.info({ provider: def.id }, 'Sign-in refused: email domain not allowed')
    return loginError('email_domain_not_allowed')
  }

  // IdP-managed tenancy: a person holding issuer-granted rights signs in through `oidc` only, whose
  // claims reconcile them below; Google or Microsoft would seat them on the rights as they stand.
  if (
    def.id !== 'oidc' &&
    (await refusesNonOidcSignIn(db, cfg, user ?? (await findUserByEmail(db, email))))
  ) {
    return loginError('oidc_only')
  }

  // IdP-managed tenancy: verified claims, or null (absent/malformed → ignored, logged).
  const managed = def.id === 'oidc' && isIdpManaged(cfg)
  const claims = managed ? readIdpClaims(cfg, profile.idTokenClaims, logger) : null

  // 2. Else by verified email (existing user is linked; a new one goes through sign-up gating —
  //    or, under IdP-managed tenancy, is admitted by the claims).
  if (!user) {
    const admitted = await admitUser(
      db,
      cfg,
      {
        email,
        name: profile.name,
        verified: true,
        avatarUrl: profile.avatarUrl,
        admittedBy: claims && idpClaimsAdmit(claims) ? 'idp' : undefined,
        proof: 'kit',
      },
      logger,
      deps
    )
    if (!admitted.ok) return loginError(admitted.reason as LoginErrorCode)
    user = admitted.user
  } else if (!user.emailVerifiedAt) {
    user = (await findUserByEmail(db, user.email)) ?? user
  }

  try {
    await upsertProviderLink(db, cfg, user.id, def.id, profile, tokens, scopesOf(def, cfg))
  } catch (err) {
    if (err instanceof ConflictError) return loginError('provider_linked_elsewhere')
    throw err
  }

  if (claims) {
    try {
      const reconciled = await reconcileIdpClaims(
        db,
        user,
        claims,
        logger,
        deps,
        cfg,
        deps.realtime,
        deps.platform && { platform: deps.platform, config: cfg, logger }
      )
      user = reconciled.user
    } catch (err) {
      // Never sign someone in on memberships the claims were about to change.
      logger.error({ err, userId: user.id }, 'IdP-managed tenancy: reconcile failed')
      return loginError('oauth_failed')
    }
  }

  await establishSession(deps, jar, loginRequestMeta(input.headers), user, null)
  return { location: flow.redirectTo, status: 302 }
}
