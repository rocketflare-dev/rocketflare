/**
 * Where a sign-in flow sends the browser, as data. Every flow of the identity layer answers an
 * `AuthRedirect` (a target and a status) that the route applies with `c.redirect`, so the target is
 * chosen and validated here, never in a route an app may rewrite.
 *
 * - `safeRedirectPath` is the open-redirect guard: a relative same-origin path (`redirectToSchema`)
 *   or the fallback, and never `/login` (a redirect loop).
 * - `loginErrorPath(code)` is `/login?error=<code>`, the one shape a failed sign-in lands on.
 */
import { redirectToSchema } from '@rocketflare/kit-contracts/identity/auth'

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
   * (`ServerPlugin.ssoPolicy`); `ssoRequiredLoginPath` adds `&method=<plugin id>:<method id>`.
   */
  | 'sso_required'
  /**
   * The plugin whose IdP proved this sign-in is turned off for the organisation it names
   * (Settings → Domains); the kit's own methods still sign the person in.
   */
  | 'domain_unavailable'
  /** The address's domain is not one `ALLOWED_EMAIL_DOMAINS` lists. */
  | 'email_domain_not_allowed'

/** A browser navigation a sign-in flow decided on; the route answers `c.redirect(location, status)`. */
export interface AuthRedirect {
  location: string
  /** 303 after a POST the browser must follow with a GET; 302 otherwise. */
  status: 302 | 303
}

/** A relative same-origin path, else `fallback`. Never `/login` (redirect loop). */
export function safeRedirectPath(value: string | null | undefined, fallback = '/'): string {
  if (!value) return fallback
  const parsed = redirectToSchema.safeParse(value)
  if (!parsed.success) return fallback
  if (parsed.data === '/login' || parsed.data.startsWith('/login?')) return fallback
  return parsed.data
}

/** `/login?error=<code>`. */
export function loginErrorPath(code: LoginErrorCode): string {
  return `/login?error=${code}`
}

/** A 302 to `/login?error=<code>`. */
export function loginError(code: LoginErrorCode): AuthRedirect {
  return { location: loginErrorPath(code), status: 302 }
}
