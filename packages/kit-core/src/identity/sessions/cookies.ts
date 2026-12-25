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
import type { CoreConfig } from '../../config'
import type { AppContext } from '../../http/types'

/** The login cookie: the CSRF check reads it through `readSessionToken`, so both name the same one. */
export const SESSION_COOKIE_NAME = '__Host-session'
/** Carries `{ provider, state, verifier, redirectTo?, link? }` for one OAuth round trip. */
export const OAUTH_STATE_COOKIE_NAME = '__Host-oauth_state'

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000
const FLOW_COOKIE_TTL_S = 10 * 60

/** Read the request's cookies, write the response's `Set-Cookie`. */
export interface CookieJar {
  get(name: string): string | undefined
  set(name: string, value: string, options: CookieOptions): void
  delete(name: string, options: Pick<CookieOptions, 'path' | 'secure'>): void
}

const HOST_PREFIX = '__Host-'

/** What decides a cookie's name: the environment, the app's URL and `DEV_COOKIE_SCOPE`. */
export type CookieScopeConfig = Pick<CoreConfig, 'APP_ENV' | 'APP_URL'> &
  Partial<Pick<CoreConfig, 'DEV_COOKIE_SCOPE'>>

/**
 * The port a local http development app's cookies are named for, or `null` when the cookies keep
 * their `__Host-` names (deployed, or an https `APP_URL`).
 */
function localCookieScope(cfg: CookieScopeConfig): string | null {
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
function scopedCookieJar(jar: CookieJar, cfg: CookieScopeConfig): CookieJar {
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

/**
 * A visitor's cookies on a public site host (`http/middleware/public-sites.ts`), beside and never
 * instead of the app's own: `__Host-` keeps each to the one host that set it.
 */
export const VISITOR_COOKIE_NAME = '__Host-visitor'
/** Ties the page a link opens to the browser that then confirms it. */
export const VISITOR_FLOW_COOKIE_NAME = '__Host-visitor_flow'
/** Proof that this browser filled in the registration form (`identityFor(c).register`). */
export const VISITOR_PROFILE_COOKIE_NAME = '__Host-visitor_profile'
const VISITOR_PROFILE_TTL_S = 15 * 60

export function setVisitorCookie(jar: CookieJar, token: string, expiresAt: Date): void {
  jar.set(VISITOR_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: true,
    path: '/',
    expires: expiresAt,
  })
}

export function clearVisitorCookie(jar: CookieJar): void {
  jar.delete(VISITOR_COOKIE_NAME, { path: '/', secure: true })
}

export function readVisitorToken(jar: CookieJar): string | undefined {
  return jar.get(VISITOR_COOKIE_NAME) || undefined
}

/** As long as the link it belongs to. */
export function setProfileNonceCookie(jar: CookieJar, nonce: string): void {
  jar.set(VISITOR_PROFILE_COOKIE_NAME, nonce, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: true,
    path: '/',
    maxAge: VISITOR_PROFILE_TTL_S,
  })
}

/** A `Cookie` header without the visitor's cookies, under any name they are written as; null if empty. */
export function withoutVisitorCookies(cfg: CookieScopeConfig, header: string): string | null {
  const names = [VISITOR_COOKIE_NAME, VISITOR_FLOW_COOKIE_NAME, VISITOR_PROFILE_COOKIE_NAME]
  const ours = new Set(names.flatMap(name => [name, cookieNameFor(cfg, name)]))
  const kept = header
    .split(';')
    .map(pair => pair.trim())
    .filter(pair => pair !== '' && !ours.has((pair.split('=')[0] ?? '').trim()))
  return kept.length > 0 ? kept.join('; ') : null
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
