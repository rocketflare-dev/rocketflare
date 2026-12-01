/**
 * CSRF protection for cookie-authenticated unsafe requests (origins from config, never hardcoded
 * ports). Pure Web API,
 * no DB, runs before auth using only the raw cookie header.
 *
 * Contract:
 * - safe methods (GET/HEAD/OPTIONS) pass
 * - `Authorization: Bearer` (API key) requests are exempt — not cookie-based
 * - requests WITHOUT the session cookie pass (no ambient credential) — the one login route that needs
 *   this check without a cookie, `POST /auth/magic-link/verify`, calls `assertSameOrigin`
 * - with the cookie: `Sec-Fetch-Site` must be same-origin/same-site/none, and `Origin`
 *   (else `Referer`) must be an allowed origin; a missing Origin+Referer is allowed (non-browser)
 * Failures throw `ForbiddenError` with `code: 'csrf_failed'`.
 */
import { ERROR_CODES } from '@rocketflare/shared/errors'
import { createMiddleware } from 'hono/factory'
import type { AppConfig } from '../../kit-config/registry'
import { cookieJar, readSessionToken, SESSION_COOKIE_NAME } from '../auth/cookies'
import type { AppContext, AppEnv } from '../types'
import { ForbiddenError } from '../utils/core/errors'
import { allowedOrigins } from './cors'

/**
 * `__Host-` prefix = Secure, Path=/, no Domain — defined once in auth/cookies.ts. The check reads
 * the cookie through the same jar as the auth middleware, so it sees the session under the name a
 * local http app writes it (`dev-session-<port>`) too.
 */
export { SESSION_COOKIE_NAME }

const SAME_SITE_FETCH_VALUES = new Set(['same-origin', 'same-site', 'none'])
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export function isAllowedOrigin(value: string, allowed: Set<string>): boolean {
  try {
    return allowed.has(new URL(value).origin)
  } catch {
    return false
  }
}

/**
 * The Origin (else Referer) and Sec-Fetch-Site check over a request's URL and headers; throws 403
 * `csrf_failed` when it fails. What the middleware runs, and what a sign-in flow that must run it
 * without a session cookie (`api/auth/magic-link-sign-in.ts`) calls itself.
 */
export function assertSameOrigin(cfg: AppConfig, requestUrl: string, headers: Headers): void {
  const secFetchSite = headers.get('Sec-Fetch-Site')?.toLowerCase()
  if (secFetchSite && !SAME_SITE_FETCH_VALUES.has(secFetchSite)) {
    throw new ForbiddenError('Cross-site request blocked', ERROR_CODES.csrf)
  }

  const allowed = allowedOrigins(cfg, requestUrl)
  const origin = headers.get('Origin')
  if (origin && !isAllowedOrigin(origin, allowed)) {
    throw new ForbiddenError('Invalid request origin', ERROR_CODES.csrf)
  }
  const referer = headers.get('Referer')
  if (!origin && referer && !isAllowedOrigin(referer, allowed)) {
    throw new ForbiddenError('Invalid request origin', ERROR_CODES.csrf)
  }
}

/** `assertSameOrigin` over the request in hand. */
export function assertSameOriginRequest(c: AppContext): void {
  assertSameOrigin(c.get('config'), c.req.url, c.req.raw.headers)
}

export const csrfProtection = createMiddleware<AppEnv>(async (c, next) => {
  if (SAFE_METHODS.has(c.req.method.toUpperCase())) return next()
  if (c.req.header('Authorization')?.startsWith('Bearer ')) return next()
  if (!readSessionToken(cookieJar(c))) return next()
  assertSameOriginRequest(c)
  await next()
})
