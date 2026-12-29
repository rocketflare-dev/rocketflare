/**
 * Magic-link sign-in, both halves, as the routes under `/auth/magic-link` run it. The token engine
 * (issue, consume once, prune) is `magic-link.ts`; this module is the policy around it.
 *
 * **Request** (`requestEmailSignIn`): always the same outcome for the caller (the route answers
 * 202 whatever happens, anti-enumeration). Under `AUTH_OIDC_ONLY`, for an address outside
 * `ALLOWED_EMAIL_DOMAINS`, or under IdP-managed tenancy for a person holding issuer-granted rights
 * (`refusesNonOidcSignIn`: they sign in through OIDC only), nothing is minted or sent. Past
 * `RECIPIENT_MAIL_MAX` sign-in mails to one mailbox in the window, nothing is minted or sent. For
 * an address whose domain a plugin's connection claims (`ServerPlugin.ssoPolicy`), NO token is
 * minted: a token-free "use single sign-on" email points at `/login?error=sso_required&method=…`.
 * Otherwise a magic link, `${APP_URL}/auth/magic-link/verify?token=…` (logged instead of sent with
 * no email sender configured).
 *
 * **Verify** (`verifyMagicLinkSignIn`), the only consuming step, in this order: the Origin /
 * fetch-metadata check (the CSRF middleware skips a request with no session cookie, so this runs
 * it itself) → `AUTH_OIDC_ONLY` → consume the token exactly once → the SSO policy asked AGAIN (a
 * link minted before the policy existed, or by `requestMagicLink` directly, is refused) → under
 * IdP-managed tenancy, a person holding issuer-granted rights is refused (`oidc_only`) →
 * `admitUser` (sign-up gating) → the session → a 303 to the validated return path.
 *
 * Scanner-safe: `GET /verify` consumes NOTHING (`magicLinkConfirmPath`) — mail scanners GET every
 * link on delivery, so the person's own click on the confirm page is what posts the token back.
 */
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { CoreConfig } from '../../config'
import { isOidcOnly } from '../../config'
import { hashToken } from '../../crypto/internal/hash'
import type { KitDatabase } from '../../db/client'
import { canonicalMailbox } from '../../email/mailbox'
import { magicLinkEmail, sendEmail, ssoRequiredEmail } from '../../email/outbound'
import { assertSameOrigin } from '../../http/middleware/csrf'
import type { Logger } from '../../observability/logger'
import type { Mailer, RateLimiter } from '../../platform/types'
import type { CoreUnit } from '../../units/units'
import { admitUser, emailDomainAllowed, findUserByEmail } from '../admission'
import { refusesNonOidcSignIn } from '../idp/internal/idp-tenancy'
import type { CookieJar } from '../sessions/cookies'
import { type AuthRedirect, loginError, safeRedirectPath } from './internal/login-redirects'
import { establishSession, loginRequestMeta } from './login'
import { consumeMagicLinkToken, issueMagicLinkToken } from './magic-link'
import { type SsoCheck, ssoAllows, ssoRequiredLoginPath } from './sso-policy'

type MailLogger = Pick<Logger, 'info' | 'warn' | 'error'>

/** What a magic-link flow needs: the request's database, config and logger, and the SSO check. */
export interface MagicLinkDeps {
  db: KitDatabase
  config: CoreConfig
  logger: MailLogger
  sso: SsoCheck
  /** Every unit (`kit.units`): a sign-in that creates an organisation runs their hooks. */
  units: readonly CoreUnit[]
  contracts: KitContracts
  /**
   * The platform's own sender (`platform.mailer`), which `EMAIL_SENDER=cloudflare` sends through;
   * without it that deployment logs the mail instead of sending it.
   */
  mailer?: Mailer | null
}

export function verifyUrl(cfg: CoreConfig, token: string): string {
  const url = new URL('/auth/magic-link/verify', cfg.APP_URL)
  url.searchParams.set('token', token)
  return url.toString()
}

/**
 * Issue + send, with NO SSO check — `requestSignInEmail` applies the policy and
 * `verifyMagicLinkSignIn` re-checks it, which is what refuses a link minted here for a required
 * domain. Returns the URL so callers that OWN the request (tests, scripts) can follow it; the
 * route never puts it in the response.
 */
export async function requestMagicLink(
  db: KitDatabase,
  cfg: CoreConfig,
  logger: MailLogger,
  input: { email: string; redirectTo?: string | null },
  mailer?: Mailer | null
): Promise<{ verifyUrl: string; expiresAt: Date }> {
  const redirectTo = input.redirectTo ? safeRedirectPath(input.redirectTo) : null
  const { token, expiresAt } = await issueMagicLinkToken(db, input.email, redirectTo)
  const url = verifyUrl(cfg, token)
  await sendEmail(cfg, logger, magicLinkEmail(cfg, input.email.toLowerCase(), url), mailer)
  return { verifyUrl: url, expiresAt }
}

export type SignInEmailResult =
  | { kind: 'magic_link'; verifyUrl: string; expiresAt: Date }
  | { kind: 'sso_required'; loginUrl: string }

/**
 * A magic link, or — when a plugin's policy says the address must use single sign-on — a
 * token-free email linking to the login page with that method preselected. Returned so tests can
 * tell which; the route answers 202 either way.
 */
export async function requestSignInEmail(
  deps: MagicLinkDeps,
  input: { email: string; redirectTo?: string | null }
): Promise<SignInEmailResult> {
  const { db, config: cfg, logger, mailer } = deps
  const email = input.email.toLowerCase()
  const decision = await deps.sso([email])
  if (ssoAllows(decision, 'core')) {
    return { kind: 'magic_link', ...(await requestMagicLink(db, cfg, logger, input, mailer)) }
  }
  const returnUrl = input.redirectTo ? safeRedirectPath(input.redirectTo) : null
  // The mail goes only to the address itself, so prefilling it on the login page is no leak.
  const loginUrl = new URL(ssoRequiredLoginPath(decision, { returnUrl, email }), cfg.APP_URL)
  const label = decision.required ? decision.label : undefined
  const message = ssoRequiredEmail(cfg, email, loginUrl.toString(), label)
  await sendEmail(cfg, logger, message, mailer)
  return { kind: 'sso_required', loginUrl: loginUrl.toString() }
}

export const RECIPIENT_MAIL_MAX = 5
export const RECIPIENT_MAIL_WINDOW_SECONDS = 15 * 60

/**
 * Whether this address's MAILBOX has mail budget left (`canonicalMailbox`: `a+1@x` and `a+2@x` are
 * one window); the bucket key holds a hash, never the address. `limiter` is required; `null` (none
 * bound) = no limit.
 */
export async function recipientMailAllowed(
  limiter: RateLimiter | null,
  email: string
): Promise<boolean> {
  if (!limiter) return true
  const bucket = await hashToken(canonicalMailbox(email))
  const decision = await limiter.check(`rl:auth-email:${bucket}`, {
    max: RECIPIENT_MAIL_MAX,
    windowSeconds: RECIPIENT_MAIL_WINDOW_SECONDS,
    // A burst KV will not count must not become a burst of mail to one person.
    onStoreError: 'throw',
  })
  return decision.allowed
}

/**
 * `POST /auth/magic-link/request`: send what `requestSignInEmail` decides, unless the method is
 * off (`AUTH_OIDC_ONLY`), the person signs in through OIDC only (`refusesNonOidcSignIn`) or the
 * mailbox is over its budget. Answers nothing: the caller's reply must not depend on what happened.
 */
export async function requestEmailSignIn(
  deps: MagicLinkDeps & { rateLimiter: RateLimiter | null },
  input: { email: string; redirectTo?: string | null }
): Promise<void> {
  if (isOidcOnly(deps.config)) return
  // Outside `ALLOWED_EMAIL_DOMAINS`: nothing minted, nothing sent, and the same 202.
  if (!emailDomainAllowed(deps.config, input.email)) return
  const known = await findUserByEmail(deps.db, input.email)
  if (await refusesNonOidcSignIn(deps.db, deps.config, known)) return
  if (!(await recipientMailAllowed(deps.rateLimiter, input.email))) return
  await requestSignInEmail(deps, input)
}

/** `GET /auth/magic-link/verify`: never consumes — hands the token to the SPA's confirm page. */
export function magicLinkConfirmPath(token: string | undefined, redirectTo?: string): string {
  const params = new URLSearchParams({ token: token ?? '' })
  if (redirectTo) params.set('redirectTo', redirectTo)
  return `/magic-link/confirm?${params}`
}

/** The confirm page's form, read only after the Origin and `AUTH_OIDC_ONLY` checks pass. */
export type MagicLinkForm = () => Promise<Record<string, unknown>>

/**
 * `POST /auth/magic-link/verify`: the one consuming request (the confirm page's native form).
 * Throws 403 `csrf_failed` for a cross-site request; every other failure is a redirect to
 * `/login?error=oidc_only|invalid_token|expired|not_invited|blocked|sso_required|email_domain_not_allowed`.
 */
export async function verifyMagicLinkSignIn(
  deps: MagicLinkDeps,
  jar: CookieJar,
  request: { url: string; headers: Headers; readForm: MagicLinkForm }
): Promise<AuthRedirect> {
  const { db, config: cfg, logger } = deps
  assertSameOrigin(cfg, request.url, request.headers)
  if (isOidcOnly(cfg)) return loginError('oidc_only')
  const form = await request.readForm()
  const token = typeof form.token === 'string' ? form.token : ''
  const consumed = await consumeMagicLinkToken(db, token)
  if (!consumed.ok) return loginError(consumed.reason)

  // Re-asked here, not only at request time: a link minted before the policy existed is refused.
  const requested = typeof form.redirectTo === 'string' ? form.redirectTo : null
  const sso = await deps.sso([consumed.email])
  if (!ssoAllows(sso, 'core')) {
    return {
      location: ssoRequiredLoginPath(sso, {
        returnUrl: safeRedirectPath(requested || consumed.redirectTo),
      }),
      status: 302,
    }
  }

  const known = await findUserByEmail(db, consumed.email)
  if (await refusesNonOidcSignIn(db, cfg, known)) return loginError('oidc_only')

  const admitted = await admitUser(
    db,
    cfg,
    { email: consumed.email, verified: true, proof: 'kit' },
    logger,
    deps
  )
  if (!admitted.ok) return loginError(admitted.reason)

  await establishSession(deps, jar, loginRequestMeta(request.headers), admitted.user)
  // 303: the browser follows a POST's redirect with a GET.
  return { location: safeRedirectPath(requested || consumed.redirectTo), status: 303 }
}
