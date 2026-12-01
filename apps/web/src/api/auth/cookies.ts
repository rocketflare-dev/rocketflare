/**
 * Every cookie the auth surface sets: the `__Host-session` login cookie and the short-lived
 * `__Host-` flow cookie for an OAuth round trip. One helper, driven by config, so no route hand-rolls a
 * `Set-Cookie` string. `__Host-` REQUIRES `Secure` + `Path=/` + no `Domain` (browsers drop it
 * otherwise, and hono's serializer throws), so the session cookie is Secure in every environment —
 * `http://localhost` is a secure context in Chrome/Firefox; use `pnpm dev:tunnel` for Safari. The
 * flow cookie is the same: with no way to set a `__Host-` cookie from another host, the value it
 * carries came from this host.
 *
 * **The one cookie pattern of the identity layer: a `CookieJar`.** Identity code never takes the
 * Hono context to touch a cookie; it is handed a jar (`cookieJar(c)` in a route, a plain object in a
 * test) and decides the name, value and every attribute itself. A route that rewrites a sign-in
 * flow passes the jar and cannot weaken a cookie, nor forget to clear the OAuth flow cookie.
 */
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { CookieOptions } from 'hono/utils/cookie'
import type { AppContext } from '../types'

/** The login cookie. `middleware/csrf.ts` re-exports this so the CSRF check names the same cookie. */
export const SESSION_COOKIE_NAME = '__Host-session'
/** Carries `{ provider, state, verifier, redirectTo?, link? }` for one OAuth round trip. */
export const OAUTH_STATE_COOKIE_NAME = '__Host-oauth_state'

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** `OIDC_SESSION_MAX_AGE_DAYS` when unset: how long an IdP-managed sign-in lasts. */
export const IDP_SESSION_MAX_AGE_DEFAULT_DAYS = 7
const FLOW_COOKIE_TTL_S = 10 * 60

/** Read the request's cookies, write the response's `Set-Cookie`. */
export interface CookieJar {
  get(name: string): string | undefined
  set(name: string, value: string, options: CookieOptions): void
  delete(name: string, options: Pick<CookieOptions, 'path' | 'secure'>): void
}

/** The request's cookies and the response's `Set-Cookie`, as a `CookieJar`. */
export function cookieJar(c: AppContext): CookieJar {
  return {
    get: name => getCookie(c, name),
    set: (name, value, options) => setCookie(c, name, value, options),
    delete: (name, options) => {
      deleteCookie(c, name, options)
    },
  }
}

export function setSessionCookie(jar: CookieJar, token: string, expiresAt: Date): void {
  jar.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: true,
    path: '/',
    expires: expiresAt,
  })
}

export function clearSessionCookie(jar: CookieJar): void {
  jar.delete(SESSION_COOKIE_NAME, { path: '/', secure: true })
}

export function readSessionToken(jar: CookieJar): string | undefined {
  const token = jar.get(SESSION_COOKIE_NAME)
  return token && token.length > 0 ? token : undefined
}

/** A 10-minute HttpOnly cookie for an in-flight auth flow; the name must be `__Host-`. */
export function setFlowCookie(jar: CookieJar, name: string, value: string): void {
  jar.set(name, value, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: true,
    path: '/',
    maxAge: FLOW_COOKIE_TTL_S,
  })
}

export function clearFlowCookie(jar: CookieJar, name: string): void {
  jar.delete(name, { path: '/', secure: true })
}

export function readFlowCookie(jar: CookieJar, name: string): string | undefined {
  return jar.get(name)
}
