/**
 * Shared login-completion plumbing for every `/auth/*` flow: mint the session for the
 * user's default tenant, set the cookie, and validate redirect targets (same-origin paths only —
 * the open-redirect guard). Error redirects land on `/login?error=<code>`.
 */
import { redirectToSchema } from '@rocketflare/shared/auth'
import { type AppConfig, isIdpManaged } from '../../../config'
import type { Database } from '../../../db/client'
import type { User } from '../../../db/schema'
import { setSessionCookie } from '../../auth/cookies'
import { createSession } from '../../auth/sessions'
import { type SsoDecision, ssoRequiredLoginPath } from '../../auth/sso-policy'
import { defaultTenantFor } from '../../services/auth'
import type { AppContext } from '../../types'

export type LoginErrorCode =
  | 'invalid_token'
  | 'expired'
  | 'not_invited'
  | 'blocked'
  | 'email_unverified'
  | 'oauth_failed'
  | 'oauth_state_mismatch'
  | 'provider_linked_elsewhere'
  | 'oidc_only'
  /** The issuer refused to mint tokens for this person (its pre-token hook denied them). */
  | 'no_access'
  /** A plugin IdP asserted the email of an account it may not claim (`identityFor().signIn`). */
  | 'account_exists'
  /**
   * A plugin's connection claims this email's domain and requires single sign-on
   * (`ServerPlugin.ssoPolicy`); `ssoRequiredRedirect` adds `&method=<plugin id>:<method id>`.
   */
  | 'sso_required'
  /**
   * The plugin whose IdP proved this sign-in is turned off for the organisation it names
   * (Settings → Domains); the kit's own methods still sign the person in.
   */
  | 'domain_unavailable'

/** A relative same-origin path, else `fallback`. Never `/login` (redirect loop). */
export function safeRedirectPath(value: string | null | undefined, fallback = '/'): string {
  if (!value) return fallback
  const parsed = redirectToSchema.safeParse(value)
  if (!parsed.success) return fallback
  if (parsed.data === '/login' || parsed.data.startsWith('/login?')) return fallback
  return parsed.data
}

export function loginErrorRedirect(c: AppContext, code: LoginErrorCode): Response {
  return c.redirect(`/login?error=${code}`, 302)
}

/** `/login?error=sso_required&method=…` — the login page offers that plugin's method directly. */
export function ssoRequiredRedirect(
  c: AppContext,
  decision: SsoDecision,
  extra: { returnUrl?: string | null } = {}
): Response {
  return c.redirect(ssoRequiredLoginPath(decision, extra), 302)
}

const DAY_MS = 24 * 60 * 60 * 1000

export function clientIpOf(c: AppContext): string | null {
  return (
    c.req.header('cf-connecting-ip') ??
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ??
    null
  )
}

/**
 * Session for the user's oldest membership (or none), cookie set. Returns the session id.
 * Under IdP-managed tenancy every session, however it signed in, ends `OIDC_SESSION_MAX_AGE_DAYS`
 * after sign-in however active it is, so nobody outlasts the issuer's last word on them; the cookie
 * ends then too.
 */
export async function completeLogin(
  c: AppContext,
  db: Database,
  cfg: AppConfig,
  user: User,
  selectedTenantId?: string | null
): Promise<{ sessionId: string; tenantId: string | null; token: string }> {
  const tenantId = selectedTenantId ?? (await defaultTenantFor(db, user.id))
  const session = await createSession(db, {
    userId: user.id,
    selectedTenantId: tenantId,
    ip: clientIpOf(c),
    userAgent: c.req.header('user-agent') ?? null,
    maxAgeMs: isIdpManaged(cfg) ? cfg.OIDC_SESSION_MAX_AGE_DAYS * DAY_MS : undefined,
  })
  setSessionCookie(c, session.token, session.expiresAt)
  return { sessionId: session.id, tenantId, token: session.token }
}
