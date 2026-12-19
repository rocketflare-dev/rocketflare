/**
 * The identity layer's sign-in flows called directly, with no route in front of them: every
 * security check the `/auth/*` example routes used to hold now lives in `api/auth/`, so each is
 * proven here on its own — an app that rewrites a login route keeps them by calling these.
 *
 * - the Origin check (`assertSameOrigin`) and the return-path rule (`safeRedirectPath`);
 * - the OAuth flow cookie: its attributes, single use, a mismatched or missing state, the provider
 *   it names, and the return path re-validated when read;
 * - account linking: an existing link wins, an unverified address never links or admits, a
 *   blocked person is refused, link mode needs the same signed-in person;
 * - the magic link: single use, expiry, the Origin check before the token is touched;
 * - the CLI's loopback-only `redirect_uri`, checked before the session is looked at;
 * - the session cookie's attributes, and select-tenant's membership check.
 */

import { loadConfig } from '@kit-app/config'
import { oauthProviders, userSessions, users } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import {
  createTestEnv,
  testHub,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenant, createTestUser, uniqueId } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assertSameOrigin } from '../../src/http/middleware/csrf'
import type { AuthContext } from '../../src/http/types'
import {
  type CookieJar,
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '../../src/identity/sessions/cookies'
import { selectSessionTenant } from '../../src/identity/sessions/session-actions'
import {
  cliLoginStart,
  confirmCliLogin,
  validateCliRedirectUri,
} from '../../src/identity/sign-in/cli-login'
import { safeRedirectPath } from '../../src/identity/sign-in/internal/login-redirects'
import { establishSession } from '../../src/identity/sign-in/login'
import { issueMagicLinkToken, MAGIC_LINK_TTL_MS } from '../../src/identity/sign-in/magic-link'
import { verifyMagicLinkSignIn } from '../../src/identity/sign-in/magic-link-sign-in'
import {
  decodeOAuthFlow,
  encodeOAuthFlow,
  finishOAuthSignIn,
  type OAuthFlowState,
  startOAuthSignIn,
} from '../../src/identity/sign-in/oauth-sign-in'
import { NOT_REQUIRED } from '../../src/identity/sign-in/sso-policy'
import { createLogger } from '../../src/observability/logger'

const db = setupTestDatabase()
const logger = createLogger({ level: 'silent' })
const openCfg = loadConfig(createTestEnv({ SIGNUP_MODE: 'open' }))
const APP = 'http://localhost:3001'

interface SetCall {
  name: string
  value: string
  options: Record<string, unknown>
}

/** A jar over a plain map, recording every write and delete. */
function memoryJar(initial: Record<string, string> = {}) {
  const cookies = new Map(Object.entries(initial))
  const set: SetCall[] = []
  const deleted: string[] = []
  const jar: CookieJar = {
    get: name => cookies.get(name),
    set: (name, value, options) => {
      cookies.set(name, value)
      set.push({ name, value, options: options as Record<string, unknown> })
    },
    delete: name => {
      cookies.delete(name)
      deleted.push(name)
    },
  }
  return { jar, set, deleted, cookies }
}

const sameOriginHeaders = () => new Headers({ Origin: APP, 'Sec-Fetch-Site': 'same-origin' })
const noSso = async () => NOT_REQUIRED
const deps = (cfg = openCfg) => ({
  db,
  config: cfg,
  logger,
  sso: noSso,
  units: kit.units,
  contracts: kit.contracts,
})

describe('assertSameOrigin', () => {
  const cfg = loadConfig(createTestEnv())
  it.each([
    ['a same-origin browser request', { Origin: APP, 'Sec-Fetch-Site': 'same-origin' }],
    ['a request with neither Origin nor Referer (not a browser)', {}],
    ['an allowed Referer when Origin is absent', { Referer: `${APP}/magic-link/confirm` }],
  ])('passes %s', (_, headers) => {
    expect(() => assertSameOrigin(cfg, `${APP}/x`, new Headers(headers))).not.toThrow()
  })

  it.each([
    ['a cross-site fetch', { 'Sec-Fetch-Site': 'cross-site' }],
    ['a foreign Origin', { Origin: 'https://evil.example' }],
    ['a foreign Referer with no Origin', { Referer: 'https://evil.example/page' }],
  ])('refuses %s with 403 csrf_failed', (_, headers) => {
    expect(() => assertSameOrigin(cfg, `${APP}/x`, new Headers(headers))).toThrow(
      expect.objectContaining({ statusCode: 403, code: 'csrf_failed' })
    )
  })
})

describe('safeRedirectPath', () => {
  it.each([
    ['https://evil.example/x', '/'],
    ['//evil.example/x', '/'],
    ['/login', '/'],
    ['/login?error=x', '/'],
    [null, '/'],
    ['/settings/members', '/settings/members'],
  ])('%s → %s', (value, expected) => {
    expect(safeRedirectPath(value)).toBe(expected)
  })
})

describe('the session cookie', () => {
  it('is __Host-, HttpOnly, Secure, SameSite=Lax, path /, and ends with the session', async () => {
    const user = await createTestUser(db)
    const { jar, set } = memoryJar()
    const session = await establishSession(
      { db, config: openCfg },
      jar,
      { ip: null, userAgent: null },
      user
    )
    const cookie = set.find(c => c.name === SESSION_COOKIE_NAME)
    expect(cookie?.value).toBe(session.token)
    expect(cookie?.options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
      path: '/',
    })
    const [row] = await db
      .select({ expiresAt: userSessions.expiresAt })
      .from(userSessions)
      .where(eq(userSessions.id, session.sessionId))
    expect(cookie?.options.expires).toEqual(row?.expiresAt)
  })
})

describe('selectSessionTenant', () => {
  it('refuses a tenant the person does not belong to, and leaves the session as it was', async () => {
    const user = await createTestUser(db)
    const other = await createTestTenant(db)
    const { jar } = memoryJar()
    const session = await establishSession(
      { db, config: openCfg },
      jar,
      { ip: null, userAgent: null },
      user
    )
    await expect(
      selectSessionTenant(
        db,
        { session: { id: session.sessionId }, user: { id: user.id } },
        other.id
      )
    ).rejects.toMatchObject({ statusCode: 403 })
    const [row] = await db
      .select({ selected: userSessions.selectedTenantId })
      .from(userSessions)
      .where(eq(userSessions.id, session.sessionId))
    expect(row?.selected).toBeNull()
  })
})

describe('the OAuth flow cookie', () => {
  it('is written __Host-, HttpOnly, Secure, SameSite=Lax, for ten minutes, naming the provider', async () => {
    const { jar, set } = memoryJar()
    const next = await startOAuthSignIn({ config: openCfg, logger }, jar, {
      provider: 'google',
      link: false,
      returnPath: '/settings/members',
      currentAuth: async () => null,
    })
    expect(new URL(next.location).hostname).toBe('accounts.google.com')
    const cookie = set.find(c => c.name === OAUTH_STATE_COOKIE_NAME)
    expect(OAUTH_STATE_COOKIE_NAME.startsWith('__Host-')).toBe(true)
    expect(cookie?.options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: 600,
    })
    const flow = decodeOAuthFlow(cookie?.value)
    expect(flow?.provider).toBe('google')
    expect(flow?.state).toBe(new URL(next.location).searchParams.get('state'))
    expect(flow?.redirectTo).toBe('/settings/members')
  })

  it('never stores a foreign return path, and falls back to /settings in link mode', async () => {
    const write = async (returnPath: string, link: boolean) => {
      const { jar, set } = memoryJar()
      await startOAuthSignIn({ config: openCfg, logger }, jar, {
        provider: 'google',
        link,
        returnPath,
        currentAuth: async () => ({ user: { id: 'u' } }) as AuthContext,
      })
      return decodeOAuthFlow(set.find(c => c.name === OAUTH_STATE_COOKIE_NAME)?.value)
    }
    expect((await write('https://evil.example/x', false))?.redirectTo).toBe('/')
    expect((await write('//evil.example', true))?.redirectTo).toBe('/settings')
  })

  it('link mode needs a session before anything is written', async () => {
    const { jar, set } = memoryJar()
    await expect(
      startOAuthSignIn({ config: openCfg, logger }, jar, {
        provider: 'google',
        link: true,
        returnPath: undefined,
        currentAuth: async () => null,
      })
    ).rejects.toMatchObject({ statusCode: 401 })
    expect(set).toHaveLength(0)
  })

  it('re-validates the return path when the cookie is read', () => {
    const forged = encodeOAuthFlow({
      provider: 'google',
      state: 's',
      verifier: 'v',
      redirectTo: 'https://evil.example',
    })
    expect(decodeOAuthFlow(forged)?.redirectTo).toBe('/')
    expect(decodeOAuthFlow('not-base64-json')).toBeNull()
  })
})

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
let profile: { sub: string; email: string; email_verified?: boolean; name?: string }
let exchanges: number
const realFetch = globalThis.fetch

beforeEach(() => {
  exchanges = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const req = new Request(input, init)
    if (req.url === TOKEN_ENDPOINT) {
      exchanges += 1
      return Response.json({ access_token: 'a', token_type: 'Bearer', expires_in: 3600 })
    }
    if (req.url.startsWith('https://openidconnect.googleapis.com/')) return Response.json(profile)
    return realFetch(input, init)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('finishOAuthSignIn', () => {
  const realtime = { defer: () => {}, hub: testHub(createTestEnv()) }

  function flowCookie(overrides: Partial<OAuthFlowState> = {}) {
    return encodeOAuthFlow({
      provider: 'google',
      state: 'the-state',
      verifier: 'v'.repeat(43),
      redirectTo: '/home',
      ...overrides,
    })
  }

  async function finish(
    opts: {
      cookie?: string | null
      state?: string
      currentAuth?: () => Promise<AuthContext | null>
    } = {}
  ) {
    const initial: Record<string, string> =
      opts.cookie === null ? {} : { [OAUTH_STATE_COOKIE_NAME]: opts.cookie ?? flowCookie() }
    const jar = memoryJar(initial)
    const state = opts.state ?? 'the-state'
    const next = await finishOAuthSignIn({ ...deps(), realtime }, jar.jar, {
      provider: 'google',
      query: { code: 'good-code', state },
      callbackParams: new URLSearchParams({ code: 'good-code', state }),
      headers: new Headers(),
      currentAuth: opts.currentAuth ?? (async () => null),
    })
    return { next, ...jar }
  }

  const errorOf = (location: string) => new URL(location, APP).searchParams.get('error')

  beforeEach(() => {
    profile = {
      sub: `g-${uniqueId()}`,
      email: `o_${uniqueId()}@example.test`,
      email_verified: true,
    }
  })

  it.each([
    ['no flow cookie', { cookie: null }],
    ['a different state', { state: 'other-state' }],
    ['a flow cookie for another provider', { cookie: flowCookie({ provider: 'microsoft' }) }],
  ])('%s → oauth_state_mismatch, with no code exchange', async (_, opts) => {
    const { next } = await finish(opts)
    expect(errorOf(next.location)).toBe('oauth_state_mismatch')
    expect(exchanges).toBe(0)
  })

  it('clears the flow cookie on every callback, the refused ones included', async () => {
    expect((await finish({ state: 'other-state' })).deleted).toContain(OAUTH_STATE_COOKIE_NAME)
    expect((await finish()).deleted).toContain(OAUTH_STATE_COOKIE_NAME)
  })

  it('admits a new verified address, links the identity and sets the session', async () => {
    const { next, set } = await finish()
    expect(next).toEqual({ location: '/home', status: 302 })
    expect(set.some(c => c.name === SESSION_COOKIE_NAME)).toBe(true)
    const user = await db.query.users.findFirst({ where: eq(users.email, profile.email) })
    const link = await db.query.oauthProviders.findFirst({
      where: eq(oauthProviders.providerUserId, profile.sub),
    })
    expect(link?.userId).toBe(user?.id)
  })

  it('refuses an unverified address that is not linked: no user, no link, no session', async () => {
    const existing = await createTestUser(db)
    profile.email = existing.email
    profile.email_verified = false
    const { next, set } = await finish()
    expect(errorOf(next.location)).toBe('email_unverified')
    expect(set.some(c => c.name === SESSION_COOKIE_NAME)).toBe(false)
    const link = await db.query.oauthProviders.findFirst({
      where: eq(oauthProviders.providerUserId, profile.sub),
    })
    expect(link).toBeUndefined()
  })

  it('an existing link wins over whatever address the provider now asserts', async () => {
    const owner = await createTestUser(db)
    const other = await createTestUser(db)
    profile.email = owner.email
    await finish()
    profile.email = other.email
    profile.email_verified = false
    const { next, set } = await finish()
    expect(next.location).toBe('/home')
    const token = set.find(c => c.name === SESSION_COOKIE_NAME)?.value
    expect(token).toBeTruthy()
    const sessions = await db.select().from(userSessions).where(eq(userSessions.userId, owner.id))
    expect(sessions.length).toBeGreaterThan(0)
  })

  it('refuses a blocked linked person', async () => {
    const user = await createTestUser(db)
    profile.email = user.email
    await finish()
    await db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, user.id))
    expect(errorOf((await finish()).next.location)).toBe('blocked')
  })

  it('link mode attaches to the signed-in person only, and never trusts the address', async () => {
    const me = await createTestUser(db)
    const cookie = flowCookie({ linkUserId: me.id })
    profile.email_verified = false
    await expect(
      finish({ cookie, currentAuth: async () => ({ user: { id: 'someone-else' } }) as AuthContext })
    ).rejects.toMatchObject({ statusCode: 401 })
    const { next } = await finish({
      cookie,
      currentAuth: async () => ({ user: { id: me.id } }) as AuthContext,
    })
    expect(next.location).toBe('/home')
    const link = await db.query.oauthProviders.findFirst({
      where: eq(oauthProviders.providerUserId, profile.sub),
    })
    expect(link?.userId).toBe(me.id)
  })

  it('refuses to link an identity already linked to somebody else', async () => {
    const first = await createTestUser(db)
    profile.email = first.email
    await finish()
    const second = await createTestUser(db)
    const { next } = await finish({
      cookie: flowCookie({ linkUserId: second.id }),
      currentAuth: async () => ({ user: { id: second.id } }) as AuthContext,
    })
    expect(errorOf(next.location)).toBe('provider_linked_elsewhere')
  })
})

describe('verifyMagicLinkSignIn', () => {
  async function verify(
    token: string,
    headers: Headers = sameOriginHeaders(),
    form: Record<string, unknown> = {}
  ) {
    const jar = memoryJar()
    const next = await verifyMagicLinkSignIn(deps(), jar.jar, {
      url: `${APP}/auth/magic-link/verify`,
      headers,
      readForm: async () => ({ token, ...form }),
    })
    return { next, ...jar }
  }

  it('signs in once: 303 to the return path, and the second use is invalid_token', async () => {
    const user = await createTestUser(db)
    const { token } = await issueMagicLinkToken(db, user.email, '/settings')
    const first = await verify(token)
    expect(first.next).toEqual({ location: '/settings', status: 303 })
    expect(first.set.some(c => c.name === SESSION_COOKIE_NAME)).toBe(true)
    const second = await verify(token)
    expect(second.next.location).toBe('/login?error=invalid_token')
    expect(second.set).toHaveLength(0)
  })

  it('refuses an expired link', async () => {
    const user = await createTestUser(db)
    const { token } = await issueMagicLinkToken(db, user.email, null)
    // The clock moves past the link's lifetime, not the row's expiry back: an expired ROW is what
    // the nightly prune deletes, and its test runs it on this database at the same time, which
    // turned this link into `invalid_token`. Only Date is faked; the driver's timers stay real.
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.now() + MAGIC_LINK_TTL_MS + 1000)
      expect((await verify(token)).next.location).toBe('/login?error=expired')
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses a cross-site post before the token is touched', async () => {
    const user = await createTestUser(db)
    const { token } = await issueMagicLinkToken(db, user.email, null)
    await expect(
      verify(token, new Headers({ Origin: 'https://evil.example' }))
    ).rejects.toMatchObject({ code: 'csrf_failed' })
    expect((await verify(token)).next.status).toBe(303)
  })

  it('never redirects off the origin, whatever the form or the stored path say', async () => {
    const user = await createTestUser(db)
    const { token } = await issueMagicLinkToken(db, user.email, null)
    const res = await verify(token, sameOriginHeaders(), { redirectTo: 'https://evil.example' })
    expect(res.next).toEqual({ location: '/', status: 303 })
  })
})

describe('CLI login', () => {
  it.each([
    ['http://127.0.0.1:4000/callback', true],
    ['http://localhost:4000/callback', true],
    ['https://127.0.0.1:4000/callback', false],
    ['http://evil.example/callback', false],
    ['http://127.0.0.1:4000/other', false],
    ['http://127.0.0.1:4000/callback?x=1', false],
    ['http://user:pw@127.0.0.1:4000/callback', false],
  ])('%s → allowed %s', (uri, ok) => {
    expect(validateCliRedirectUri(uri) !== null).toBe(ok)
  })

  it('refuses a non-loopback redirect_uri before looking at the session', async () => {
    const currentAuth = vi.fn(async () => null)
    await expect(
      cliLoginStart({ redirectUri: 'https://evil.example/callback' }, currentAuth)
    ).rejects.toMatchObject({ statusCode: 400, code: 'invalid_redirect_uri' })
    await expect(
      confirmCliLogin(
        { db, cfg: { APP_SLUG: 'rocketflare' }, defer: () => {} },
        { redirectUri: 'https://evil.example/callback' },
        currentAuth
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'invalid_redirect_uri' })
    expect(currentAuth).not.toHaveBeenCalled()
  })

  it('sends a signed-out browser to the login page with a return URL back to /auth/cli', async () => {
    const next = await cliLoginStart(
      { redirectUri: 'http://127.0.0.1:4000/callback', state: 's1' },
      async () => null
    )
    const target = new URL(next.location, APP)
    expect(target.pathname).toBe('/login')
    expect(target.searchParams.get('returnUrl')).toMatch(/^\/auth\/cli\?redirect_uri=/)
  })

  it('mints nothing without a session or without an organisation', async () => {
    const input = { redirectUri: 'http://127.0.0.1:4000/callback' }
    await expect(
      confirmCliLogin(
        { db, cfg: { APP_SLUG: 'rocketflare' }, defer: () => {} },
        input,
        async () => null
      )
    ).rejects.toMatchObject({ statusCode: 401 })
    await expect(
      confirmCliLogin(
        { db, cfg: { APP_SLUG: 'rocketflare' }, defer: () => {} },
        input,
        async () => ({ user: { id: 'u' }, tenantId: null, tenant: null }) as unknown as AuthContext
      )
    ).rejects.toMatchObject({ statusCode: 403, code: 'no_tenant' })
  })
})
