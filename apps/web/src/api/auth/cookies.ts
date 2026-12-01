/**
 * Every cookie the auth surface sets: the `__Host-session` login cookie and the short-lived
 * `__Host-` flow cookie for an OAuth round trip. One helper, driven by config, so no route hand-rolls a
 * `Set-Cookie` string. `__Host-` REQUIRES `Secure` + `Path=/` + no `Domain` (browsers drop it
 * otherwise, and hono's serializer throws). The flow cookie is the same: with no way to set a
 * `__Host-` cookie from another host, the value it carries came from this host.
 *
 * **Local http development is the one exception** (`localCookieScope`): with `APP_ENV=development`
 * and an `http:` `APP_URL`, a `__Host-x` cookie is written as `dev-x-<port>`, not `Secure` —
 * unless `DEV_COOKIE_SCOPE=host` keeps the deployed names (the test environment does).
 * Cookies ignore the port, so two apps on one machine shared one `__Host-session` and signed each
 * other out; and Safari refuses a `Secure` cookie over http://localhost. Deployed, and on any
 * https `APP_URL` (the dev tunnel), the names and attributes above are unchanged.
 *
 * **The one cookie pattern of the identity layer: a `CookieJar`.** Identity code never takes the
 * Hono context to touch a cookie; it is handed a jar (`cookieJar(c)` in a route, a plain object in a
 * test) and decides the name, value and every attribute itself. A route that rewrites a sign-in
 * flow passes the jar and cannot weaken a cookie, nor forget to clear the OAuth flow cookie.
 */
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { CookieOptions } from 'hono/utils/cookie'
import type { AppConfig } from '../../kit-config/registry'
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

const HOST_PREFIX = '__Host-'

/** What decides a cookie's name: the environment, the app's URL and `DEV_COOKIE_SCOPE`. */
export type CookieScopeConfig = Pick<AppConfig, 'APP_ENV' | 'APP_URL'> &
  Partial<Pick<AppConfig, 'DEV_COOKIE_SCOPE'>>

/**
 * The port a local http development app's cookies are named for, or `null` when the cookies keep
 * their `__Host-` names (deployed, or an https `APP_URL`).
 */
export function localCookieScope(cfg: CookieScopeConfig): string | null {
  if (cfg.APP_ENV !== 'development' || cfg.DEV_COOKIE_SCOPE === 'host') return null
  let url: URL
  try {
    url = new URL(cfg.APP_URL)
  } catch {
    return null
  }
  if (url.protocol !== 'http:') return null
  return url.port || '80'
}

/** The name a cookie is written under: `__Host-session` → `dev-session-3000` on a local http app. */
export function cookieNameFor(cfg: CookieScopeConfig, name: string): string {
  const port = localCookieScope(cfg)
  if (port === null || !name.startsWith(HOST_PREFIX)) return name
  return `dev-${name.slice(HOST_PREFIX.length)}-${port}`
}

/**
 * `jar` with the local development naming applied: identity code keeps the `__Host-` names and
 * `secure: true`, and on a local http app the cookie is written under its port's name, without
 * `Secure`. A read falls back to the `__Host-` name, which an app signed into before this naming
 * still holds; clearing a cookie clears that one too, so signing out cannot leave it behind.
 */
export function scopedCookieJar(jar: CookieJar, cfg: CookieScopeConfig): CookieJar {
  if (localCookieScope(cfg) === null) return jar
  const local = (name: string) => cookieNameFor(cfg, name)
  return {
    get: name => jar.get(local(name)) ?? (local(name) !== name ? jar.get(name) : undefined),
    set: (name, value, options) =>
      jar.set(local(name), value, local(name) !== name ? { ...options, secure: false } : options),
    delete: (name, options) => {
      if (local(name) === name) return jar.delete(name, options)
      jar.delete(local(name), { ...options, secure: false })
      jar.delete(name, { path: '/', secure: true })
    },
  }
}

/** The request's cookies and the response's `Set-Cookie`, as a `CookieJar`. */
export function cookieJar(c: AppContext): CookieJar {
  return scopedCookieJar(
    {
      get: name => getCookie(c, name),
      set: (name, value, options) => setCookie(c, name, value, options),
      delete: (name, options) => {
        deleteCookie(c, name, options)
      },
    },
    c.get('config')
  )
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
