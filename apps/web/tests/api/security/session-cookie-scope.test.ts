/**
 * The session cookie belongs to one app. Deployed (and on any https `APP_URL`) it is
 * `__Host-session`: `Secure`, `Path=/`, no `Domain`. On a local http `APP_URL` in development a
 * `__Host-` cookie is wrong twice over: cookies ignore the port, so two apps on one machine
 * (`localhost:3000`, `localhost:3100`) overwrite each other's session; and Safari refuses a `Secure`
 * cookie over http://localhost, so it never stayed signed in. There the cookie is named for the
 * port and is not `Secure`. Every reader — the auth middleware, the CSRF check, logout and the
 * WebSocket upgrade (the middleware's own helper) — agrees on the name.
 */

import {
  cookieNameFor,
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '@rocketflare/kit-core/identity/sessions/cookies'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { describe, expect, it } from 'vitest'
import { createTestSession, createTestUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'

const db = setupTestDatabase()

const devEnv = (port: number) =>
  createTestEnv({
    APP_ENV: 'development',
    APP_URL: `http://localhost:${port}`,
    DEV_COOKIE_SCOPE: undefined,
  })

/** The `Set-Cookie` line for `name`, or undefined. */
function setCookieFor(res: Response, name: string): string | undefined {
  return res.headers.getSetCookie().find(line => line.startsWith(`${name}=`))
}

async function devLogin(port: number): Promise<{ res: Response; cookie: string }> {
  const user = await createTestUser(db)
  const res = await request(
    '/auth/dev-login',
    { method: 'POST' },
    { env: devEnv(port), json: { email: user.email } }
  )
  expect(res.status).toBe(200)
  const line = res.headers.getSetCookie().find(l => /session/.test(l)) ?? ''
  return { res, cookie: line.split(';')[0] ?? '' }
}

describe('the session cookie on a local http APP_URL', () => {
  it('is named for the port, HttpOnly, SameSite=Lax, Path=/, and not Secure', async () => {
    const { res } = await devLogin(3000)
    const line = setCookieFor(res, 'dev-session-3000')
    expect(line).toBeDefined()
    expect(line).toMatch(/HttpOnly/i)
    expect(line).toMatch(/SameSite=Lax/i)
    expect(line).toMatch(/Path=\//)
    expect(line).not.toMatch(/Secure/i)
    expect(line).not.toMatch(/Domain=/i)
    expect(setCookieFor(res, SESSION_COOKIE_NAME)).toBeUndefined()
  })

  it('two apps on one host keep separate sessions', async () => {
    const a = await devLogin(3000)
    const b = await devLogin(3100)
    expect(a.cookie.split('=')[0]).toBe('dev-session-3000')
    expect(b.cookie.split('=')[0]).toBe('dev-session-3100')
    // The browser sends both cookies to both ports; each app reads its own.
    const both = `${a.cookie}; ${b.cookie}`
    const sessionA = await request(
      '/auth/session',
      { headers: { Cookie: both } },
      { env: devEnv(3000) }
    )
    const sessionB = await request(
      '/auth/session',
      { headers: { Cookie: both } },
      { env: devEnv(3100) }
    )
    expect(sessionA.status).toBe(200)
    expect(sessionB.status).toBe(200)
    const userA = ((await sessionA.json()) as { user: { id: string } }).user.id
    const userB = ((await sessionB.json()) as { user: { id: string } }).user.id
    expect(userA).not.toBe(userB)
  })

  it('the CSRF check sees it: a cross-origin write with the cookie is refused', async () => {
    const { cookie } = await devLogin(3000)
    const res = await request(
      '/auth/logout',
      { method: 'POST', headers: { Cookie: cookie, Origin: 'https://evil.example' } },
      { env: devEnv(3000) }
    )
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ statusCode: 403, code: 'csrf_failed' })
  })

  it('logout clears it and ends the session', async () => {
    const { cookie } = await devLogin(3000)
    const res = await request(
      '/auth/logout',
      { method: 'POST', headers: { Cookie: cookie } },
      { env: devEnv(3000) }
    )
    expect(res.ok).toBe(true)
    expect(setCookieFor(res, 'dev-session-3000')).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/i)
    const after = await request(
      '/auth/session',
      { headers: { Cookie: cookie } },
      { env: devEnv(3000) }
    )
    expect(after.status).toBe(401)
  })

  it('still reads a __Host-session cookie set before the change', async () => {
    const user = await createTestUser(db)
    const token = await createTestSession(db, user.id)
    const res = await request(
      '/auth/session',
      { headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` } },
      { env: devEnv(3000) }
    )
    expect(res.status).toBe(200)
  })
})

describe('the session cookie deployed', () => {
  it('stays __Host-session, Secure, Path=/, no Domain', async () => {
    // Dev-login is development-only; a https APP_URL in development takes the deployed naming,
    // which is the same code path production takes (`APP_ENV` is not what decides it alone).
    const user = await createTestUser(db)
    const res = await request(
      '/auth/dev-login',
      { method: 'POST' },
      {
        env: createTestEnv({
          APP_ENV: 'development',
          APP_URL: 'https://dev.example',
          DEV_COOKIE_SCOPE: undefined,
        }),
        json: { email: user.email },
      }
    )
    expect(res.status).toBe(200)
    const line = setCookieFor(res, SESSION_COOKIE_NAME)
    expect(line).toMatch(/Secure/i)
    expect(line).toMatch(/Path=\//)
    expect(line).not.toMatch(/Domain=/i)
  })

  it('only development on http takes the local naming', () => {
    const name = (APP_ENV: 'development' | 'staging' | 'production', APP_URL: string) =>
      cookieNameFor({ APP_ENV, APP_URL }, SESSION_COOKIE_NAME)
    expect(name('production', 'https://app.example')).toBe('__Host-session')
    expect(name('staging', 'https://staging.app.example')).toBe('__Host-session')
    // A misconfigured http APP_URL never weakens a deployed cookie.
    expect(name('production', 'http://app.example')).toBe('__Host-session')
    expect(name('development', 'https://dev.example')).toBe('__Host-session')
    expect(name('development', 'http://localhost:3000')).toBe('dev-session-3000')
    expect(name('development', 'http://localhost')).toBe('dev-session-80')
    // `DEV_COOKIE_SCOPE=host` (the test environment's) keeps the deployed name locally too.
    expect(
      cookieNameFor(
        { APP_ENV: 'development', APP_URL: 'http://localhost:3000', DEV_COOKIE_SCOPE: 'host' },
        SESSION_COOKIE_NAME
      )
    ).toBe('__Host-session')
    expect(
      cookieNameFor(
        { APP_ENV: 'development', APP_URL: 'http://localhost:3000' },
        OAUTH_STATE_COOKIE_NAME
      )
    ).toBe('dev-oauth_state-3000')
  })
})
